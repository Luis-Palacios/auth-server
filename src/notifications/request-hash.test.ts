import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { notificationRequestHash } from './request-hash.js';

const request = {
	recipientUserId: 'user-1',
	template: 'care-log.shared',
	data: { actorName: 'Ana', kind: 'visit', occurredOn: '2026-12-01', reason: 'elder', nested: { b: 1, a: [2, 1] } },
	path: '/care-log/7?church=c1',
};

describe('notificationRequestHash', () => {
	it('ignores the order of object keys, at every level', () => {
		const reordered = {
			path: request.path,
			data: { nested: { a: [2, 1], b: 1 }, reason: 'elder', occurredOn: '2026-12-01', kind: 'visit', actorName: 'Ana' },
			template: request.template,
			recipientUserId: request.recipientUserId,
		};
		assert.equal(notificationRequestHash(reordered), notificationRequestHash(request));
	});

	it('changes with any field, and with the order of an array', () => {
		const base = notificationRequestHash(request);
		assert.notEqual(notificationRequestHash({ ...request, recipientUserId: 'user-2' }), base);
		assert.notEqual(notificationRequestHash({ ...request, template: 'care-log-conversation.new' }), base);
		assert.notEqual(notificationRequestHash({ ...request, path: '/care-log/8?church=c1' }), base);
		assert.notEqual(notificationRequestHash({ ...request, data: { ...request.data, actorName: 'Ane' } }), base);
		assert.notEqual(
			notificationRequestHash({ ...request, data: { ...request.data, nested: { b: 1, a: [1, 2] } } }),
			base,
		);
	});

	it('tells a missing value from null and from a string', () => {
		const hashes = [{}, { x: null }, { x: 'null' }, { x: '' }].map((data) =>
			notificationRequestHash({ ...request, data }),
		);
		assert.equal(new Set(hashes).size, hashes.length);
	});
});
