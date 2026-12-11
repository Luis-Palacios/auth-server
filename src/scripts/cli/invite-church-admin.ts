import { randomUUID } from 'node:crypto';
import { and, asc, eq, or } from 'drizzle-orm';
import { invitation, member, ministry, organization, user } from '../../data/schemas/auth-schema.js';
import { EXIT, parseFlags, required, UsageError, withDb } from './common.js';

export const usage = 'invite-church-admin --church <id or slug> --email <email>';

// Sends the first invitation of a new church: role `admin`. The same kind of invitation the Users page sends
// (the organization plugin's `invitation` row and the same email), made here because the person asking is not
// a member of the church. The inviter on record is the first platform admin (better-auth requires one).
// Unlike the other commands this one sends an email, so it loads the app's own config (Resend and the staff
// app's URL) and needs the same environment as the server.
export async function run(args: string[]): Promise<number> {
	const flags = parseFlags(args, { church: { type: 'string' }, email: { type: 'string' } });
	const churchRef = required(flags.church, 'church');
	// better-auth lowercases emails at sign-up, so match on the same form.
	const email = required(flags.email, 'email').toLowerCase();
	if (!email.includes('@')) throw new UsageError('--email must be an email address.');

	// After the arguments are checked: these pull in config.ts, which needs every secret.
	const { config } = await import('../../lib/config.js');
	const { sendInviteUserEmail } = await import('../../lib/emails.js');

	// Everything on withDb's one Client, which it closes: data/database.ts's pool would keep the task alive.
	const outcome = await withDb(async (db) => {
		const [church] = await db
			.select({ id: organization.id, name: organization.name, ministryName: ministry.name })
			.from(organization)
			.innerJoin(ministry, eq(organization.ministryId, ministry.id))
			.where(or(eq(organization.id, churchRef), eq(organization.slug, churchRef)))
			.limit(1);
		if (!church) return { kind: 'no-church' } as const;
		const [inviter] = await db
			.select({ id: user.id, name: user.name, email: user.email })
			.from(user)
			.where(eq(user.role, 'platformAdmin'))
			.orderBy(asc(user.createdAt))
			.limit(1);
		if (!inviter) return { kind: 'no-inviter' } as const;
		const [already] = await db
			.select({ id: member.id })
			.from(member)
			.innerJoin(user, eq(member.userId, user.id))
			.where(and(eq(member.organizationId, church.id), eq(user.email, email)))
			.limit(1);
		if (already) return { kind: 'already-member' } as const;

		// One open invitation per address and church: an older one is cancelled, as cancelPendingInvitationsOnReInvite does.
		// One transaction, so a failed insert never leaves the person with their old invitation cancelled and no new one.
		const id = randomUUID();
		await db.transaction(async (tx) => {
			await tx
				.update(invitation)
				.set({ status: 'canceled' })
				.where(
					and(eq(invitation.organizationId, church.id), eq(invitation.email, email), eq(invitation.status, 'pending')),
				);
			await tx.insert(invitation).values({
				id,
				organizationId: church.id,
				email,
				role: 'admin',
				status: 'pending',
				expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // as the plugin's invitationExpiresIn
				inviterId: inviter.id,
			});
		});
		return {
			kind: 'created',
			id,
			churchId: church.id,
			churchName: church.name,
			ministryName: church.ministryName,
			inviterName: inviter.name,
			inviterEmail: inviter.email,
		} as const;
	});

	switch (outcome.kind) {
		case 'no-church':
			console.error(`No church "${churchRef}". Nothing was changed.`);
			return EXIT.failed;
		case 'no-inviter':
			console.error('There is no platform admin to record as the inviter. Run set-platform-admin first.');
			return EXIT.failed;
		case 'already-member':
			console.error(`${email} already holds a role in that church. Nothing was changed.`);
			return EXIT.failed;
		case 'created': {
			const url = `${config.staffAppUrl}/accept-invite?invitation=${encodeURIComponent(outcome.id)}&email=${encodeURIComponent(email)}`;
			const sent = await sendInviteUserEmail({
				to: email,
				inviterName: outcome.inviterName,
				inviterEmail: outcome.inviterEmail,
				role: 'admin',
				url,
				churchName: outcome.churchName,
				ministryName: outcome.ministryName,
			});
			if (!sent) {
				console.error(
					`Invitation to admin created for ${email} in church ${outcome.churchId} (${outcome.id}), but the email was not sent. Run this again to send a new one.`,
				);
				return EXIT.failed;
			}
			console.log(
				`Invitation to admin created for ${email} in church ${outcome.churchId} (${outcome.id}) and the email was sent.`,
			);
			return EXIT.ok;
		}
	}
}
