import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { z } from 'zod';
import { invite, member, ministry, organization, session, user } from '../data/schemas/auth-schema.js';
import { isChurchRole } from '../permissions/statements.js';

// The multi-tenancy data migration (multi-tenancy spec, *Contracts -> auth-server -> Data migration*): run
// ONCE, in the deploy, after `dist/migrate.js` has created the tables:
//
//   node dist/scripts/migrate-to-multi-tenancy.js [--platform-admin <email> ...] [--dry-run]
//
// Everything that exists today is Petra Managua (rule 7). In one transaction it:
//   1. inserts ministry `petra` (Ministerio Cristiano Petra) and church `petra-managua` (Petra Managua);
//   2. adds a church member for every user whose role isn't `pending`, with that role;
//   3. sets every `user.role` to `user` (the platform role), and `platformAdmin` for each --platform-admin;
//   4. points the sessions and `last_church_id` of those members at `petra-managua`;
//   5. prints the open better-invite invitations, which are not migrated (rule 17): send them again.
//
// Like set-role.ts it needs only DATABASE_URL (no config, no auth.ts) and writes with SQL, so better-auth's
// hooks don't run. Run it a second time and it does nothing but the --platform-admin step, because step 3
// would otherwise read the new platform role `user` as a church role: it stops when `petra-managua` already
// has members. No emails live in the repo: the platform admins are named on the command line.
//
// Exit codes: 0 done (or already migrated), 1 failure at run time (nothing is written), 2 usage error.

const CHURCH_ID = 'petra-managua';
const MINISTRY_ID = 'petra';
const USAGE = 'Usage: node dist/scripts/migrate-to-multi-tenancy.js [--platform-admin <email> ...] [--dry-run]';

function usageError(message: string): never {
	console.error(`${message}\n${USAGE}`);
	process.exit(2);
}

let platformAdmins: string[];
let dryRun: boolean;
try {
	const { values } = parseArgs({
		args: process.argv.slice(2),
		strict: true,
		options: { 'platform-admin': { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' } },
	});
	// better-auth lowercases emails at sign-up, so match on the same form.
	platformAdmins = [...new Set((values['platform-admin'] ?? []).map((email) => email.trim().toLowerCase()))];
	dryRun = values['dry-run'] ?? false;
} catch (error) {
	usageError(error instanceof Error ? error.message : String(error));
}
if (platformAdmins.some((email) => !email.includes('@'))) usageError('--platform-admin takes an email address.');

const env = z
	.object({ DATABASE_URL: z.string().min(1, 'DATABASE_URL must be set (see .env.example)') })
	.safeParse(process.env);
if (!env.success) throw new Error(`Invalid environment configuration:\n${z.prettifyError(env.error)}`);

class Rollback extends Error {}

const client = new Client({ connectionString: env.data.DATABASE_URL, connectionTimeoutMillis: 5_000 });

try {
	await client.connect();
	const db = drizzle({ client });

	const report = await db
		.transaction(async (tx) => {
			await tx
				.insert(ministry)
				.values({
					id: MINISTRY_ID,
					name: 'Ministerio Cristiano Petra',
					slug: 'petra',
					initial: 'P',
					logoUrl: '/ministries/petra-mark.png',
				})
				.onConflictDoNothing();
			await tx
				.insert(organization)
				.values({
					id: CHURCH_ID,
					name: 'Petra Managua',
					slug: 'petra-managua',
					ministryId: MINISTRY_ID,
					createdAt: new Date(),
				})
				.onConflictDoNothing();

			const [existing] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(member)
				.where(eq(member.organizationId, CHURCH_ID));
			const alreadyMigrated = (existing?.count ?? 0) > 0;

			let added = 0;
			const skipped: string[] = [];
			if (!alreadyMigrated) {
				const users = await tx
					.select({ id: user.id, email: user.email, role: user.role })
					.from(user)
					.where(and(isNotNull(user.role), ne(user.role, 'pending')));
				const rows = [];
				for (const row of users) {
					// A role the church doesn't know (never expected) can't be given: left out, and reported.
					const roles = (row.role ?? '').split(',').map((part) => part.trim());
					if (roles.length === 0 || !roles.every(isChurchRole)) {
						skipped.push(`${row.email} (role "${row.role}")`);
						continue;
					}
					rows.push({
						id: randomUUID(),
						organizationId: CHURCH_ID,
						userId: row.id,
						role: roles.join(','),
						createdAt: new Date(),
					});
				}
				if (rows.length > 0) await tx.insert(member).values(rows);
				added = rows.length;

				// Every user's platform role is `user` from now on.
				await tx.update(user).set({ role: 'user' });
				const members = await tx
					.select({ userId: member.userId })
					.from(member)
					.where(eq(member.organizationId, CHURCH_ID));
				const memberIds = members.map((row) => row.userId);
				if (memberIds.length > 0) {
					await tx.update(user).set({ lastChurchId: CHURCH_ID }).where(inArray(user.id, memberIds));
					await tx.update(session).set({ activeOrganizationId: CHURCH_ID }).where(inArray(session.userId, memberIds));
				}
			}

			const promoted: string[] = [];
			const missing: string[] = [];
			for (const email of platformAdmins) {
				const done = await tx
					.update(user)
					.set({ role: 'platformAdmin' })
					// Verified addresses only, as set-platform-admin requires.
					.where(and(eq(user.email, email), eq(user.emailVerified, true)))
					.returning({ id: user.id });
				(done.length > 0 ? promoted : missing).push(email);
			}
			// A mistyped address must not leave the migration half done: nothing is written.
			if (missing.length > 0)
				throw new Error(`No user with verified email ${missing.join(', ')}. Nothing was changed.`);

			const open = await tx
				.select({ email: invite.email, emails: invite.emails, role: invite.role, expiresAt: invite.expiresAt })
				.from(invite)
				.where(and(eq(invite.status, 'pending'), sql`${invite.expiresAt} > now()`));

			const result = { alreadyMigrated, added, skipped, promoted, open };
			if (dryRun) throw Object.assign(new Rollback('dry run'), { result });
			return result;
		})
		.catch((error: unknown) => {
			if (error instanceof Rollback) return (error as Rollback & { result: never }).result;
			throw error;
		});

	// Logged after the commit. This is the audit record; who ran the task is in CloudTrail.
	console.log(dryRun ? 'DRY RUN, nothing was written.' : 'Multi-tenancy data migration done.');
	if (report.alreadyMigrated) console.log(`${CHURCH_ID} already has members: nothing to migrate.`);
	else console.log(`Church members added to ${CHURCH_ID}: ${report.added}. Every user.role is now "user".`);
	for (const line of report.skipped) console.warn(`Skipped, unknown role: ${line}`);
	for (const email of report.promoted) console.log(`platformAdmin: ${email}`);
	if (report.open.length === 0) console.log('No open better-invite invitations.');
	else {
		console.log(
			`Open better-invite invitations, NOT migrated: send them again from the Users page (${report.open.length}):`,
		);
		for (const row of report.open) {
			const to = row.email ?? (row.emails ?? []).join(', ');
			console.log(`  ${to || '(public link)'}  role ${row.role}  expires ${row.expiresAt.toISOString()}`);
		}
	}
} catch (error) {
	console.error('migrate-to-multi-tenancy failed:', error instanceof Error ? error.message : error);
	process.exitCode = 1;
} finally {
	await client.end();
}
