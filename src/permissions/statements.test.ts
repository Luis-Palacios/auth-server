import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	churchRoles,
	holdsAll,
	isAdminAccount,
	isKnownPermission,
	parseRoles,
	permissionsFor,
	platformRoles,
	productOf,
} from './statements.js';

const MEMBERS = ['members'];

describe('removed resources', () => {
	it('grants neither membershipApplications nor the old `invites` to any role', () => {
		for (const role of Object.keys(churchRoles)) {
			const permissions = permissionsFor([role], MEMBERS);
			assert.equal(permissions.membershipApplications, undefined, role);
			assert.equal(permissions.invites, undefined, role);
		}
		assert.equal(isKnownPermission('invites:create'), false);
		for (const action of ['view', 'approve', 'reject']) {
			assert.equal(isKnownPermission(`membershipApplications:${action}`), false, action);
		}
	});

	it('has no `pending` church role', () => {
		assert.equal(Object.hasOwn(churchRoles, 'pending'), false);
		assert.deepEqual(permissionsFor(['pending'], MEMBERS), {});
	});
});

describe('invitation and member permissions (rule 13)', () => {
	it('gives admin and elder invitation create and cancel, and member update and delete', () => {
		for (const role of ['admin', 'elder']) {
			const permissions = permissionsFor([role], MEMBERS);
			assert.deepEqual(permissions.invitation, ['create', 'cancel'], role);
			assert.deepEqual(permissions.member, ['update', 'delete'], role);
		}
	});

	it('gives nobody else either', () => {
		for (const role of ['smallGroupLeader', 'deacon', 'user']) {
			const permissions = permissionsFor([role], MEMBERS);
			assert.equal(permissions.invitation, undefined, role);
			assert.equal(permissions.member, undefined, role);
		}
	});

	it('keeps `adminAccounts: manage` for admin only, and gives no church role the platform `user` actions', () => {
		assert.deepEqual(permissionsFor(['admin'], MEMBERS).adminAccounts, ['manage']);
		for (const role of ['elder', 'smallGroupLeader', 'deacon', 'user']) {
			assert.equal(permissionsFor([role], MEMBERS).adminAccounts, undefined, role);
		}
		// Banning and setting the platform role belong to platformAdmin (rule 15), not to a church role.
		for (const role of Object.keys(churchRoles)) {
			assert.equal(permissionsFor([role], MEMBERS).user, undefined, role);
			assert.equal(permissionsFor([role], MEMBERS).session, undefined, role);
		}
	});
});

describe('prayerRequest permissions', () => {
	it('gives admin and elder all four actions', () => {
		for (const role of ['admin', 'elder']) {
			assert.deepEqual(permissionsFor([role], MEMBERS).prayerRequest, ['all', 'view', 'create', 'update'], role);
		}
	});

	it('gives smallGroupLeader and deacon view, create and update, not all', () => {
		for (const role of ['smallGroupLeader', 'deacon']) {
			assert.deepEqual(permissionsFor([role], MEMBERS).prayerRequest, ['view', 'create', 'update'], role);
		}
	});

	it('gives the plain `user` role nothing', () => {
		assert.equal(permissionsFor(['user'], MEMBERS).prayerRequest, undefined);
	});

	it('knows the four permissions and rejects others', () => {
		for (const action of ['all', 'view', 'create', 'update']) {
			assert.equal(isKnownPermission(`prayerRequest:${action}`), true, action);
		}
		assert.equal(isKnownPermission('prayerRequest:delete'), false);
	});
});

describe('permissionsFor', () => {
	it('gives nothing to a missing, empty or inherited role name', () => {
		for (const role of ['', 'toString', '__proto__', 'constructor', 'owner', 'member', 'platformAdmin']) {
			assert.deepEqual(permissionsFor([role], MEMBERS), {}, role);
		}
		assert.deepEqual(permissionsFor([], MEMBERS), {});
	});

	it('ignores an unknown role and keeps the known ones', () => {
		assert.deepEqual(permissionsFor(['nobody', 'deacon'], MEMBERS), permissionsFor(['deacon'], MEMBERS));
	});

	it('is the union of several roles, each action once, in declared order', () => {
		const merged = permissionsFor(['smallGroupLeader', 'elder'], MEMBERS);
		assert.deepEqual(merged.members, ['view', 'search', 'update', 'all', 'create', 'link', 'setStatus']);
		assert.deepEqual(merged.invitation, ['create', 'cancel']);
		// Order of the roles doesn't change what is granted.
		const other = permissionsFor(['elder', 'smallGroupLeader'], MEMBERS);
		for (const [resource, actions] of Object.entries(merged)) {
			assert.deepEqual([...(other[resource] ?? [])].sort(), [...actions].sort(), resource);
		}
		assert.deepEqual(Object.keys(other).sort(), Object.keys(merged).sort());
	});

	it('lets a second role add what the first lacks', () => {
		const merged = permissionsFor(['user', 'deacon'], MEMBERS);
		assert.deepEqual(merged.smallGroups, ['view', 'update', 'manageMembers']);
		assert.deepEqual(merged.ownProfile, ['update']);
	});

	it('returns copies a caller cannot use to change a role', () => {
		const first = permissionsFor(['admin'], MEMBERS);
		first.members?.push('hacked');
		delete first.guests;
		assert.equal(permissionsFor(['admin'], MEMBERS).members?.includes('hacked'), false);
		assert.ok(permissionsFor(['admin'], MEMBERS).guests);
	});

	it('drops the resources of a product the church does not have (rule 18)', () => {
		assert.deepEqual(permissionsFor(['admin', 'elder'], []), {});
		assert.deepEqual(permissionsFor(['admin'], ['guestsProduct']), {});
		assert.deepEqual(permissionsFor(['admin'], MEMBERS), permissionsFor(['admin'], ['guestsProduct', 'members']));
	});

	it('tags every resource a church role grants with a product', () => {
		for (const role of Object.keys(churchRoles)) {
			for (const resource of Object.keys(permissionsFor([role], MEMBERS))) {
				assert.ok(Object.hasOwn(productOf, resource), `${role}: ${resource} has no product`);
			}
		}
	});
});

describe('platform roles (rule 6)', () => {
	it('are user and platformAdmin, and grant no church resource', () => {
		assert.deepEqual(Object.keys(platformRoles).sort(), ['platformAdmin', 'user']);
		for (const resource of Object.keys(platformRoles.platformAdmin.statements)) {
			assert.equal(Object.hasOwn(productOf, resource), false, resource);
		}
		// (`user` is also the name of a church role, with its own permissions; it is not tested here.)
		assert.deepEqual(permissionsFor(['platformAdmin'], MEMBERS), {});
	});

	it('lets platformAdmin ban and set roles, and plain users do neither', () => {
		assert.ok(platformRoles.platformAdmin.statements.user?.includes('ban'));
		assert.ok(platformRoles.platformAdmin.statements.user?.includes('set-role'));
		assert.equal(Object.keys(platformRoles.user.statements).length, 0);
	});
});

describe('parseRoles', () => {
	it('splits, trims and drops empty parts', () => {
		assert.deepEqual(parseRoles('admin, elder,,'), ['admin', 'elder']);
		assert.deepEqual(parseRoles([' deacon ', 'user']), ['deacon', 'user']);
		assert.deepEqual(parseRoles(null), []);
		assert.deepEqual(parseRoles(undefined), []);
		assert.deepEqual(parseRoles(''), []);
	});
});

describe('holdsAll and isAdminAccount', () => {
	it('checks every listed resource:action, and a misspelt one never matches', () => {
		const elder = permissionsFor(['elder'], MEMBERS);
		assert.equal(holdsAll(elder, ['members:all', 'invitation:create']), true);
		assert.equal(holdsAll(elder, ['members:all', 'adminAccounts:manage']), false);
		assert.equal(holdsAll(elder, ['members']), false);
		assert.equal(holdsAll({}, ['toString:call']), false);
	});

	it('is true for any role list holding adminAccounts: manage', () => {
		assert.equal(isAdminAccount(['admin']), true);
		assert.equal(isAdminAccount(['elder', 'admin']), true);
		assert.equal(isAdminAccount(['elder', 'deacon']), false);
		assert.equal(isAdminAccount([]), false);
		assert.equal(isAdminAccount(['platformAdmin']), false);
	});
});
