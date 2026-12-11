import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isKnownPermission, permissionsFor, rolesWithAll } from './statements.js';

describe('removed membershipApplications permissions', () => {
	it('is not granted to any role and is no longer a known permission', () => {
		for (const role of ['admin', 'elder', 'smallGroupLeader', 'deacon', 'user', 'pending']) {
			assert.equal(permissionsFor(role).membershipApplications, undefined, role);
		}
		for (const action of ['view', 'approve', 'reject']) {
			assert.equal(isKnownPermission(`membershipApplications:${action}`), false, action);
		}
	});
});

describe('prayerRequest permissions', () => {
	it('gives admin and elder all four actions', () => {
		for (const role of ['admin', 'elder']) {
			assert.deepEqual(permissionsFor(role).prayerRequest, ['all', 'view', 'create', 'update'], role);
		}
	});

	it('gives smallGroupLeader and deacon view, create and update, not all', () => {
		for (const role of ['smallGroupLeader', 'deacon']) {
			assert.deepEqual(permissionsFor(role).prayerRequest, ['view', 'create', 'update'], role);
		}
	});

	it('gives user and pending nothing', () => {
		for (const role of ['user', 'pending']) {
			assert.equal(permissionsFor(role).prayerRequest, undefined, role);
		}
	});

	it('gives nothing to a missing, null or inherited role name', () => {
		for (const role of [undefined, null, '', 'toString']) {
			assert.deepEqual(permissionsFor(role), {}, String(role));
		}
	});

	it('knows the four permissions and rejects others', () => {
		for (const action of ['all', 'view', 'create', 'update']) {
			assert.equal(isKnownPermission(`prayerRequest:${action}`), true, action);
		}
		assert.equal(isKnownPermission('prayerRequest:delete'), false);
	});

	it('lists the roles holding each permission', () => {
		assert.deepEqual(rolesWithAll(['prayerRequest:all']).sort(), ['admin', 'elder']);
		assert.deepEqual(rolesWithAll(['prayerRequest:view', 'prayerRequest:update']).sort(), [
			'admin',
			'deacon',
			'elder',
			'smallGroupLeader',
		]);
	});
});
