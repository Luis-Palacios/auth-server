import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { APIError } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { noDatabase } from '../test-support/env.js';
import type { Fixtures, SignedInUser } from '../test-support/fixtures.js';

// The people guard and the church switch guard, end to end through better-auth's own endpoints, so the hook
// wiring is what's tested: which paths reach the guard, which body fields name the church and the target,
// and that the plugin's own permission checks still apply after it. The decisions themselves are unit-tested
// in church-people-rules.test.ts.

async function rejectsWith(promise: Promise<unknown>, status: string, code: string): Promise<void> {
	await assert.rejects(promise, (error: unknown) => {
		assert.ok(error instanceof APIError, `expected an APIError, got ${String(error)}`);
		assert.equal(error.status, status);
		assert.equal((error.body as { code?: unknown } | undefined)?.code, code);
		return true;
	});
}

describe('church people guard and church switch', { skip: noDatabase }, () => {
	// Loaded only with a database: they build better-auth and its pool.
	let auth: typeof import('./auth.js')['auth'];
	let db: typeof import('../data/database.js')['db'];
	let pool: typeof import('../data/database.js')['pool'];
	let schema: typeof import('../data/schemas/auth-schema.js');
	let fixtures: Fixtures;

	let churchId: string;
	let otherChurchId: string;
	let admin: SignedInUser;
	let elder: SignedInUser;
	let plainUser: SignedInUser;
	let adminMemberId: string;
	let elderMemberId: string;
	let plainUserMemberId: string;
	let otherAdminMemberId: string;

	before(async () => {
		({ auth } = await import('./auth.js'));
		({ db, pool } = await import('../data/database.js'));
		schema = await import('../data/schemas/auth-schema.js');
		const { Fixtures } = await import('../test-support/fixtures.js');
		fixtures = new Fixtures();

		churchId = await fixtures.church();
		otherChurchId = await fixtures.church();
		const [a, e, u, o] = await Promise.all(Array.from({ length: 4 }, () => fixtures.user()));
		if (!a || !e || !u || !o) throw new Error('users');
		adminMemberId = await fixtures.addMember(a, churchId, 'admin');
		elderMemberId = await fixtures.addMember(e, churchId, 'elder');
		plainUserMemberId = await fixtures.addMember(u, churchId, 'user');
		otherAdminMemberId = await fixtures.addMember(o, otherChurchId, 'admin');
		// The elder is only a plain user in the other church.
		await fixtures.addMember(e, otherChurchId, 'user');
		[admin, elder, plainUser] = await Promise.all([fixtures.signIn(a), fixtures.signIn(e), fixtures.signIn(u)]);
	});
	after(async () => {
		await fixtures.cleanup();
		await pool.end();
	});

	async function rolesOf(memberId: string): Promise<string | undefined> {
		const [row] = await db
			.select({ role: schema.member.role })
			.from(schema.member)
			.where(eq(schema.member.id, memberId));
		return row?.role;
	}

	function invite(by: SignedInUser, role: string, organizationId = churchId) {
		return auth.api.createInvitation({
			body: { email: `invitee-${crypto.randomUUID()}@example.com`, role: role as 'elder', organizationId },
			headers: by.headers,
		});
	}

	describe('invitations', () => {
		it('lets an elder invite an elder (and the guard passes it to the plugin)', async () => {
			const invitation = await invite(elder, 'elder');
			assert.equal(invitation?.organizationId, churchId);
		});

		it('refuses an elder inviting an admin', async () => {
			await rejectsWith(invite(elder, 'admin'), 'FORBIDDEN', 'YOU_CANNOT_ASSIGN_ADMIN_ROLE');
			await rejectsWith(invite(elder, 'elder,admin'), 'FORBIDDEN', 'YOU_CANNOT_ASSIGN_ADMIN_ROLE');
		});

		it('refuses roles that are not church roles, even from an admin', async () => {
			await rejectsWith(invite(admin, 'owner'), 'BAD_REQUEST', 'INVALID_ROLE');
			await rejectsWith(invite(admin, 'platformAdmin'), 'BAD_REQUEST', 'INVALID_ROLE');
		});

		it('refuses an elder cancelling an invitation to admin', async () => {
			const invitation = await invite(admin, 'admin');
			assert.ok(invitation);
			await rejectsWith(
				auth.api.cancelInvitation({ body: { invitationId: invitation.id }, headers: elder.headers }),
				'FORBIDDEN',
				'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			);
		});

		it('leaves inviting in a church where the elder is a plain user to the plugin, which refuses it', async () => {
			await assert.rejects(invite(elder, 'elder', otherChurchId));
			const pending = await db
				.select()
				.from(schema.invitation)
				.where(and(eq(schema.invitation.organizationId, otherChurchId), eq(schema.invitation.inviterId, elder.id)));
			assert.equal(pending.length, 0);
		});
	});

	describe('roles and removals', () => {
		it('refuses anyone changing their own roles, admins included', async () => {
			await rejectsWith(
				auth.api.updateMemberRole({
					body: { memberId: adminMemberId, role: 'elder', organizationId: churchId },
					headers: admin.headers,
				}),
				'BAD_REQUEST',
				'YOU_CANNOT_CHANGE_YOUR_OWN_ROLE',
			);
			assert.equal(await rolesOf(adminMemberId), 'admin');
		});

		it('refuses an elder changing or removing an admin (by member id or by email)', async () => {
			await rejectsWith(
				auth.api.updateMemberRole({
					body: { memberId: adminMemberId, role: 'user', organizationId: churchId },
					headers: elder.headers,
				}),
				'FORBIDDEN',
				'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			);
			await rejectsWith(
				auth.api.removeMember({
					body: { memberIdOrEmail: admin.email.toUpperCase(), organizationId: churchId },
					headers: elder.headers,
				}),
				'FORBIDDEN',
				'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			);
			await rejectsWith(
				auth.api.removeMember({
					body: { memberIdOrEmail: adminMemberId, organizationId: churchId },
					headers: elder.headers,
				}),
				'FORBIDDEN',
				'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			);
			assert.equal(await rolesOf(adminMemberId), 'admin');
		});

		it('refuses an elder making someone an admin, and lets an admin do it', async () => {
			await rejectsWith(
				auth.api.updateMemberRole({
					body: { memberId: plainUserMemberId, role: ['user', 'admin'], organizationId: churchId },
					headers: elder.headers,
				}),
				'FORBIDDEN',
				'YOU_CANNOT_ASSIGN_ADMIN_ROLE',
			);
			assert.equal(await rolesOf(plainUserMemberId), 'user');

			await auth.api.updateMemberRole({
				body: { memberId: plainUserMemberId, role: ['user', 'deacon'], organizationId: churchId },
				headers: elder.headers,
			});
			assert.equal(await rolesOf(plainUserMemberId), 'user,deacon');

			// An admin may give the admin role, and take it away again.
			await auth.api.updateMemberRole({
				body: { memberId: plainUserMemberId, role: ['user', 'admin'], organizationId: churchId },
				headers: admin.headers,
			});
			assert.equal(await rolesOf(plainUserMemberId), 'user,admin');
			await auth.api.updateMemberRole({
				body: { memberId: plainUserMemberId, role: 'user', organizationId: churchId },
				headers: admin.headers,
			});
			// The later tests need them a plain user again.
			assert.equal(await rolesOf(plainUserMemberId), 'user');
		});

		it('refuses leaving a church', async () => {
			await rejectsWith(
				auth.api.leaveOrganization({ body: { organizationId: churchId }, headers: elder.headers }),
				'BAD_REQUEST',
				'YOU_CANNOT_REMOVE_YOURSELF',
			);
		});

		it('never touches a member of another church through this one', async () => {
			// The elder names their own church but the other church's admin: the guard steps aside and the
			// plugin refuses, so the role stays.
			await assert.rejects(
				auth.api.updateMemberRole({
					body: { memberId: otherAdminMemberId, role: 'user', organizationId: churchId },
					headers: elder.headers,
				}),
			);
			assert.equal(await rolesOf(otherAdminMemberId), 'admin');
			assert.equal(await rolesOf(elderMemberId), 'elder');
		});
	});

	describe('listing people', () => {
		it('needs member: update for members and invitation: create for invitations', async () => {
			const members = await auth.api.listMembers({ query: { organizationId: churchId }, headers: elder.headers });
			assert.ok(members.members.length >= 3);

			await rejectsWith(
				auth.api.listMembers({ query: { organizationId: churchId }, headers: plainUser.headers }),
				'FORBIDDEN',
				'YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH',
			);
			await rejectsWith(
				auth.api.listInvitations({ query: { organizationId: churchId }, headers: plainUser.headers }),
				'FORBIDDEN',
				'YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH',
			);
			// The elder's permissions are per church: a plain user in the other one.
			await rejectsWith(
				auth.api.listMembers({ query: { organizationId: otherChurchId }, headers: elder.headers }),
				'FORBIDDEN',
				'YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH',
			);
		});
	});

	describe('switching church', () => {
		async function activeChurch(person: SignedInUser): Promise<string | null | undefined> {
			const session = await auth.api.getSession({ headers: person.headers });
			return session?.session.activeOrganizationId;
		}

		it('refuses a church the user is not in, and leaves the session where it was', async () => {
			assert.equal(await activeChurch(admin), churchId);
			await rejectsWith(
				auth.api.setActiveOrganization({ body: { organizationId: otherChurchId }, headers: admin.headers }),
				'FORBIDDEN',
				'YOU_ARE_NOT_A_MEMBER_OF_THIS_CHURCH',
			);
			assert.equal(await activeChurch(admin), churchId);
		});

		it('refuses switching to no church', async () => {
			await rejectsWith(
				auth.api.setActiveOrganization({ body: { organizationId: null }, headers: admin.headers }),
				'BAD_REQUEST',
				'CHURCH_REQUIRED',
			);
			assert.equal(await activeChurch(admin), churchId);
		});

		it('switches to a church the user is in, by id or slug, and remembers it for the next sign-in', async () => {
			await auth.api.setActiveOrganization({ body: { organizationId: otherChurchId }, headers: elder.headers });
			assert.equal(await activeChurch(elder), otherChurchId);
			const [row] = await db
				.select({ lastChurchId: schema.user.lastChurchId })
				.from(schema.user)
				.where(eq(schema.user.id, elder.id));
			assert.equal(row?.lastChurchId, otherChurchId);

			// The fixtures use the church id as its slug.
			await auth.api.setActiveOrganization({ body: { organizationSlug: churchId }, headers: elder.headers });
			assert.equal(await activeChurch(elder), churchId);
		});

		it('heals a session whose church the user was removed from (rule 11)', async () => {
			const person = await fixtures.user();
			await fixtures.addMember(person, otherChurchId, 'user');
			const removedFrom = await fixtures.addMember(person, churchId, 'user');
			const signedIn = await fixtures.signIn(person);
			await auth.api.setActiveOrganization({ body: { organizationId: churchId }, headers: signedIn.headers });

			await db.delete(schema.member).where(eq(schema.member.id, removedFrom));
			assert.equal(await activeChurch(signedIn), otherChurchId);
		});
	});
});
