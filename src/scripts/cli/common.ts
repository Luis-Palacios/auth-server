import { type ParseArgsOptionsConfig, parseArgs } from 'node:util';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { z } from 'zod';

// Shared by the platform scripts (`pnpm cli <command>`; multi-tenancy spec, *Scripts*). These are for the
// people running ekklesiaio only: nothing in the apps calls them, and each logs what it did, which is the
// audit record (who ran the task is in CloudTrail).

export class UsageError extends Error {}

// Exit codes, as set-role.ts had them: 0 done, 1 failure at run time, 2 usage error.
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

export function parseFlags<T extends ParseArgsOptionsConfig>(args: string[], options: T) {
	try {
		return parseArgs({ args, options, strict: true, allowPositionals: false }).values;
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error));
	}
}

export function required(value: string | undefined, flag: string): string {
	if (value === undefined || value.trim() === '') throw new UsageError(`--${flag} is required.`);
	return value.trim();
}

// Only DATABASE_URL, like set-role.ts and migrate.ts, so the DB-only commands work when the app's config is broken.
export async function withDb<T>(run: (db: NodePgDatabase) => Promise<T>): Promise<T> {
	const env = z
		.object({ DATABASE_URL: z.string().min(1, 'DATABASE_URL must be set (see .env.example)') })
		.safeParse(process.env);
	if (!env.success) throw new Error(`Invalid environment configuration:\n${z.prettifyError(env.error)}`);
	const client = new Client({ connectionString: env.data.DATABASE_URL, connectionTimeoutMillis: 5_000 });
	await client.connect();
	try {
		return await run(drizzle({ client }));
	} finally {
		await client.end();
	}
}
