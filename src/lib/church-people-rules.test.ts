import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { permissionsFor } from '../permissions/statements.js';
import { canListPeople, checkPeopleAction } from './church-people-rules.js';

const admin = { userId: 'a', roles: ['admin'] };
const elder = { userId: 'e', roles: ['elder'] };
const both = { userId: 'b', roles: ['deacon', 'admin'] };

describe('checkPeopleAction: roles that can be asked for', () => {
	it('refuses unknown, empty, owner, member and pending roles', () => {
		for (const roles of [[], ['owner'], ['member'], ['pending'], ['elder', 'nope'], ['platformAdmin']]) {
			assert.equal(checkPeopleAction(admin, { kind: 'invite', roles })?.code, 'INVALID_ROLE', roles.join());
			assert.equal(
				checkPeopleAction(admin, { kind: 'setRoles', roles, targetUserId: 'x', targetRoles: ['deacon'] })?.code,
				'INVALID_ROLE',
			);
		}
	});
});

describe('checkPeopleAction: admin accounts (rule 14)', () => {
	it('lets an admin give, change and remove anything', () => {
		assert.equal(checkPeopleAction(admin, { kind: 'invite', roles: ['admin', 'elder'] }), null);
		assert.equal(
			checkPeopleAction(admin, { kind: 'setRoles', roles: ['deacon'], targetUserId: 'x', targetRoles: ['admin'] }),
			null,
		);
		assert.equal(checkPeopleAction(admin, { kind: 'remove', targetUserId: 'x', targetRoles: ['admin'] }), null);
		assert.equal(checkPeopleAction(both, { kind: 'invite', roles: ['admin'] }), null);
	});

	it('stops an elder from inviting or assigning admin, in a list too', () => {
		for (const roles of [['admin'], ['deacon', 'admin']]) {
			assert.equal(checkPeopleAction(elder, { kind: 'invite', roles })?.code, 'YOU_CANNOT_ASSIGN_ADMIN_ROLE');
			assert.equal(
				checkPeopleAction(elder, { kind: 'setRoles', roles, targetUserId: 'x', targetRoles: ['deacon'] })?.code,
				'YOU_CANNOT_ASSIGN_ADMIN_ROLE',
			);
		}
	});

	it('stops an elder from changing, removing or cancelling an invitation of an admin', () => {
		assert.equal(
			checkPeopleAction(elder, {
				kind: 'setRoles',
				roles: ['deacon'],
				targetUserId: 'x',
				targetRoles: ['elder', 'admin'],
			})?.code,
			'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
		);
		assert.equal(
			checkPeopleAction(elder, { kind: 'remove', targetUserId: 'x', targetRoles: ['admin'] })?.code,
			'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
		);
		assert.equal(
			checkPeopleAction(elder, { kind: 'cancelInvitation', invitationRoles: ['admin'] })?.code,
			'YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS',
		);
	});

	it('lets an elder manage everyone else', () => {
		assert.equal(checkPeopleAction(elder, { kind: 'invite', roles: ['elder', 'deacon'] }), null);
		assert.equal(
			checkPeopleAction(elder, {
				kind: 'setRoles',
				roles: ['smallGroupLeader'],
				targetUserId: 'x',
				targetRoles: ['deacon'],
			}),
			null,
		);
		assert.equal(checkPeopleAction(elder, { kind: 'remove', targetUserId: 'x', targetRoles: ['elder'] }), null);
		assert.equal(checkPeopleAction(elder, { kind: 'cancelInvitation', invitationRoles: ['deacon'] }), null);
	});
});

describe('checkPeopleAction: not yourself', () => {
	it('refuses changing your own roles, admins included', () => {
		for (const actor of [admin, elder]) {
			const found = checkPeopleAction(actor, {
				kind: 'setRoles',
				roles: ['deacon'],
				targetUserId: actor.userId,
				targetRoles: actor.roles,
			});
			assert.equal(found?.code, 'YOU_CANNOT_CHANGE_YOUR_OWN_ROLE');
			assert.equal(found?.status, 'BAD_REQUEST');
		}
	});

	it('refuses removing yourself or leaving', () => {
		assert.equal(
			checkPeopleAction(admin, { kind: 'remove', targetUserId: 'a', targetRoles: ['admin'] })?.code,
			'YOU_CANNOT_REMOVE_YOURSELF',
		);
		assert.equal(checkPeopleAction(elder, { kind: 'leave' })?.code, 'YOU_CANNOT_REMOVE_YOURSELF');
	});
});

describe('canListPeople', () => {
	it('is for admin and elder only', () => {
		for (const role of ['admin', 'elder']) {
			const permissions = permissionsFor([role], ['members']);
			assert.equal(canListPeople(permissions, 'members'), true, role);
			assert.equal(canListPeople(permissions, 'invitations'), true, role);
		}
		for (const role of ['deacon', 'smallGroupLeader', 'user']) {
			const permissions = permissionsFor([role], ['members']);
			assert.equal(canListPeople(permissions, 'members'), false, role);
			assert.equal(canListPeople(permissions, 'invitations'), false, role);
		}
		assert.equal(canListPeople(permissionsFor(['admin'], []), 'members'), false);
	});
});
