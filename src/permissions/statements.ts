import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access';

// The only role -> permission map in the system (roles-and-permissions spec, rule 1). Other services
// never check role names: they read the computed permissions from the session (`permissions`) or
// the JWT (`perms`), both built by permissionsFor() below.
//
// `all` (members, smallGroups, guests) lifts the caller's scope: with it the other actions apply to every
// record, without it only to the caller's own groups and their active members (for guests: the guests
// in the guest groups they lead). The scope itself is enforced by membership-management.
// smallGroupReports follows the smallGroups scope. There is no `guests: delete` on purpose.
// `careLog: all`, `care: all` and `prayerRequest: all` lift a scope too, their own (see their comments).
const appStatement = {
	// `setStatus` marks a member inactive or reactivates them, and is also what lets a caller see the
	// reason, note and status history (inactive-members spec, rules 4 and 5).
	members: ['all', 'view', 'search', 'create', 'update', 'link', 'setStatus'],
	membershipApplications: ['view', 'approve', 'reject'],
	smallGroups: ['all', 'view', 'create', 'update', 'close', 'setLeader', 'manageMembers'],
	smallGroupReports: ['view', 'create', 'update', 'delete', 'viewObservations'],
	// `deactivate` marks a guest inactive and is also what lets a caller see the reason, note and status
	// history on Guest detail (inactive-guests spec, rules 4 and 9). `reactivate` brings one back; leaders
	// have it so they can reactivate a returning guest while adding them to their group (rule 6). There's
	// no `setStatus` here on purpose: unlike members, the two sides go to different roles.
	guests: ['all', 'view', 'search', 'create', 'update', 'deactivate', 'reactivate'],
	invites: ['create', 'cancel'],
	// Edit the caller's own linked member (name, phone, address, birth date, sex). Every role but `pending`.
	ownProfile: ['update'],
	// A care log entry records a call, messages, a meeting, a visit, something someone told us, or a note
	// about members or guests (care spec, rules 1-13). `all` lifts the scope: every entry, `Elders only`
	// ones included. Without it, a caller sees the entries they wrote and the ones shared with the leaders
	// of people in their scope (rule 8), and logs only about people in their scope (rule 7). There's no
	// `update` or `delete`: people edit and delete only their own entries, checked by authorship in
	// membership-management (rule 10).
	careLog: ['all', 'view', 'create'],
	// A care (acompañamiento) follows something going on with people: owners, status, next check-in, its
	// stream of updates (care spec, rules 14-39). `all` opens every care whatever its visibility, and lets
	// the caller do what owners do (status, check-in, owners, visibility, editing). Without `all`, which
	// cares a caller can open is decided per care (owner, its people's leaders, or all leaders: rule 18),
	// in membership-management. `update` is adding updates and taking a care nobody owns; owner-only
	// actions are checked by ownership on top (rule 40).
	care: ['all', 'view', 'create', 'update'],
	// A prayer request is something the church is praying for, with a status, dated updates and, once
	// answered, the answer (prayer-requests spec, rules 1-28). `all` sees and changes every request
	// whatever its visibility (`Elders only` ones included). `view` is the Prayer page and the requests
	// a caller may open (rule 19), `create` is adding one, and `update` is changing one, with who may
	// change which request checked on top in membership-management (rule 20). Requests made from a
	// submitted report need nothing extra: whoever may submit the report creates them (rule 5).
	prayerRequest: ['all', 'view', 'create', 'update'],
} as const;

// Kept out of `appStatement` on purpose: elder spreads that, and this must stay admin-only. Holding
// it means "is an admin account": only such a caller can change the role of, assign a role to, or
// ban another one (user-admin-actions spec, rule 5; enforced by src/lib/admin-guard.ts).
const adminAccountsStatement = {
	adminAccounts: ['manage'],
} as const;

const statement = {
	...defaultStatements, // better-auth's own `user` / `session`, used by the admin plugin
	...appStatement,
	...adminAccountsStatement,
} as const;

export const accessControl = createAccessControl(statement);

// No statements: this role grants nothing. It's the admin plugin's `defaultRole` (see
// src/lib/auth.ts), so a freshly signed-up account can authenticate but can't do anything until an
// admin or elder assigns a real role.
export const pending = accessControl.newRole({});

export const admin = accessControl.newRole({
	...appStatement,
	...adminAccountsStatement,
	// better-auth's own built-in admin role. It deliberately leaves out `impersonate-admins`, so admins
	// can manage other admins' accounts (ban/set-role/set-password/etc.) without impersonating them.
	...adminAc.statements,
});

export const elder = accessControl.newRole({
	...appStatement,
	// `get` is needed by /admin/get-user (staff-app's /users/[id]).
	user: ['create', 'list', 'get', 'ban', 'set-role'],
});

// Signed in; can edit only their own member profile. The baseline for regular members later.
export const user = accessControl.newRole({
	ownProfile: ['update'],
});

export const smallGroupLeader = accessControl.newRole({
	members: ['view', 'search', 'update'],
	guests: ['view', 'search', 'create', 'update', 'reactivate'],
	ownProfile: ['update'],
	smallGroups: ['view', 'update', 'manageMembers'],
	smallGroupReports: ['view', 'create', 'update', 'delete'],
	careLog: ['view', 'create'],
	care: ['view', 'create', 'update'],
	prayerRequest: ['view', 'create', 'update'],
});

// Same as smallGroupLeader for now. A separate role so it can grow on its own.
export const deacon = accessControl.newRole({
	members: ['view', 'search', 'update'],
	guests: ['view', 'search', 'create', 'update', 'reactivate'],
	ownProfile: ['update'],
	smallGroups: ['view', 'update', 'manageMembers'],
	smallGroupReports: ['view', 'create', 'update', 'delete'],
	careLog: ['view', 'create'],
	care: ['view', 'create', 'update'],
	prayerRequest: ['view', 'create', 'update'],
});

// Every role the admin plugin accepts (src/lib/auth.ts) and the only valid values for user.role.
// Kept here, not in auth.ts, so scripts can validate a role without importing auth.ts (and with it
// config.ts and every app secret) - see src/scripts/set-role.ts.
export const roles = {
	admin,
	user,
	smallGroupLeader,
	deacon,
	pending,
	elder,
};

export type Permissions = Record<string, string[]>;

// A role's statements as declared, `{ resource: actions[] }`. Shipped as `permissions` in the session
// and `perms` in the JWT, so both always agree. Unknown or missing role -> `{}` (fail closed).
// Returns a copy, so callers can't mutate a role's statements.
export function permissionsFor(role: string | null | undefined): Permissions {
	// Not `role in roles`: `in` walks the prototype chain, so "toString" would pass.
	if (!role || !Object.hasOwn(roles, role)) return {};
	const statements: Record<string, readonly string[] | undefined> = roles[role as keyof typeof roles].statements;
	const permissions: Permissions = {};
	for (const [resource, actions] of Object.entries(statements)) {
		if (actions) permissions[resource] = [...actions];
	}
	return permissions;
}

// `resource:action`, the way the internal routes name a permission (e.g. "smallGroups:all").
function parsePermission(name: string): [resource: string, action: string] | null {
	const [resource, action, ...rest] = name.split(':');
	if (!resource || !action || rest.length > 0) return null;
	return [resource, action];
}

// True when `resource:action` exists in the statement, whichever role holds it. Lets callers reject a
// misspelt permission ("smallgroups:all") instead of quietly answering "nobody has it".
export function isKnownPermission(name: string): boolean {
	const parsed = parsePermission(name);
	if (!parsed || !Object.hasOwn(statement, parsed[0])) return false;
	const actions: readonly string[] = statement[parsed[0] as keyof typeof statement];
	return actions.includes(parsed[1]);
}

// Every role whose permissions include all the listed `resource:action`s. Built on permissionsFor, so
// it can never disagree with what the session and the JWT say a role can do.
export function rolesWithAll(names: readonly string[]): string[] {
	return Object.keys(roles).filter((role) => {
		const permissions = permissionsFor(role);
		return names.every((name) => {
			const parsed = parsePermission(name);
			return parsed !== null && (permissions[parsed[0]]?.includes(parsed[1]) ?? false);
		});
	});
}
