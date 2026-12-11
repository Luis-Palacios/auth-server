import { and, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { churchColumns, toChurchInfo } from '../data/churches.js';
import { db } from '../data/database.js';
import { member, ministry, organization, session, user } from '../data/schemas/auth-schema.js';
import { parseRoles } from '../permissions/statements.js';
import { type Membership, pickChurch, sortMemberships } from './church-session.js';

// Every church the user belongs to, with their roles there, in display order.
export async function loadMemberships(userId: string): Promise<Membership[]> {
	const rows = await db
		.select({ ...churchColumns, memberRole: member.role })
		.from(member)
		.innerJoin(organization, eq(member.organizationId, organization.id))
		.innerJoin(ministry, eq(organization.ministryId, ministry.id))
		.where(eq(member.userId, userId));
	return sortMemberships(rows.map((row) => ({ church: toChurchInfo(row), roles: parseRoles(row.memberRole) })));
}

export type ChurchContext = { memberships: Membership[]; active: Membership | null };

// The church a request is in. The session's own church if the user still holds a role there; otherwise
// (never had one, switched to nothing, or was removed from it: rule 11) the rule-10 pick, which is then saved
// on the session so every later read and every other tab agrees. Saving is best effort: the pick is the same
// next time.
export async function resolveChurchContext(args: {
	userId: string;
	sessionId: string | undefined;
	activeChurchId: string | null | undefined;
	lastChurchId: string | null | undefined;
}): Promise<ChurchContext> {
	const memberships = await loadMemberships(args.userId);
	const active = pickChurch(memberships, args.activeChurchId, args.lastChurchId);
	const activeId = active?.church.id ?? null;
	if (args.sessionId !== undefined && activeId !== (args.activeChurchId ?? null)) {
		try {
			await db.update(session).set({ activeOrganizationId: activeId }).where(eq(session.id, args.sessionId));
		} catch (error) {
			console.error(`Could not save the current church on session ${args.sessionId}`, error);
		}
	}
	return { memberships, active };
}

// Rule 10 at sign-in: the church the new session starts in.
export async function churchForNewSession(userId: string): Promise<string | null> {
	const [row] = await db.select({ lastChurchId: user.lastChurchId }).from(user).where(eq(user.id, userId)).limit(1);
	const memberships = await loadMemberships(userId);
	return pickChurch(memberships, null, row?.lastChurchId)?.church.id ?? null;
}

// Keeps `user.last_church_id` on the church the session is in, whenever it changes (a switch, accepting an
// invitation, signing in), so the next sign-in starts there. Only writes when it differs.
export async function rememberLastChurch(userId: string, churchId: string | null | undefined): Promise<void> {
	if (!churchId) return;
	try {
		await db
			.update(user)
			.set({ lastChurchId: churchId })
			.where(and(eq(user.id, userId), or(isNull(user.lastChurchId), ne(user.lastChurchId, churchId))));
	} catch (error) {
		console.error(`Could not store the last church of user ${userId}`, error);
	}
}

export async function isChurchMember(userId: string, churchId: string): Promise<boolean> {
	const [row] = await db
		.select({ one: sql<number>`1` })
		.from(member)
		.where(and(eq(member.userId, userId), eq(member.organizationId, churchId)))
		.limit(1);
	return row !== undefined;
}
