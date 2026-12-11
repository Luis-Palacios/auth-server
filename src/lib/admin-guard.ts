import { APIError, getAuthoritativeSessionFromCtx } from 'better-auth/api';
import { runChurchPeopleGuard } from './church-people-guard.js';
import type { GuardContext } from './guard-context.js';

// Platform actions of better-auth's admin plugin, now for `platformAdmin` only (multi-tenancy rules 6 and 15):
// the plugin's `user: ban | set-role | create | ...` permissions belong to that role alone (statements.ts), so
// banning, unbanning and setting the platform role cannot be reached from a church. What the plugin does
// not stop is a platform admin changing their own platform role, so that is refused here (rule 14's "nobody
// changes their own role", for the platform role).
//
// Who may change what in a *church* (the roles in it, invitations, removing people) is the church people guard.
async function checkPlatformActions(ctx: GuardContext): Promise<void> {
	if (ctx.path !== '/admin/set-role') return;
	const session = await getAuthoritativeSessionFromCtx(ctx);
	// No session: an in-process call (scripts) or an unauthenticated one the endpoint itself rejects.
	if (!session) return;
	const body = (ctx.body ?? {}) as { userId?: string };
	if (body.userId === session.user.id) {
		throw APIError.from('BAD_REQUEST', {
			code: 'YOU_CANNOT_CHANGE_YOUR_OWN_ROLE',
			message: 'You cannot change your own role',
		});
	}
}

// The one `hooks.before` of auth.ts runs this.
export async function runAdminGuard(ctx: GuardContext): Promise<void> {
	await checkPlatformActions(ctx);
	await runChurchPeopleGuard(ctx);
}
