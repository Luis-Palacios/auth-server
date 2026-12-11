import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChurchInfo } from '../data/churches.js';
import { permissionsFor } from '../permissions/statements.js';
import {
	buildChurchSessionFields,
	buildJwtClaims,
	type Membership,
	pickChurch,
	platformRoleOf,
	sortMemberships,
} from './church-session.js';

function church(id: string, name: string, ministryName: string, products = ['members']): ChurchInfo {
	return {
		id,
		name,
		slug: id,
		products,
		ministry: {
			id: ministryName.toLowerCase(),
			name: ministryName,
			slug: ministryName.toLowerCase(),
			initial: ministryName[0] ?? '',
			logoUrl: null,
		},
	};
}

const managua: Membership = {
	church: church('petra-managua', 'Petra Managua', 'Petra'),
	roles: ['elder', 'smallGroupLeader'],
};
const sur: Membership = { church: church('petra-sur', 'Petra Carretera Sur', 'Petra'), roles: ['deacon'] };
const zion: Membership = { church: church('zion-1', 'Zion Centro', 'Zion Ministry'), roles: ['admin'] };

describe('platformRoleOf', () => {
	it('is platformAdmin only for that exact role', () => {
		assert.equal(platformRoleOf('platformAdmin'), 'platformAdmin');
		for (const role of ['user', 'admin', 'elder', 'pending', '', null, undefined, 'PlatformAdmin']) {
			assert.equal(platformRoleOf(role), 'user', String(role));
		}
	});
});

describe('sortMemberships', () => {
	it('orders by ministry name, then church name', () => {
		const sorted = sortMemberships([zion, sur, managua]);
		assert.deepEqual(
			sorted.map((m) => m.church.id),
			['petra-sur', 'petra-managua', 'zion-1'],
		);
	});
});

describe('pickChurch (rule 10)', () => {
	it('keeps the session church while the user holds a role there', () => {
		assert.equal(pickChurch([managua, sur], 'petra-sur', 'petra-managua')?.church.id, 'petra-sur');
	});

	it('uses the church used last when the session has none', () => {
		assert.equal(pickChurch([managua, sur, zion], null, 'zion-1')?.church.id, 'zion-1');
		assert.equal(pickChurch([managua, sur, zion], undefined, 'zion-1')?.church.id, 'zion-1');
	});

	it('falls to the first church by ministry name, then church name, when last church is gone or unknown', () => {
		assert.equal(pickChurch([zion, managua, sur], null, null)?.church.id, 'petra-sur');
		assert.equal(pickChurch([zion, managua, sur], null, 'gone')?.church.id, 'petra-sur');
		assert.equal(pickChurch([zion, managua], null, null)?.church.id, 'petra-managua');
	});

	it('moves off a church the user lost (rule 11), to the last church if still held, else the first', () => {
		assert.equal(pickChurch([managua, zion], 'petra-sur', 'zion-1')?.church.id, 'zion-1');
		assert.equal(pickChurch([managua, zion], 'petra-sur', 'petra-sur')?.church.id, 'petra-managua');
		assert.equal(pickChurch([managua], 'petra-sur', null)?.church.id, 'petra-managua');
	});

	it('is null with no church at all', () => {
		assert.equal(pickChurch([], 'petra-managua', 'petra-managua'), null);
	});
});

describe('buildChurchSessionFields', () => {
	it('builds the contract for the current church', () => {
		const fields = buildChurchSessionFields([zion, sur, managua], managua, 'platformAdmin');
		assert.equal(fields.platformRole, 'platformAdmin');
		assert.deepEqual(fields.church, {
			id: 'petra-managua',
			name: 'Petra Managua',
			slug: 'petra-managua',
			products: ['members'],
			ministry: { id: 'petra', name: 'Petra', slug: 'petra', initial: 'P', logoUrl: null },
		});
		assert.deepEqual(
			fields.churches.map((c) => c.id),
			['petra-sur', 'petra-managua', 'zion-1'],
		);
		// The list has no products or roles, only the switcher's data.
		assert.deepEqual(Object.keys(fields.churches[0] ?? {}).sort(), ['id', 'ministry', 'name', 'slug']);
		assert.deepEqual(fields.roles, ['elder', 'smallGroupLeader']);
		assert.deepEqual(fields.permissions, permissionsFor(['elder', 'smallGroupLeader'], ['members']));
	});

	it('gives only the current church its roles and permissions', () => {
		const fields = buildChurchSessionFields([managua, sur], sur, 'user');
		assert.equal(fields.church?.id, 'petra-sur');
		assert.deepEqual(fields.roles, ['deacon']);
		assert.equal(fields.permissions.invitation, undefined);
		assert.equal(fields.platformRole, 'user');
	});

	it('drops the permissions of a product the church does not have', () => {
		const noProducts: Membership = { church: church('c', 'C', 'M', []), roles: ['admin'] };
		const fields = buildChurchSessionFields([noProducts], noProducts, 'user');
		assert.deepEqual(fields.permissions, {});
		assert.deepEqual(fields.roles, ['admin']);
	});

	it('shows no unknown role name, which grants nothing anyway', () => {
		const odd: Membership = { church: managua.church, roles: ['pending', 'deacon', 'owner'] };
		const fields = buildChurchSessionFields([odd], odd, 'user');
		assert.deepEqual(fields.roles, ['deacon']);
		assert.deepEqual(fields.permissions, permissionsFor(['deacon'], ['members']));
	});

	it('has no church, roles or permissions with no church, but still lists churches', () => {
		const fields = buildChurchSessionFields([], null, 'user');
		assert.equal(fields.church, null);
		assert.deepEqual(fields.churches, []);
		assert.deepEqual(fields.roles, []);
		assert.deepEqual(fields.permissions, {});
	});

	it('returns copies, so a caller cannot change a church', () => {
		const fields = buildChurchSessionFields([managua], managua, 'user');
		fields.church?.products.push('guests');
		assert.deepEqual(managua.church.products, ['members']);
	});
});

describe('buildJwtClaims', () => {
	it('carries church, roles and perms, and no `role`', () => {
		const claims = buildJwtClaims(managua);
		assert.deepEqual(Object.keys(claims).sort(), ['church', 'perms', 'roles']);
		assert.equal(claims.church, 'petra-managua');
		assert.deepEqual(claims.roles, ['elder', 'smallGroupLeader']);
		assert.deepEqual(claims.perms, permissionsFor(['elder', 'smallGroupLeader'], ['members']));
	});

	it('agrees with the session for the same church', () => {
		const fields = buildChurchSessionFields([managua], managua, 'user');
		const claims = buildJwtClaims(managua);
		assert.deepEqual(claims.perms, fields.permissions);
		assert.deepEqual(claims.roles, fields.roles);
		assert.equal(claims.church, fields.church?.id);
	});

	it('has no church claim and empty perms with no church', () => {
		const claims = buildJwtClaims(null);
		assert.deepEqual(claims, { roles: [], perms: {} });
		assert.equal('church' in claims, false);
	});
});
