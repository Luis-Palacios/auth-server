import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { findChurch } from '../../data/churches.js';
import { db } from '../../data/database.js';
import { member, user } from '../../data/schemas/auth-schema.js';
import { holdsAll, isKnownPermission, parseRoles, permissionsFor } from '../../permissions/statements.js';
import { internalError } from './auth.js';

const MAX_PERMISSIONS = 20;
const MAX_USER_IDS = 500;
const MAX_CHURCH_ID = 200;

const permissionsRequest = z.strictObject({
	userIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_USER_IDS),
});

// Every church-scoped internal route names its church (multi-tenancy contract): a missing or empty one is
// `church_required`, one that isn't a church is `unknown_church`. Both are 400.
const CHURCH_REQUIRED = 'Name the church: church=<id> (or churchId in the body).';

// Users who can act: never banned, or banned with a ban that has run out (better-auth lets them sign
// in again then). auth-server has no separate "deactivated" state: a ban is it.
function notBanned() {
	return or(isNull(user.banned), eq(user.banned, false), lte(user.banExpires, new Date()));
}

export const usersRoute = new Hono()
	.get('/with-permission', async (c) => {
		// ?church=<id>&permission=smallGroups:all&permission=… — people who hold all of them in that church.
		const churchId = c.req.query('church');
		if (!churchId || churchId.length > MAX_CHURCH_ID) return internalError(c, 400, 'church_required', CHURCH_REQUIRED);
		const names = c.req.queries('permission') ?? [];
		if (names.length === 0 || names.length > MAX_PERMISSIONS) {
			return internalError(
				c,
				422,
				'invalid_permission',
				`Give 1 to ${MAX_PERMISSIONS} permission=resource:action values.`,
			);
		}
		const unknown = names.find((name) => !isKnownPermission(name));
		if (unknown !== undefined) {
			return internalError(c, 422, 'invalid_permission', `Unknown permission "${unknown.slice(0, 100)}".`);
		}

		const church = await findChurch(churchId);
		if (!church) return internalError(c, 400, 'unknown_church', 'There is no such church.');

		// The church's people, not banned. Their roles are comma-separated lists, so the match is done in code
		// with the same permissionsFor the session and the JWT use, so it can never disagree with them. A
		// church has at most a few hundred people.
		const rows = await db
			.select({ id: member.userId, role: member.role })
			.from(member)
			.innerJoin(user, eq(member.userId, user.id))
			.where(and(eq(member.organizationId, church.id), notBanned()))
			.orderBy(member.userId);
		const userIds = rows
			.filter((row) => holdsAll(permissionsFor(parseRoles(row.role), church.products), names))
			.map((row) => row.id);
		return c.json({ userIds });
	})
	.post(
		'/permissions',
		// 500 ids of ~32 characters is ~20 KB; anything far beyond that isn't a real request.
		bodyLimit({
			maxSize: 64 * 1024,
			onError: (c) => internalError(c, 422, 'invalid_request', 'The request body is too large.'),
		}),
		async (c) => {
			const json: unknown = await c.req.json().catch(() => undefined);
			const churchId = typeof json === 'object' && json !== null && 'churchId' in json ? json.churchId : undefined;
			if (typeof churchId !== 'string' || churchId === '' || churchId.length > MAX_CHURCH_ID) {
				return internalError(c, 400, 'church_required', CHURCH_REQUIRED);
			}
			const { churchId: _churchId, ...rest } = json as Record<string, unknown>;
			const body = permissionsRequest.safeParse(rest);
			if (!body.success) {
				return internalError(
					c,
					422,
					'invalid_request',
					`Send { "churchId": "...", "userIds": [...] } with 1 to ${MAX_USER_IDS} ids.`,
				);
			}
			const church = await findChurch(churchId);
			if (!church) return internalError(c, 400, 'unknown_church', 'There is no such church.');
			const ids = [...new Set(body.data.userIds)];

			const rows = await db
				.select({ id: user.id })
				.from(user)
				.where(and(inArray(user.id, ids), notBanned()));
			const roleRows = await db
				.select({ userId: member.userId, role: member.role })
				.from(member)
				.where(and(eq(member.organizationId, church.id), inArray(member.userId, ids)));
			const rolesByUser = new Map(roleRows.map((row) => [row.userId, row.role]));

			// Same shape as the JWT's `perms`, from the same function, for this church: `{}` for someone who is
			// not a member there. Unknown and banned users are absent, which the caller reads as "can't read".
			// fromEntries makes own properties, so no id can touch the object's prototype.
			const users = Object.fromEntries(
				rows.map((row) => [row.id, permissionsFor(parseRoles(rolesByUser.get(row.id)), church.products)]),
			);
			return c.json({ users });
		},
	);
