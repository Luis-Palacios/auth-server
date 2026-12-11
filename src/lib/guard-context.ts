import type { createAuthMiddleware } from 'better-auth/api';

// What a `hooks.before` handler receives. The guards are plain functions of this, composed into the one
// middleware in auth.ts (better-auth takes a single `hooks.before`).
export type GuardContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];
