import type { ChurchInfo, MinistryInfo } from '../data/churches.js';
import { isChurchRole, type Permissions, parseRoles, permissionsFor } from '../permissions/statements.js';

// The pure part of "which church is this request in" (multi-tenancy rules 9-11 and the session / JWT
// contract). No database and no config here, so it is unit-tested; church-context.ts loads the data.

// One church a user belongs to, with their roles in it.
export type Membership = { church: ChurchInfo; roles: string[] };

export type PlatformRole = 'user' | 'platformAdmin';

// `user.role` is the platform role (rule 6). Anything that isn't `platformAdmin` (an old church role the
// data migration hasn't cleaned yet, a typo, null) is a plain user, never an admin.
export function platformRoleOf(role: unknown): PlatformRole {
	return parseRoles(role).includes('platformAdmin') ? 'platformAdmin' : 'user';
}

// Display order of the churches (rule 10 "first church by ministry name, then church name").
export function sortMemberships(memberships: readonly Membership[]): Membership[] {
	const collator = new Intl.Collator('en', { sensitivity: 'base' });
	return [...memberships].sort(
		(a, b) =>
			collator.compare(a.church.ministry.name, b.church.ministry.name) ||
			collator.compare(a.church.name, b.church.name) ||
			collator.compare(a.church.id, b.church.id),
	);
}

// Rule 10, and what keeps a session valid when its church is lost (rule 11): the session's own church if the
// user still holds a role there, else the church they used last, else their first church (by ministry name,
// then church name). null = no church at all, the "no church yet" state.
export function pickChurch(
	memberships: readonly Membership[],
	activeChurchId: string | null | undefined,
	lastChurchId: string | null | undefined,
): Membership | null {
	const sorted = sortMemberships(memberships);
	const byId = (id: string | null | undefined) => (id ? sorted.find((m) => m.church.id === id) : undefined);
	return byId(activeChurchId) ?? byId(lastChurchId) ?? sorted[0] ?? null;
}

export type SessionChurch = {
	id: string;
	name: string;
	slug: string;
	products: string[];
	ministry: MinistryInfo;
};

export type SessionChurchSummary = { id: string; name: string; slug: string; ministry: MinistryInfo };

// What the session adds to better-auth's `{ user, session }` (the contract in the spec).
export type ChurchSessionFields = {
	platformRole: PlatformRole;
	church: SessionChurch | null;
	churches: SessionChurchSummary[];
	roles: string[];
	permissions: Permissions;
};

// The roles shown to the client: the ones that exist. An unknown name in `member.role` grants nothing and
// is not shown, though the person still belongs to the church.
function knownRoles(roles: readonly string[]): string[] {
	return roles.filter(isChurchRole);
}

export function buildChurchSessionFields(
	memberships: readonly Membership[],
	active: Membership | null,
	platformRole: unknown,
): ChurchSessionFields {
	const sorted = sortMemberships(memberships);
	return {
		platformRole: platformRoleOf(platformRole),
		church: active
			? {
					id: active.church.id,
					name: active.church.name,
					slug: active.church.slug,
					products: [...active.church.products],
					ministry: { ...active.church.ministry },
				}
			: null,
		churches: sorted.map(({ church }) => ({
			id: church.id,
			name: church.name,
			slug: church.slug,
			ministry: { ...church.ministry },
		})),
		roles: active ? knownRoles(active.roles) : [],
		permissions: active ? permissionsFor(active.roles, active.church.products) : {},
	};
}

// The JWT's claims besides `sub` (which better-auth sets): `{ church, roles, perms }`. With no church there
// is no `church` claim and `perms` is `{}`. There is no `role` claim any more.
export type JwtChurchClaims = { church?: string; roles: string[]; perms: Permissions };

export function buildJwtClaims(active: Membership | null): JwtChurchClaims {
	if (!active) return { roles: [], perms: {} };
	return {
		church: active.church.id,
		roles: knownRoles(active.roles),
		perms: permissionsFor(active.roles, active.church.products),
	};
}
