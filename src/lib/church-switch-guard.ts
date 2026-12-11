import { APIError, getAuthoritativeSessionFromCtx } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { db } from '../data/database.js';
import { organization } from '../data/schemas/auth-schema.js';
import { isChurchMember } from './church-context.js';
import type { GuardContext } from './guard-context.js';

// Switching church is better-auth's `POST /organization/set-active` (multi-tenancy rule 9). On its own
// it does two things we don't want: `organizationId: null` leaves the session with no church although the
// user has some, and asking for a church you don't belong to first clears the session's church and only then
// answers 403. Both are refused before it runs, so a bad switch never changes anything.
export async function checkChurchSwitch(ctx: GuardContext): Promise<void> {
	if (ctx.path !== '/organization/set-active') return;
	// No session: the endpoint answers 401 itself.
	const session = await getAuthoritativeSessionFromCtx(ctx);
	if (!session) return;

	const body = (ctx.body ?? {}) as { organizationId?: unknown; organizationSlug?: unknown };
	let churchId =
		typeof body.organizationId === 'string' && body.organizationId !== '' ? body.organizationId : undefined;
	if (churchId === undefined && typeof body.organizationSlug === 'string') {
		const [row] = await db
			.select({ id: organization.id })
			.from(organization)
			.where(eq(organization.slug, body.organizationSlug))
			.limit(1);
		churchId = row?.id;
	}
	if (churchId === undefined) {
		throw APIError.from('BAD_REQUEST', {
			code: 'CHURCH_REQUIRED',
			message: 'Say which church to switch to',
		});
	}
	if (!(await isChurchMember(session.user.id, churchId))) {
		throw APIError.from('FORBIDDEN', {
			code: 'YOU_ARE_NOT_A_MEMBER_OF_THIS_CHURCH',
			message: 'You do not hold a role in that church',
		});
	}
}
