import { holdsAll, isAdminAccount, isChurchRole, type Permissions } from '../permissions/statements.js';

// The rules of who may do what to whom in a church (multi-tenancy rules 13-16, which carry
// user-admin-actions rules 5-7 into a church). Pure, so they are unit-tested; church-people-guard.ts loads the
// actor, the target and the church from the request and the database and throws what this decides.

export type PeopleAction =
	// invite-member: roles asked for. update-member-role: roles asked for, on someone else's membership.
	| { kind: 'invite'; roles: readonly string[] }
	| { kind: 'setRoles'; roles: readonly string[]; targetUserId: string; targetRoles: readonly string[] }
	| { kind: 'remove'; targetUserId: string; targetRoles: readonly string[] }
	| { kind: 'leave' }
	// cancel-invitation: the roles the invitation carries.
	| { kind: 'cancelInvitation'; invitationRoles: readonly string[] };

export type Violation = {
	status: 'BAD_REQUEST' | 'FORBIDDEN';
	code: string;
	message: string;
};

// `actor` is who is asking and the roles they hold in the church the action is in. Null = allowed (the
// plugin still checks `invitation: create`, `member: update` and `member: delete` itself).
export function checkPeopleAction(
	actor: { userId: string; roles: readonly string[] },
	action: PeopleAction,
): Violation | null {
	// An action on roles can only ask for roles that exist. This also keeps `owner` and `member`, which
	// better-auth accepts by default, out of reach: `owner` would be its all-permissions creator role.
	if (action.kind === 'invite' || action.kind === 'setRoles') {
		if (action.roles.length === 0 || !action.roles.every(isChurchRole)) {
			return { status: 'BAD_REQUEST', code: 'INVALID_ROLE', message: 'Choose one or more of the church roles' };
		}
	}

	// Nobody changes or removes their own roles, admins included (rule 14).
	if (action.kind === 'setRoles' && action.targetUserId === actor.userId) {
		return {
			status: 'BAD_REQUEST',
			code: 'YOU_CANNOT_CHANGE_YOUR_OWN_ROLE',
			message: 'You cannot change your own role',
		};
	}
	if ((action.kind === 'remove' && action.targetUserId === actor.userId) || action.kind === 'leave') {
		return {
			status: 'BAD_REQUEST',
			code: 'YOU_CANNOT_REMOVE_YOURSELF',
			message: 'You cannot remove yourself from a church',
		};
	}

	// Only an admin account gives, changes or takes away the admin role, or removes an admin (rule 14).
	if (isAdminAccount(actor.roles)) return null;

	if ((action.kind === 'invite' || action.kind === 'setRoles') && isAdminAccount(action.roles)) {
		return {
			status: 'FORBIDDEN',
			code: 'YOU_CANNOT_ASSIGN_ADMIN_ROLE',
			message: 'Only an admin can give the admin role or invite an admin',
		};
	}
	if ((action.kind === 'setRoles' || action.kind === 'remove') && isAdminAccount(action.targetRoles)) {
		return {
			status: 'FORBIDDEN',
			code: 'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			message: 'Only an admin can change or remove an admin',
		};
	}
	if (action.kind === 'cancelInvitation' && isAdminAccount(action.invitationRoles)) {
		return {
			status: 'FORBIDDEN',
			code: 'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
			message: 'Only an admin can cancel an invitation to admin',
		};
	}
	return null;
}

// Listing a church's people shows everyone's name and email, so it is not for every member of the church
// (better-auth lets any member list them). Members and the full organization need `member: update`,
// invitations `invitation: create`: what the Users page needs.
export type PeopleListing = 'members' | 'invitations';

export function canListPeople(permissions: Permissions, listing: PeopleListing): boolean {
	return holdsAll(permissions, [listing === 'members' ? 'member:update' : 'invitation:create']);
}
