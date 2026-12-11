import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access';

// The only role -> permission map in the system (roles-and-permissions spec, rule 1). Other services
// never check role names: they read the computed permissions from the session (`permissions`) or
// the JWT (`perms`), both built by permissionsFor() below.
//
// Multi-tenancy: these are roles *in a church* (better-auth organization `member.role`, a comma-separated
// list; a person's permissions are the union). `user.role` is a different thing, the platform role
// (`platformRoles` below). A church also has `products`, and permissions of resources whose product the
// church doesn't have are dropped (rule 18).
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
	smallGroups: ['all', 'view', 'create', 'update', 'close', 'setLeader', 'manageMembers'],
	smallGroupReports: ['view', 'create', 'update', 'delete', 'viewObservations'],
	// `deactivate` marks a guest inactive and is also what lets a caller see the reason, note and status
	// history on Guest detail (inactive-guests spec, rules 4 and 9). `reactivate` brings one back; leaders
	// have it so they can reactivate a returning guest while adding them to their group (rule 6). There's
	// no `setStatus` here on purpose: unlike members, the two sides go to different roles.
	guests: ['all', 'view', 'search', 'create', 'update', 'deactivate', 'reactivate'],
	// Edit the caller's own linked member (name, phone, address, birth date, sex). Every church role.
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

// Managing a church's people with better-auth's organization plugin (multi-tenancy rules 13-16): the
// plugin checks `invitation: create | cancel` on its invite endpoints and `member: update | delete` on
// the ones that change or remove a member. Admin and elder have both. (The plugin's own `member: create`,
// `organization` and `team` are not here: churches are created by the platform scripts only.)
const peopleStatement = {
	invitation: ['create', 'cancel'],
	member: ['update', 'delete'],
} as const;

// Kept out of `appStatement` on purpose: elder spreads that, and this must stay admin-only. Holding
// it means "is an admin account": only such a caller can give, change or take away the admin role in
// a church, or remove a church admin (user-admin-actions spec, rule 5, now per church: multi-tenancy
// rule 14; enforced by src/lib/admin-guard.ts).
const adminAccountsStatement = {
	adminAccounts: ['manage'],
} as const;

const statement = {
	...defaultStatements, // better-auth's own `user` / `session`, used by the admin plugin (platform role)
	...appStatement,
	...peopleStatement,
	...adminAccountsStatement,
} as const;

export const accessControl = createAccessControl(statement);

// Which product each church resource belongs to (rule 18). Every resource is `members` today; the Guests
// product will add its own resources, and roles, with no change to this shape. A resource missing here
// belongs to no product and is never granted (fail closed). `user` and `session` are the platform
// role's (admin plugin), never part of a church's permissions.
export const productOf: Readonly<Record<string, string>> = {
	members: 'members',
	smallGroups: 'members',
	smallGroupReports: 'members',
	guests: 'members',
	ownProfile: 'members',
	careLog: 'members',
	care: 'members',
	prayerRequest: 'members',
	invitation: 'members',
	member: 'members',
	adminAccounts: 'members',
};

export const admin = accessControl.newRole({
	...appStatement,
	...peopleStatement,
	...adminAccountsStatement,
});

export const elder = accessControl.newRole({
	...appStatement,
	...peopleStatement,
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

// Every role a person can hold in a church, and the only valid values for `member.role` (src/lib/auth.ts
// gives them to the organization plugin). Kept here, not in auth.ts, so scripts can validate a role
// without importing auth.ts (and with it config.ts and every app secret). `pending` is gone: a user
// with no church is the "no church yet" state (rule 6).
export const churchRoles = {
	admin,
	elder,
	smallGroupLeader,
	deacon,
	user,
};

// `user.role`, the platform role (admin plugin; rule 6): everyone is `user`, the people running
// ekklesiaio are `platformAdmin`. It grants no church data, only the admin plugin's own actions (ban,
// impersonate, ...), so it has no entry in `churchRoles` and the other way round.
export const platformRoles = {
	user: accessControl.newRole({}),
	// better-auth's built-in admin role. It deliberately leaves out `impersonate-admins`.
	platformAdmin: accessControl.newRole({ ...adminAc.statements }),
};

export type Permissions = Record<string, string[]>;

// `member.role` / `user.role` can hold a comma-separated list. Empty parts are dropped.
export function parseRoles(value: unknown): string[] {
	const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
	return parts.map((part) => String(part).trim()).filter((part) => part !== '');
}

export function isChurchRole(name: string): boolean {
	// Not `name in churchRoles`: `in` walks the prototype chain, so "toString" would pass.
	return Object.hasOwn(churchRoles, name);
}

// The union of the statements of every church role in `roles`, for a church that has `products`, as
// `{ resource: actions[] }`. Shipped as `permissions` in the session and `perms` in the JWT, so both always
// agree. Unknown roles grant nothing (fail closed), and so does a resource whose product the church
// doesn't have (rule 18). Actions keep the order they are declared in (first role first). Returns copies.
export function permissionsFor(roles: readonly string[], products: readonly string[]): Permissions {
	const permissions: Permissions = {};
	for (const name of roles) {
		if (!isChurchRole(name)) continue;
		const statements: Record<string, readonly string[] | undefined> =
			churchRoles[name as keyof typeof churchRoles].statements;
		for (const [resource, actions] of Object.entries(statements)) {
			const product = Object.hasOwn(productOf, resource) ? productOf[resource] : undefined;
			if (!actions || product === undefined || !products.includes(product)) continue;
			const granted = permissions[resource] ?? [];
			permissions[resource] = granted;
			for (const action of actions) {
				if (!granted.includes(action)) granted.push(action);
			}
		}
	}
	return permissions;
}

// True when `permissions` holds every `resource:action` in `names`.
export function holdsAll(permissions: Permissions, names: readonly string[]): boolean {
	return names.every((name) => {
		const parsed = parsePermission(name);
		return (
			parsed !== null && Object.hasOwn(permissions, parsed[0]) && (permissions[parsed[0]]?.includes(parsed[1]) ?? false)
		);
	});
}

// An admin account is anyone whose roles carry `adminAccounts: manage` (rule 14). Compares
// permissions, not role names, so a new role with it needs no change to the guard.
export function isAdminAccount(roles: readonly string[]): boolean {
	return holdsAll(permissionsFor(roles, Object.values(productOf)), ['adminAccounts:manage']);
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
