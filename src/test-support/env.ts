// Import this first in a test file that loads config.ts (directly or through auth.ts, db, a route): it
// sets the environment config.ts validates at import time. Every value is set here, whatever the shell has
// (a sourced .env, NODE_ENV=production), so the tests behave the same everywhere; TEST_DATABASE_URL is the
// only input.
//
// DATABASE_URL comes only from TEST_DATABASE_URL, never from the shell, so a test can't reach the dev
// database by accident. Without TEST_DATABASE_URL it points at a closed port: the pool is created but never
// connects, and the integration suites (`describe(..., { skip: noDatabase })`) are skipped.
//
// TEST_DATABASE_URL must name an empty, migrated database whose name contains "test" or "scratch"
// (`DATABASE_URL=<it> pnpm exec tsx src/migrate.ts`). The tests only add rows with random ids and delete
// them afterwards, so they can share one database and run in parallel.

export const testDatabaseUrl = process.env.TEST_DATABASE_URL || undefined;

if (testDatabaseUrl !== undefined) {
	const name = new URL(testDatabaseUrl).pathname.slice(1);
	if (!/test|scratch/i.test(name)) {
		throw new Error(`TEST_DATABASE_URL must name a database containing "test" or "scratch", not "${name}"`);
	}
}

export const noDatabase = testDatabaseUrl === undefined;

// The token the internal routes expect in X-Internal-Token during tests.
export const INTERNAL_TOKEN = 'test-internal-token-0123456789abcdef';

const testEnv: Record<string, string> = {
	// Not production: better-auth's rate limiter stays off.
	NODE_ENV: 'test',
	BETTER_AUTH_SECRET: 'test-secret-not-for-production-0123456789',
	BETTER_AUTH_URL: 'http://localhost:5000',
	STAFF_APP_URL: 'http://localhost:3001',
	TRUSTED_PROXIES: '',
	TRUSTED_ORIGINS: '',
	CORS_ORIGINS: '',
	RESEND_API_KEY: 're_test_not_used',
	RESEND_FROM_EMAIL: 'no-reply@example.com',
	INTERNAL_API_TOKEN: INTERNAL_TOKEN,
	// Required together with the token. Nothing listens there: the notifier only fires on an accepted
	// invitation, which no test does.
	MEMBERSHIP_API_URL: 'http://127.0.0.1:9',
	PUSH_NOTIFICATIONS_ENABLED: 'false',
	VAPID_PUBLIC_KEY: '',
	VAPID_PRIVATE_KEY: '',
	VAPID_SUBJECT: '',
	DATABASE_URL: testDatabaseUrl ?? 'postgresql://unused:unused@127.0.0.1:1/unused',
	// Fail fast instead of waiting 5 s when something reaches the database without TEST_DATABASE_URL.
	DB_CONNECTION_TIMEOUT_MS: '1000',
};

for (const [key, value] of Object.entries(testEnv)) {
	process.env[key] = value;
}
