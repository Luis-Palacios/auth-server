# auth-server

Standalone authentication service for the `ekklesiaio` project, built on
[Better Auth](https://www.better-auth.com/).

## Status

Early-stage but running: a Hono app mounts the Better Auth handler at `/api/auth/*` and a
`/health` route, backed by a Drizzle/PostgreSQL database, with the `admin`, `jwt`, and `openAPI`
(interactive docs) plugins plus built-in rate limiting enabled. CI runs lint, typecheck, build and the
unit and integration tests on every PR. See [`ROADMAP.md`](./ROADMAP.md) for the in-progress production-readiness
hardening work (connection pooling, HTTP timeouts, rate limiting, etc.).

## Prerequisites

- [Node.js 24](https://nodejs.org/en/download) — the required JavaScript runtime (version is pinned in `.nvmrc`).
- [pnpm 12.3.4](https://pnpm.io/installation) — the required package manager.
- [PostgreSQL](https://www.postgresql.org/download/) — required by the configured Drizzle/PostgreSQL database layer. You can
  install it locally or run it in [Docker](https://docs.docker.com/get-started/get-docker/); set its connection string as
  `DATABASE_URL` in `.env`.

## Tech stack

- **TypeScript** — strict mode, ESM (`nodenext`)
- **Better Auth** — authentication, with the `admin`, `jwt`, `openAPI` plugins and built-in rate limiting enabled
- **Hono** — API mount handler, served via `@hono/node-server`
- **Drizzle ORM** — PostgreSQL database layer
- **Zod** — environment variable validation (`src/lib/config.ts`)
- **Biome** — linting and formatting
- **pnpm** — package manager

## Getting started

```bash
pnpm install
```

Copy `.env.example` to `.env` and fill in the values:

```bash
cp .env.example .env
```

Only `pnpm dev` reads `.env` (Node's `--env-file-if-exists`); variables already set in the shell
win over the file. `pnpm start` never reads it: in production, config comes from real environment
variables only. `.env` is read once at startup, so restart `pnpm dev` after editing it.

- `BETTER_AUTH_SECRET` — at least 32 characters, high entropy. Generate one with:

  ```bash
  openssl rand -base64 32
  ```

- `BETTER_AUTH_URL` — the public URL clients reach this service at (defaults to `http://localhost:5000`)
- `PORT` — the port the server binds to (defaults to `5000`; independent of `BETTER_AUTH_URL`)

## Scripts

```bash
pnpm dev                          # run the API with tsx, restarting on file changes
pnpm build                        # compile src/ to dist/ (tsconfig.build.json)
pnpm start                        # run the compiled server: node --enable-source-maps dist/index.js
pnpm typecheck                    # type-check (tsc --noEmit)
pnpm test                         # unit tests; integration tests too when TEST_DATABASE_URL is set

pnpm exec biome check .           # lint
pnpm exec biome check --write .   # lint + auto-fix
pnpm exec biome format --write .  # format only
pnpm exec tsx src/lib/auth.ts     # run a TS file directly during development

pnpm dlx auth@latest generate --output src/data/schemas/auth-schema.ts  # regenerate better-auth's schema
pnpm drizzle-kit generate   # generate migrations (into drizzle/)
pnpm drizzle-kit migrate # run migrations

# local dev only: create an admin user from scratch, password will be asked
pnpm dlx auth@latest create-admin --email admin@example.com --name "Admin" --role admin

# platform commands (create-ministry, create-church, invite-church-admin, set-platform-admin);
# in production: node dist/scripts/cli.js <command> ...
pnpm cli set-platform-admin --email admin@example.com
```

`pnpm dev` is for local development only. Production runs the compiled output with Node
(`pnpm build`, then `pnpm start`), so `tsx` and the rest of the dev dependencies aren't needed
there.

The integration tests need an empty, migrated database whose name contains `test` or `scratch`
(details in `CLAUDE.md`):

```bash
createdb auth_server_test
DATABASE_URL=postgresql://…/auth_server_test pnpm exec tsx src/migrate.ts
TEST_DATABASE_URL=postgresql://…/auth_server_test pnpm test
```

To run the same checks before every push (branch name, lint, typecheck, tests; about 10 s), turn on the
repo's pre-push hook once per clone:

```bash
git config core.hooksPath .githooks
```

## API

Running `pnpm dev` (or `pnpm start` after a build) starts a Hono server (listening on `PORT`, default
`5000`) with all Better Auth routes mounted under `/api/auth/*`. Notable endpoints:

- `/api/auth/*` — Better Auth's own routes (sign-up, sign-in, sessions, admin endpoints, etc.)
- `/api/auth/.well-known/jwks.json` — JWKS endpoint from the `jwt` plugin
- `/api/auth/reference` — interactive OpenAPI docs from the `openAPI` plugin
- `/health` — readiness/diagnostic check: runs a debounced query through the DB pool and reports
  `db: 'up'|'down'` (503 on failure or while shutting down) plus pool stats
- `/health/live` — liveness check for container healthchecks (Docker, compose, ECS): touches no DB,
  so a DB outage doesn't get the container restarted in a loop; 200 while the process answers
- `/internal/*` — server-to-server routes for members-api only, behind
  `X-Internal-Token` (`INTERNAL_API_TOKEN`): `POST /internal/notifications` sends one email
  (idempotent per key), `GET /internal/users/with-permission` and `POST /internal/users/permissions`
  answer who can read what. Not for browsers, and the load balancer shouldn't route it from the
  internet. Details in `CLAUDE.md`.
