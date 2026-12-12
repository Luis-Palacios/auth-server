# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project state

This is an early-stage but now-running service. `src/lib/auth.ts` configures `betterAuth(...)`
with a Drizzle/PostgreSQL adapter (`src/data/database.ts`, `src/data/schemas/auth-schema.ts`),
rate limiting, and the `admin`, `jwt`, and `openAPI` plugins. `src/index.ts` mounts the auth
handler on a Hono app (`/api/auth/*`) plus a health-check route (`src/routes/health.ts`), and
serves it via `@hono/node-server`. All environment configuration is centralized and validated in
`src/lib/config.ts` — never read `process.env` directly elsewhere. Treat this as the foundation
of a standalone auth microservice within the larger `ekklesiaio` project (sibling
directory: `../members-api`), not as a finished product. `ROADMAP.md` tracks the in-progress production-readiness hardening
work (connection pooling, HTTP timeouts, rate limiting, graceful shutdown, etc.) one phase at a
time; pick up at whichever phase is still marked `[ ]`.

## Commands

Package manager is pnpm (pinned via `packageManager`/`devEngines` to `pnpm@12.3.4`). Use pnpm,
not npm/yarn.

```bash
pnpm install                      # install dependencies
pnpm dev                          # run the API with tsx watch (Node), restarting on changes
pnpm build                        # tsc -p tsconfig.build.json: src/ -> dist/
pnpm start                        # node --enable-source-maps dist/index.js (production entry point)
pnpm typecheck                    # tsc --noEmit (base tsconfig.json, also covers drizzle.config.ts)
pnpm exec biome check .           # lint (Biome, not ESLint/Prettier)
pnpm exec biome check --write .   # lint + auto-fix
pnpm exec biome format --write .  # format only
pnpm exec tsx src/lib/auth.ts     # run a TS file directly during development

pnpm drizzle-kit generate   # generate migrations
pnpm drizzle-kit migrate    # run migrations (local dev)
node dist/migrate.js        # run migrations in the production image (one-off task; see below)

docker build -t auth-server:dev .                                  # build the production image
docker run --rm -e DATABASE_URL=... auth-server:dev node dist/migrate.js  # migrate from the image

pnpm dlx auth@latest generate # generate auth-migrations

# create an admin user from scratch, password is prompted (local dev only: unpinned download, interactive)
pnpm dlx auth@latest create-admin --email admin@example.com --name "Admin" --role admin

# platform commands (multi-tenancy); see "One-off scripts" below
pnpm cli <create-ministry|create-church|invite-church-admin|set-platform-admin> ...  # local dev
node dist/scripts/cli.js <command> ...                                                # production image
```

Node 24 (`.nvmrc`) is the only runtime, in dev and in prod. Don't use Bun. `pnpm test` runs
`src/**/*.test.ts(x)` with Node's built-in runner through tsx (`node:test`, `node:assert/strict`, no
test framework dependency); test files and `src/test-support/` are excluded from the build.

- **Unit tests** cover the pure logic and need nothing: permissions, session/JWT builders, church
  people rules, church links, notification templates, push input/message/outcome/send/copy, VAPID keys
  and the request hash.
- **Integration tests** run against a real Postgres only when `TEST_DATABASE_URL` is set, and are
  skipped otherwise: `src/routes/internal/internal-api.test.ts` (the `/internal/*` contract,
  notification idempotency with Resend stubbed, the user routes) and `src/lib/church-people-guard.test.ts`
  (the people guard and church switch through `auth.api`). The database must be migrated and its name
  must contain `test` or `scratch`; tests add rows with random ids and delete them, so files run in
  parallel against one database. Locally:
  `createdb auth_server_test && DATABASE_URL=<its url> pnpm exec tsx src/migrate.ts && TEST_DATABASE_URL=<its url> pnpm test`.
- A test that loads `config.ts` (directly or through `db`, `auth`, a route) imports
  `src/test-support/env.js` statically and everything config-dependent with `await import()` after it:
  Biome sorts imports, so import order can't be relied on. `src/test-support/fixtures.ts` creates users
  through better-auth, churches and memberships with SQL, and replaces `resend.emails.send` with a stub.
- **CI** (`.github/workflows/ci.yml`, every PR and push to `main`): `biome ci .`, typecheck, build,
  `node dist/migrate.js` on a Postgres service, then `pnpm test` with `TEST_DATABASE_URL` set. `main`
  is protected: a push to it is refused unless that commit's `check` job passed, so open the PR and let
  CI finish before `/sync-main merge`.
- **Pre-push hook** (`.githooks/pre-push`, opt-in per clone: `git config core.hooksPath .githooks`):
  branch-name rule, `biome ci .`, typecheck and `pnpm test` (integration tests only if
  `TEST_DATABASE_URL` is set), about 10 s. Plain POSIX sh, no dependency; never install it from a
  `prepare` script (the Docker image's `pnpm install --prod` has no `.git`).

## Architecture notes

- **Config**: every environment variable is read once and validated with `zod` in
  `src/lib/config.ts`, which throws a combined error report on startup if anything's
  missing/invalid, and exports a single typed `config` object (see `.env.example` for the full
  list and defaults).
- **Auth**: built on [`better-auth`](https://www.better-auth.com/), configured in
  `src/lib/auth.ts` via `betterAuth(...)` with a Drizzle/PostgreSQL adapter, rate limiting
  (`rateLimit.window`/`.max`, tunable via `RATE_LIMIT_WINDOW_SECONDS`/`RATE_LIMIT_MAX` — enabled
  only when `NODE_ENV=production`, which is better-auth's own default and not overridden here;
  `customRules` raises the max to 300 for `/get-session` and `/token`, and the count only resets
  after a full window with no allowed request, so it isn't a per-window rate),
  and the `admin`, `jwt` (JWKS served at `/.well-known/jwks.json`), and `openAPI` plugins.
  When `TRUSTED_PROXIES` is set, a JWKS request with no `X-Forwarded-For` (members-api's
  key fetch, from inside the VPC) is answered in-process by a route in `src/index.ts` and skips the rate limiter, so it doesn't use
  up better-auth's once-per-process "could not determine a client IP" warning; requests with the
  header still go through `auth.handler` and its per-IP limit.
  `BETTER_AUTH_SECRET` (32+ chars, high entropy — `openssl rand -base64 32`), `BETTER_AUTH_URL`,
  and `DATABASE_URL` are read via `config`; `.env` is gitignored and never committed. Only the
  `dev` script loads `.env` (Node's `--env-file-if-exists`, real env vars win); app code must
  never load it (no `dotenv`), so production config comes from real env vars only.
- **Roles and permissions** (`../docs/specs/roles-and-permissions.md`, `multi-tenancy.md`):
  `src/permissions/statements.ts` is the only role → permission map in the system. The church is the
  tenant: a better-auth organization is a church, a person has one or more `churchRoles` per church
  (`member.role`, comma-separated), and `permissionsFor(roles, products)` turns them into
  `{ resource: action[] }` (union; unknown roles and resources of a product the church lacks → nothing).
  `user.role` is the *platform* role (`platformAdmin` | `user`, `platformRoles`), which grants no church
  data and alone may ban/unban. That one helper feeds the session and the JWT through
  `src/lib/church-session.ts` (pure builders) and `church-context.ts` (loads memberships, picks the
  church by rule 10, heals a session whose church is gone). Session: `customSession` adds
  `platformRole`, `church`, `churches`, `roles`, `permissions` and sets `session.activeOrganizationId`;
  JWT: `{ sub, church, roles, perms }` (no `role`). `user.last_church_id` follows every church change
  (`databaseHooks.session`). Switching is `POST /organization/set-active`, guarded by
  `church-switch-guard.ts`. members-api and web check permissions, never role names.
  The people guard (`admin-guard.ts` → `church-people-guard.ts`, decisions in `church-people-rules.ts`) is
  the single `hooks.before`: per-church admin protection, no self changes, only real church roles,
  people listings need `member: update` / `invitation: create`. Invitations are the organization
  plugin's (`better-invite` is gone); accept link `/accept-invite?invitation=<id>&email=<email>`;
  `getInvitation` needs the inviter to still be a member, so clients should not rely on it. The Drizzle
  `db` is built with the relations (`authRelations`): the plugin's joins fail without them.
- **API/HTTP**: `src/index.ts` mounts `auth.handler` on a [Hono](https://hono.dev/) app at
  `/api/auth/*` (all methods) and a `GET /health` route (`src/routes/health.ts` — debounced DB
  check plus connection-pool stats; `GET /health/live` is the no-DB liveness check for container
  healthchecks), served with `@hono/node-server` on `PORT`
  (default 5000, independent of `BETTER_AUTH_URL`, which is the public URL). Origins are two separate settings: `TRUSTED_ORIGINS` feeds better-auth's
  `trustedOrigins` (CSRF and redirect checks; `BETTER_AUTH_URL`'s origin is always trusted, so it's
  empty in prod), and `CORS_ORIGINS` mounts `hono/cors` only when non-empty (no browser calls this
  service cross-origin: web proxies `/api/auth/*` same-origin). The underlying `http.Server` has
  `requestTimeout`/`headersTimeout`/`keepAliveTimeout` configured so a slow/stalled client can't
  hold a connection open indefinitely (see `REQUEST_TIMEOUT_MS` etc. in `.env.example`). Client IP
  for rate limiting is controlled by `TRUSTED_PROXIES` (comma-separated IPs/CIDRs of the load
  balancer/CDN; must be present in the environment but may be empty, validated at startup and
  passed to better-auth as `advanced.ipAddress.trustedProxies`). When empty, `src/index.ts` overwrites `X-Forwarded-For`
  with the real TCP peer address before better-auth's rate limiter sees it (otherwise a direct
  client could spoof that header to bypass rate limiting). When set, the request passes through and
  better-auth reads the header right to left, skipping trusted proxies, to find the real client —
  behind a proxy, leaving it empty puts every user in one shared bucket (a startup warning fires
  when it's empty under `NODE_ENV=production`).
- **Shutdown**: `src/lib/shutdown.ts` handles `SIGTERM`/`SIGINT`: `server.close()`, then
  `pool.end()`, bounded by `SHUTDOWN_TIMEOUT_MS`. While shutting down, a middleware in
  `src/index.ts` adds `Connection: close` to every response (otherwise busy keep-alive sockets hold
  `server.close()` open for `KEEP_ALIVE_TIMEOUT_MS`) and `/health` returns 503. Anything else that
  holds a resource (new pools, clients, timers) must be closed there too.
- **Database**: Drizzle ORM against PostgreSQL, schemas in `src/data/schemas/` (`auth-schema.ts`
  is better-auth's tables; `pnpm dlx auth@latest generate --output src/data/schemas/auth-schema.ts`
  regenerates it, and an `additionalFields` column can also be added there by hand), migrations in
  `drizzle/`.
  `src/data/database.ts` constructs the `pg.Pool` explicitly (rather than via drizzle's
  `connection` shorthand) so it can also export `pool` directly for health-check stats; pool
  size/timeouts are configurable via `DB_POOL_MAX`/`DB_IDLE_TIMEOUT_MS`/`DB_CONNECTION_TIMEOUT_MS`.
  Create users through better-auth (sign-up, invites, `auth.api`, or the `auth` CLI's
  `create-admin` in local dev), never with raw inserts into its tables: the password hash lives in
  `account`, not `user`. Changing an existing user's role is the one exception (see "One-off
  scripts").
- **Migrations in production**: `src/migrate.ts` → `dist/migrate.js`, shipped in the same image and
  run as a one-off task before each deploy, never on app startup. It calls drizzle-orm's
  `migrate()`, which is the same code `drizzle-kit migrate` uses (verified: same
  `drizzle.__drizzle_migrations` table and hashes), so upgrade `drizzle-orm` and `drizzle-kit`
  together. Constraints to keep:
  - It must **not** import `lib/config.ts` or `data/database.ts`: the migrate task gets only
    `DATABASE_URL`, none of the app's secrets.
  - Lock, `lock_timeout` and the migrations all run on **one `pg.Client`**. A pool would break the
    advisory lock, which belongs to a session.
  - `pg_advisory_lock` must be taken **before** `SET lock_timeout`, because `lock_timeout` also
    applies to advisory locks and would make a second run fail instead of wait.
  - All pending migrations run in one transaction, so `CREATE INDEX CONCURRENTLY` needs separate
    handling.
- **One-off scripts** (run as one-off tasks from the app's own task definition; DML only, so the
  app's DB user is enough). Constraints to keep: like `migrate.ts`, they must **not** import
  `lib/config.ts`, `lib/auth.ts` or `data/database.ts` (only `DATABASE_URL`, so they work when the app's
  config is broken), except `invite-church-admin`, which sends an email and loads the app config. They
  write with SQL, so better-auth's `databaseHooks` don't run (none is set on these tables). Exit codes:
  `0` done, `1` failure at run time, `2` usage error.
  - `src/scripts/cli.ts` (`pnpm cli <command>`, `node dist/scripts/cli.js <command>`): platform-only
    commands in `src/scripts/cli/`: `create-ministry`, `create-church` (creates the organization, then
    `PUT /internal/churches/{id}` on members-api with the settings; the row is committed only
    if that call succeeds; needs `MEMBERSHIP_API_URL` and `INTERNAL_API_TOKEN` in the environment),
    `invite-church-admin` (an `admin` invitation, inviter = the first platform admin) and
    `set-platform-admin [--remove]`. The first platform admin signs up in web, then
    `set-platform-admin` (or `--platform-admin` on the data migration) promotes them; it is also the
    break-glass fix. Sessions are not revoked (ban a compromised account instead).
  - `src/scripts/migrate-to-multi-tenancy.ts` (`node dist/scripts/migrate-to-multi-tenancy.js
    [--platform-admin <email> ...] [--dry-run]`): the one-time data migration. Stops when
    `petra-managua` already has members, because `user.role` would then read as a church role.
- **Member linking notifier**: `src/lib/member-link-notifier.ts`. `afterAcceptInvitation` (under
  `organizationHooks` in `auth.ts`) calls `notifyInviteAccepted`, which POSTs `{ userId, email,
  churchId }` to members-api's `/internal/member-links/accepted-invite` with
  `X-Internal-Token`, so it can link the user to the member with that email in that church.
  Best-effort: one attempt, a timeout
  (`MEMBERSHIP_API_TIMEOUT_MS`), never throws, logs only the `userId` and the status or error code,
  and is aborted from `shutdown.ts`. `MEMBERSHIP_API_URL` and `INTERNAL_API_TOKEN` go through
  `config.ts` like everything else: both required in production, both unset disables it in dev.
  Never await it in the accept path.
- **Internal API (`/internal/*`)**: server-to-server routes called only by members-api,
  mounted in `src/index.ts` from `src/routes/internal/` and never proxied by web. Every route
  sits behind `requireInternalToken` (`X-Internal-Token`, the same `INTERNAL_API_TOKEN` as the
  notifier, compared as SHA-256 digests with `timingSafeEqual`): token unset → 503
  `internal_api_disabled`, wrong or missing → 401 `invalid_token`. Every error body is
  `{ code, message }` (`internalError()`); the router's `onError` turns anything that throws into
  500 `internal_error` and logs it, never putting the error in the body. A bare 404 means the route
  doesn't exist. Don't log ids from request bodies, addresses or tokens. Routes:
  - `POST /internal/notifications`: renders and sends one email (`src/notifications/send.ts`).
    `{ idempotencyKey, recipientUserId, template, data, path }`, validated in three steps
    (envelope → template key in `notificationTemplates` → that template's `data` schema and `path`
    pattern). `churchId` is required (400 `church_required`, 400 `unknown_church`): it adds
    `?church=<id>` to the link (email and push) and names the church and ministry in the email footer.
    200 sent (also for a repeat), 404 `recipient_unavailable` (missing, unverified or
    banned), 409 `idempotency_conflict` (same key, different request), 422
    `invalid_request`/`unknown_template`/`invalid_data`, 503 `send_failed` (the caller retries with
    the same key). A new email type is a new entry in `src/notifications/templates.tsx` plus its
    React template in `src/emails/`, never a new route. Templates: `report-conversation.new` and
    `.reply` (links `/groups/reports/{id}?person=|guest=|section=`), `report.submitted` (link
    `/groups/reports/{id}`, no query; `held: true` needs `attendedCount` and `peopleCount`,
    `held: false` forbids them) and `report.reminder` (links `/groups/reports`,
    `/groups/reports/new?groupId={id}` or `/groups/reports/{id}/edit`; `weekStart` must be the church
    Sunday, since it picks the week's verse; the caller sends `groups` sorted and picks the path
    that matches the variant), `care-log.shared` (links `/care-log/{id}`, no query), and
    `care-log-conversation.new` and `.reply` (same link; `data`: `actorName`, `kind`, `occurredOn`, `reason` `onEntry|commented|elder`,
    `startedBy`, which is validated but not used by the copy).
  - `GET /internal/users/with-permission?church=<id>&permission=resource:action&…`: ids of the
    church's people holding all the given permissions there (1–20, each must exist in `statement`,
    else 422 `invalid_permission`); `church` is required (400 `church_required`, 400 `unknown_church`).
  - `POST /internal/users/permissions` `{ churchId, userIds }` (1–500): each user's
    `permissionsFor(roles, products)` in that church, the JWT's `perms` shape (`{}` for someone not a
    member there). Unknown and banned users are absent.
  Both user routes leave banned users out (`notBanned()`: ban not set, or expired), the same rule
  better-auth applies at sign-in.
- **Notification sends**: `notification_sends` (`src/data/schemas/notification-sends.ts`) makes
  each `idempotencyKey` render once: the first request stores the exact Resend payload and a
  canonical-JSON SHA-256 of the request, and a retry resends that stored payload with the same
  Resend idempotency key, so a template change or a recipient's new address never changes an email
  already in flight. Rows are kept 48 hours (longer than Resend's 24-hour idempotency window):
  `src/notifications/purge.ts` deletes older ones a minute after start and then hourly (`unref`'d
  timers, stopped in `shutdown.ts`).
- **Web Push plumbing** (`docs/PUSH-NOTIFICATIONS-HANDOFF.md`): `push_subscriptions` and `push_sends`
  (`src/data/schemas/push.ts`, `push_sends` cascades from the subscription, purged at 48 h with
  `notification_sends`). Session-cookie routes under `/api/push` (`src/routes/push/`): `GET /config`,
  `PUT`/`DELETE /subscriptions`, errors `{ code, message }`. Endpoint rules in
  `src/notifications/push-input.ts`. A ban deletes the user's subscriptions
  (`databaseHooks.user.update.after`). `src/notifications/push-copy.ts` renders `{ title, body }`.
  Off unless `PUSH_NOTIFICATIONS_ENABLED`, which then requires the three `VAPID_*` values (checked as a
  P-256 pair at startup, `src/lib/vapid-key.ts`). The send: `POST /internal/notifications` with
  `channel: "push"` → `push-fanout.ts` (every device in parallel, 4 s deadline, `push_sends` so a retry
  skips devices already sent) → `push-send.ts` (`web-push`, `TTL` 24 h, `Topic`) with the decision table
  in `push-outcome.ts`. VAPID details are passed per send, never `setVapidDetails()`.
- **Recipient language**: `user.locale` (`en`/`es`, a better-auth `additionalFields` entry) picks
  the email's language. `fillLocaleIfEmpty` in `auth.ts`, on `databaseHooks.session.create.after`
  and `session.update.after`, fills it from the request's `Accept-Language` only while it's empty
  (skipped for impersonation). It's an `input: true` field, so `update-user` can set it too
  (web's language picker will, in its part of the spec). Empty → the default locale.
- **Docker image**: multi-stage `Dockerfile` (Alpine, Node and Alpine pinned exactly, non-root
  `node` user, exec-form `CMD` so node is PID 1 and gets SIGTERM). `.pnpmfile.cjs` drops
  better-auth's optional `drizzle-kit` peer, so `--prod` installs don't ship drizzle-kit/esbuild.
  The lockfile records its checksum, so the Dockerfile has to bind-mount it in both install steps.
  The final stage ships the Amazon RDS CA bundle at `/etc/ssl/rds/global-bundle.pem` (checksum
  pinned; the prod `DATABASE_URL` uses `sslmode=verify-full&sslrootcert=` that path). Keep the path
  in step with members-api's image.
- **Module system**: ESM throughout (`"type": "module"` in `package.json`), TypeScript compiled
  with `module: nodenext` / `target: esnext`. `verbatimModuleSyntax` and `isolatedModules` are on,
  so use explicit `import type` for type-only imports. Relative imports use `.js` specifiers
  (`'./config.js'` for `config.ts`) because `tsc` emits them unchanged and Node resolves them
  against `dist/`.
- **Build**: `tsconfig.json` is the base config (editor + `typecheck`, includes
  `drizzle.config.ts`). `tsconfig.build.json` extends it with `rootDir: src` / `outDir: dist`, no
  declaration files, so the output is `dist/index.js`. Source maps are
  emitted and enabled at runtime with `--enable-source-maps`, so stack traces point at `.ts`
  lines. `tsc` never deletes stale files from `dist/`, so delete it after renaming or removing a
  source file.
- **TypeScript strictness**: `strict`, `noUncheckedIndexedAccess`, and
  `exactOptionalPropertyTypes` are all enabled — code must satisfy these, not just base `strict`.
- **Formatting/linting**: Biome only (`biome.json`: single quotes, 120-char line width). No
  ESLint/Prettier config exists — don't add one. `.claude/settings*.json` are formatted with 2 spaces,
  as Claude Code writes them. `.agents/skills/` is linted but not formatted: those skills are identical
  copies of the workspace repo's (also in members-api and web, whose Prettier/ESLint would format them
  differently), so keep their hand formatting and make any fix in every copy, starting with the workspace.
