import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { INTERNAL_TOKEN, noDatabase } from '../../test-support/env.js';
import type { Fixtures, TestUser } from '../../test-support/fixtures.js';

// Loaded after env.js has filled in the environment: config.ts validates it on import.
const { db, pool } = await import('../../data/database.js');
const { user } = await import('../../data/schemas/auth-schema.js');
const { notificationSends } = await import('../../data/schemas/notification-sends.js');
const { internalRoute } = await import('./index.js');

// The contract members-api relies on: status codes and error `code`s decide whether it retries, and a
// retry must never send a second email. Mounted as src/index.ts mounts it.
const app = new Hono().route('/internal', internalRoute);

function call(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}) {
	const headers = new Headers({ 'content-type': 'application/json' });
	if (init.token !== null) headers.set('x-internal-token', init.token ?? INTERNAL_TOKEN);
	return app.request(path, {
		method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
		headers,
		...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
	});
}

async function errorCode(response: Response): Promise<{ status: number; code: unknown }> {
	const body = (await response.json()) as { code?: unknown };
	return { status: response.status, code: body.code };
}

after(() => pool.end());

describe('internal API: the token', () => {
	it('refuses a missing or wrong X-Internal-Token with 401 invalid_token', async () => {
		assert.deepEqual(await errorCode(await call('/internal/users/with-permission', { token: null })), {
			status: 401,
			code: 'invalid_token',
		});
		assert.deepEqual(await errorCode(await call('/internal/users/with-permission', { token: `${INTERNAL_TOKEN}x` })), {
			status: 401,
			code: 'invalid_token',
		});
		assert.deepEqual(await errorCode(await call('/internal/users/with-permission', { token: '' })), {
			status: 401,
			code: 'invalid_token',
		});
	});

	it('checks the token before anything else, unknown routes included', async () => {
		assert.equal((await call('/internal/nope', { token: null })).status, 401);
		// With the token, an unknown route is a bare 404 (members-api reads it as "not deployed").
		const response = await call('/internal/nope');
		assert.equal(response.status, 404);
	});
});

describe('internal API: input checks before any database read', () => {
	it('POST /notifications: a body that is not a notification is 422 invalid_request', async () => {
		for (const body of ['not json', [], { idempotencyKey: 'k' }, { ...validEnvelope(), extra: 1 }]) {
			assert.deepEqual(await errorCode(await call('/internal/notifications', { body })), {
				status: 422,
				code: 'invalid_request',
			});
		}
	});

	it('POST /notifications: no church is 400 church_required', async () => {
		const { churchId: _churchId, ...withoutChurch } = validEnvelope();
		assert.deepEqual(await errorCode(await call('/internal/notifications', { body: withoutChurch })), {
			status: 400,
			code: 'church_required',
		});
		assert.deepEqual(
			await errorCode(await call('/internal/notifications', { body: { ...withoutChurch, churchId: '' } })),
			{
				status: 400,
				code: 'church_required',
			},
		);
	});

	it('POST /notifications: a body over 16 KB is 422 invalid_request', async () => {
		const body = { ...validEnvelope(), data: { actorName: 'x'.repeat(17 * 1024) } };
		assert.deepEqual(await errorCode(await call('/internal/notifications', { body })), {
			status: 422,
			code: 'invalid_request',
		});
	});

	it('GET /users/with-permission: church and permissions are checked first', async () => {
		const path = '/internal/users/with-permission';
		assert.deepEqual(await errorCode(await call(`${path}?permission=member:update`)), {
			status: 400,
			code: 'church_required',
		});
		assert.deepEqual(await errorCode(await call(`${path}?church=c1`)), { status: 422, code: 'invalid_permission' });
		assert.deepEqual(await errorCode(await call(`${path}?church=c1&permission=member:fly`)), {
			status: 422,
			code: 'invalid_permission',
		});
		assert.deepEqual(await errorCode(await call(`${path}?church=c1&permission=members`)), {
			status: 422,
			code: 'invalid_permission',
		});
		const tooMany = Array.from({ length: 21 }, () => 'permission=member:update').join('&');
		assert.deepEqual(await errorCode(await call(`${path}?church=c1&${tooMany}`)), {
			status: 422,
			code: 'invalid_permission',
		});
	});

	it('POST /users/permissions: church and ids are checked first', async () => {
		const path = '/internal/users/permissions';
		assert.deepEqual(await errorCode(await call(path, { body: { userIds: ['u1'] } })), {
			status: 400,
			code: 'church_required',
		});
		assert.deepEqual(await errorCode(await call(path, { body: { churchId: 'c1', userIds: [] } })), {
			status: 422,
			code: 'invalid_request',
		});
		const tooMany = Array.from({ length: 501 }, (_, i) => `u${i}`);
		assert.deepEqual(await errorCode(await call(path, { body: { churchId: 'c1', userIds: tooMany } })), {
			status: 422,
			code: 'invalid_request',
		});
		assert.deepEqual(await errorCode(await call(path, { body: { churchId: 'c1', userIds: ['u1'], more: true } })), {
			status: 422,
			code: 'invalid_request',
		});
	});

	// Without TEST_DATABASE_URL the pool points at a closed port, so the first database read throws.
	it('answers a thrown error with 500 internal_error and nothing from the error', { skip: !noDatabase }, async () => {
		const response = await call('/internal/users/with-permission?church=c1&permission=member:update');
		const text = await response.text();
		assert.equal(response.status, 500);
		assert.deepEqual(JSON.parse(text), { code: 'internal_error', message: 'Unexpected error.' });
	});
});

// The notification body the tests send, valid for `care-log.shared` except for the ids they fill in.
function validEnvelope(overrides: Record<string, unknown> = {}) {
	return {
		idempotencyKey: `test-key-${crypto.randomUUID()}`,
		recipientUserId: 'user-1',
		template: 'care-log.shared',
		data: { actorName: 'Ana Pérez', kind: 'visit', occurredOn: '2026-12-01', reason: 'elder' },
		path: '/care-log/42',
		churchId: 'church-1',
		...overrides,
	};
}

describe('internal API with a database', { skip: noDatabase }, () => {
	// Imported here, not at the top: they set up the Resend stub and better-auth only when a database is there.
	let fixtures: Fixtures;
	let resendStub: typeof import('../../test-support/fixtures.js')['resendStub'];

	before(async () => {
		const module = await import('../../test-support/fixtures.js');
		fixtures = new module.Fixtures();
		resendStub = module.resendStub;
	});
	after(() => fixtures.cleanup());

	describe('POST /notifications', () => {
		let churchId: string;
		let recipient: TestUser;
		const keys: string[] = [];

		before(async () => {
			churchId = await fixtures.church();
			recipient = await fixtures.user({ locale: 'es' });
		});
		beforeEach(() => {
			resendStub.calls.length = 0;
			// A test that failed before its send must not hand its stubbed answer to the next one.
			resendStub.nextAnswer = undefined;
		});
		after(async () => {
			for (const key of keys) await db.delete(notificationSends).where(eq(notificationSends.idempotencyKey, key));
		});

		function envelope(overrides: Record<string, unknown> = {}) {
			const body = validEnvelope({ recipientUserId: recipient.id, churchId, ...overrides });
			keys.push(body.idempotencyKey);
			return body;
		}

		it('answers a church that does not exist with 400 unknown_church', async () => {
			assert.deepEqual(
				await errorCode(await call('/internal/notifications', { body: envelope({ churchId: 'nope' }) })),
				{
					status: 400,
					code: 'unknown_church',
				},
			);
		});

		it('checks the template, its data and its path', async () => {
			const cases: [Record<string, unknown>, number, string][] = [
				[{ template: 'care-log.deleted' }, 422, 'unknown_template'],
				[{ data: { actorName: 'Ana' } }, 422, 'invalid_data'],
				[{ path: '/care-log/abc' }, 422, 'invalid_data'],
				[{ path: 'https://evil.example/care-log/1' }, 422, 'invalid_data'],
				// The push-only fields with an email.
				[{ badgeCount: 1 }, 422, 'invalid_request'],
				// Push is off in the tests: retryable, not "no such route".
				[{ channel: 'push', notificationId: null, badgeCount: 0 }, 503, 'push_disabled'],
			];
			for (const [overrides, status, code] of cases) {
				assert.deepEqual(
					await errorCode(await call('/internal/notifications', { body: envelope(overrides) })),
					{ status, code },
					JSON.stringify(overrides),
				);
			}
			assert.equal(resendStub.notificationCalls().length, 0);
		});

		it('sends once, in the recipient language, with the church on the link and the key at Resend', async () => {
			const body = envelope();
			const response = await call('/internal/notifications', { body });
			assert.equal(response.status, 200);
			const { emailId } = (await response.json()) as { emailId: string };

			assert.equal(resendStub.notificationCalls().length, 1);
			const [request, options] = resendStub.notificationCalls()[0] ?? assert.fail('no send');
			assert.equal(request.to, recipient.email);
			assert.deepEqual(options, { idempotencyKey: body.idempotencyKey });
			assert.ok(request.html?.includes(`/care-log/42?church=${churchId}`), 'link names the church');
			assert.ok(request.html?.includes('Test Church'), 'footer names the church');
			// The recipient's stored language (es), not the default.
			assert.equal(request.subject, 'Ana Pérez compartió un registro de cuidado con los ancianos');

			const [row] = await db
				.select()
				.from(notificationSends)
				.where(eq(notificationSends.idempotencyKey, body.idempotencyKey));
			assert.equal(row?.status, 'sent');
			assert.equal(row?.resendEmailId, emailId);

			// A repeat (members-api lost the answer) gets the same email id and sends nothing.
			const repeat = await call('/internal/notifications', { body });
			assert.equal(repeat.status, 200);
			assert.deepEqual(await repeat.json(), { emailId });
			assert.equal(resendStub.notificationCalls().length, 1);
		});

		it('refuses the same key for a different request with 409 idempotency_conflict', async () => {
			const body = envelope();
			assert.equal((await call('/internal/notifications', { body })).status, 200);
			const changed = { ...body, data: { ...body.data, actorName: 'Someone Else' } };
			assert.deepEqual(await errorCode(await call('/internal/notifications', { body: changed })), {
				status: 409,
				code: 'idempotency_conflict',
			});
			assert.equal(resendStub.notificationCalls().length, 1);
		});

		it('after a failed send, the retry sends the stored bytes even if the address changed', async () => {
			const person = await fixtures.user();
			const body = envelope({ recipientUserId: person.id });

			resendStub.nextAnswer = {
				data: null,
				error: { name: 'rate_limit_exceeded', message: 'slow down', statusCode: 429 },
				headers: null,
			};
			assert.deepEqual(await errorCode(await call('/internal/notifications', { body })), {
				status: 503,
				code: 'send_failed',
			});
			const [pending] = await db
				.select()
				.from(notificationSends)
				.where(eq(notificationSends.idempotencyKey, body.idempotencyKey));
			assert.equal(pending?.status, 'pending');

			await db
				.update(user)
				.set({ email: `moved-${person.email}` })
				.where(eq(user.id, person.id));
			resendStub.nextAnswer = new Error('socket hang up');
			assert.deepEqual(await errorCode(await call('/internal/notifications', { body })), {
				status: 503,
				code: 'send_failed',
			});

			assert.equal((await call('/internal/notifications', { body })).status, 200);
			assert.equal(resendStub.notificationCalls().length, 3);
			const [first, , third] = resendStub.notificationCalls();
			assert.deepEqual(third, first);
			assert.equal(third?.[0].to, person.email);
		});

		it('answers 404 recipient_unavailable for an unknown, unverified or banned recipient', async () => {
			const unverified = await fixtures.user({ verified: false });
			const banned = await fixtures.user();
			await fixtures.ban(banned);
			for (const recipientUserId of ['no-such-user', unverified.id, banned.id]) {
				assert.deepEqual(
					await errorCode(await call('/internal/notifications', { body: envelope({ recipientUserId }) })),
					{
						status: 404,
						code: 'recipient_unavailable',
					},
				);
			}
			assert.equal(resendStub.notificationCalls().length, 0);

			// A ban that has run out no longer stops email.
			const expired = await fixtures.user();
			await fixtures.ban(expired, new Date(Date.now() - 60_000));
			assert.equal(
				(await call('/internal/notifications', { body: envelope({ recipientUserId: expired.id }) })).status,
				200,
			);
		});
	});

	describe('the user routes', () => {
		let churchId: string;
		let otherChurchId: string;
		let people: Record<'admin' | 'elder' | 'leader' | 'plainUser' | 'banned' | 'banExpired' | 'outsider', TestUser>;

		before(async () => {
			churchId = await fixtures.church();
			otherChurchId = await fixtures.church();
			const [admin, elder, leader, plainUser, banned, banExpired, outsider] = await Promise.all(
				Array.from({ length: 7 }, () => fixtures.user()),
			);
			if (!admin || !elder || !leader || !plainUser || !banned || !banExpired || !outsider) throw new Error('users');
			people = { admin, elder, leader, plainUser, banned, banExpired, outsider };
			await fixtures.addMember(admin, churchId, 'admin');
			await fixtures.addMember(elder, churchId, 'elder');
			await fixtures.addMember(leader, churchId, 'smallGroupLeader,user');
			await fixtures.addMember(plainUser, churchId, 'user');
			await fixtures.addMember(banned, churchId, 'elder');
			await fixtures.addMember(banExpired, churchId, 'elder');
			await fixtures.addMember(outsider, otherChurchId, 'admin');
			await fixtures.addMember(plainUser, otherChurchId, 'admin');
			await fixtures.ban(banned, new Date(Date.now() + 3_600_000));
			await fixtures.ban(banExpired, new Date(Date.now() - 60_000));
		});

		async function withPermission(church: string, ...permissions: string[]) {
			const query = permissions.map((p) => `permission=${encodeURIComponent(p)}`).join('&');
			return call(`/internal/users/with-permission?church=${encodeURIComponent(church)}&${query}`);
		}

		it('GET /with-permission: the church people holding every permission there, never banned ones', async () => {
			const response = await withPermission(churchId, 'member:update');
			assert.equal(response.status, 200);
			// Compared as sets: the route orders by the database's collation, which isn't JS's sort.
			const { userIds } = (await response.json()) as { userIds: string[] };
			assert.deepEqual(new Set(userIds), new Set([people.admin.id, people.elder.id, people.banExpired.id]));
			assert.equal(userIds.length, 3);

			// All of them, not any: only an admin holds adminAccounts.
			assert.deepEqual(await (await withPermission(churchId, 'member:update', 'adminAccounts:manage')).json(), {
				userIds: [people.admin.id],
			});
			// Roles are a list: the leader's smallGroupLeader counts next to `user`.
			const reports = (await (await withPermission(churchId, 'smallGroupReports:create')).json()) as {
				userIds: string[];
			};
			assert.ok(reports.userIds.includes(people.leader.id));
			assert.ok(!reports.userIds.includes(people.plainUser.id), 'admin in another church only');
		});

		it('GET /with-permission: a church that does not exist is 400 unknown_church', async () => {
			assert.deepEqual(await errorCode(await withPermission('nope', 'member:update')), {
				status: 400,
				code: 'unknown_church',
			});
		});

		it('POST /permissions: each user permissions in that church; unknown and banned users absent', async () => {
			const response = await call('/internal/users/permissions', {
				body: {
					churchId,
					userIds: [
						people.admin.id,
						people.plainUser.id,
						people.outsider.id,
						people.banned.id,
						'no-such-user',
						people.admin.id,
					],
				},
			});
			assert.equal(response.status, 200);
			const { users } = (await response.json()) as { users: Record<string, Record<string, string[]>> };
			assert.deepEqual(Object.keys(users).sort(), [people.admin.id, people.plainUser.id, people.outsider.id].sort());
			assert.ok(users[people.admin.id]?.adminAccounts?.includes('manage'));
			// Admin in the other church, a plain user here.
			assert.deepEqual(users[people.plainUser.id], { ownProfile: ['update'] });
			// Not a member here at all.
			assert.deepEqual(users[people.outsider.id], {});
		});

		it('POST /permissions: a church without the product grants nothing', async () => {
			const guestsOnly = await fixtures.church(['guests']);
			await fixtures.addMember(people.outsider, guestsOnly, 'elder');
			const response = await call('/internal/users/permissions', {
				body: { churchId: guestsOnly, userIds: [people.outsider.id] },
			});
			assert.deepEqual(await response.json(), { users: { [people.outsider.id]: {} } });
		});

		it('POST /permissions: a church that does not exist is 400 unknown_church', async () => {
			assert.deepEqual(
				await errorCode(
					await call('/internal/users/permissions', { body: { churchId: 'nope', userIds: [people.admin.id] } }),
				),
				{ status: 400, code: 'unknown_church' },
			);
		});
	});
});
