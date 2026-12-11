import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withChurch } from './church-link.js';

describe('withChurch', () => {
	it('adds ?church= to a path with no query', () => {
		assert.equal(withChurch('/groups/reports/12', 'petra-managua'), '/groups/reports/12?church=petra-managua');
	});

	it('adds &church= to a path with a query', () => {
		assert.equal(
			withChurch('/groups/reports/12?person=5', 'petra-managua'),
			'/groups/reports/12?person=5&church=petra-managua',
		);
	});

	it('encodes the id and keeps a fragment last', () => {
		assert.equal(withChurch('/care-log/3#x', 'a b'), '/care-log/3?church=a%20b#x');
	});
});
