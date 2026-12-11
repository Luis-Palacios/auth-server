import { APIError, getAuthoritativeSessionFromCtx } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { findChurch } from '../data/churches.js';
import { db } from '../data/database.js';
import { invitation, member, organization, user } from '../data/schemas/auth-schema.js';
import { parseRoles, permissionsFor } from '../permissions/statements.js';
import { canListPeople, checkPeopleAction, type PeopleAction, type PeopleListing } from './church-people-rules.js';
import type { GuardContext } from './guard-context.js';

// The `hooks.before` guard for a church's people (multi-tenancy rules 13-16). better-auth's organization
// plugin checks `invitation: create | cancel` and `member: update | delete`, and nothing more: on its own an
// elder could invite or promote an admin, or change their own roles. This runs first, so it holds for any
// caller, not just staff-app. The decisions are in church-people-rules.ts.

type Body = Record<string, unknown>;

function str(value: unknown): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

function violation(rule: { status: 'BAD_REQUEST' | 'FORBIDDEN'; code: string; message: string }): never {
	throw APIError.from(rule.status, { code: rule.code, message: rule.message });
}

async function churchIdFromSlug(slug: string | undefined): Promise<string | undefined> {
	if (!slug) return undefined;
	const [row] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, slug)).limit(1);
	return row?.id;
}

async function rolesIn(userId: string, churchId: string): Promise<string[] | null> {
	const [row] = await db
		.select({ role: member.role })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, churchId)))
		.limit(1);
	return row ? parseRoles(row.role) : null;
}

const LISTINGS: Record<string, PeopleListing> = {
	'/organization/list-members': 'members',
	'/organization/get-full-organization': 'members',
	'/organization/list-invitations': 'invitations',
};

const ACTION_PATHS = new Set([
	'/organization/invite-member',
	'/organization/update-member-role',
	'/organization/remove-member',
	'/organization/cancel-invitation',
	'/organization/leave',
]);

export async function runChurchPeopleGuard(ctx: GuardContext): Promise<void> {
	const listing = LISTINGS[ctx.path];
	if (listing === undefined && !ACTION_PATHS.has(ctx.path)) return;

	// No session: an in-process call (scripts) or an unauthenticated one the endpoint itself rejects.
	const session = await getAuthoritativeSessionFromCtx(ctx);
	if (!session) return;
	const actorId = session.user.id;
	const activeChurchId = str((session.session as { activeOrganizationId?: unknown }).activeOrganizationId);
	const body = (ctx.body ?? {}) as Body;
	const query = (ctx.query ?? {}) as Body;

	if (listing !== undefined) {
		const churchId =
			str(query.organizationId) ?? (await churchIdFromSlug(str(query.organizationSlug))) ?? activeChurchId;
		if (!churchId) return; // the endpoint answers "no active organization"
		const roles = await rolesIn(actorId, churchId);
		// Not a member: the endpoint refuses. A member without the permission may not see the people.
		if (roles === null) return;
		const church = await findChurch(churchId);
		if (!church || !canListPeople(permissionsFor(roles, church.products), listing)) {
			throw APIError.from('FORBIDDEN', {
				code: 'YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH',
				message: 'You are not allowed to see the people of this church',
			});
		}
		return;
	}

	// The church the action is in, and the action as the rules see it.
	let churchId = str(body.organizationId) ?? activeChurchId;
	let action: PeopleAction | undefined;

	switch (ctx.path) {
		case '/organization/invite-member':
			action = { kind: 'invite', roles: parseRoles(body.role) };
			break;
		case '/organization/leave':
			action = { kind: 'leave' };
			break;
		case '/organization/update-member-role': {
			const memberId = str(body.memberId);
			if (!memberId) return;
			const [target] = await db
				.select({ userId: member.userId, role: member.role, organizationId: member.organizationId })
				.from(member)
				.where(eq(member.id, memberId))
				.limit(1);
			// No such member, or one of another church: the plugin refuses it.
			if (!target || (churchId && target.organizationId !== churchId)) return;
			churchId ??= target.organizationId;
			action = {
				kind: 'setRoles',
				roles: parseRoles(body.role),
				targetUserId: target.userId,
				targetRoles: parseRoles(target.role),
			};
			break;
		}
		case '/organization/remove-member': {
			const idOrEmail = str(body.memberIdOrEmail);
			if (!idOrEmail || !churchId) return;
			const [target] = idOrEmail.includes('@')
				? await db
						.select({ userId: member.userId, role: member.role })
						.from(member)
						.innerJoin(user, eq(member.userId, user.id))
						.where(and(eq(member.organizationId, churchId), eq(user.email, idOrEmail.toLowerCase())))
						.limit(1)
				: await db
						.select({ userId: member.userId, role: member.role })
						.from(member)
						.where(and(eq(member.organizationId, churchId), eq(member.id, idOrEmail)))
						.limit(1);
			if (!target) return;
			action = { kind: 'remove', targetUserId: target.userId, targetRoles: parseRoles(target.role) };
			break;
		}
		case '/organization/cancel-invitation': {
			const invitationId = str(body.invitationId);
			if (!invitationId) return;
			const [row] = await db
				.select({ role: invitation.role, organizationId: invitation.organizationId })
				.from(invitation)
				.where(eq(invitation.id, invitationId))
				.limit(1);
			if (!row) return;
			churchId = row.organizationId;
			action = { kind: 'cancelInvitation', invitationRoles: parseRoles(row.role) };
			break;
		}
	}

	if (!action || !churchId) return;
	const actorRoles = await rolesIn(actorId, churchId);
	// Not a member of that church: the plugin refuses it.
	if (actorRoles === null) return;
	const found = checkPeopleAction({ userId: actorId, roles: actorRoles }, action);
	if (found) violation(found);
}
