# Multi-tenancy: auth-server changes

Handoff for the auth-server side of **multi-tenancy** (ministries, churches as better-auth
organizations, roles per church, platform role, invitations, church-aware session/JWT and internal
routes, data migration, platform scripts). Read the cross-repo spec first:
`../docs/specs/multi-tenancy.md` (workspace folder `members-management/docs/specs/`); rules are
referred to as *rule N*. Also `roles-and-permissions.md` and `user-admin-actions.md` (rules 5-7,
which become per church here).

**What this repo does:** step 2 of the spec. Rules 1-19, 21 and 30, and the *Contracts ->
auth-server* section (binding: the session shape, JWT `{ sub, church, roles, perms }`, internal
routes with `church` / `churchId`, `400 church_required`, `400 unknown_church`, `?church=<id>` on
every email/push link, the data migration, the CLI scripts).

Branch **`feature/multi-tenancy`**. Must pass `pnpm typecheck`, `pnpm exec biome check .`,
`pnpm test` and `pnpm build`.

**Runs in parallel with:** membership-management part 1 (the contract is fixed by the spec).
**Unblocks:** staff-app (waits for this review: it builds on the organization plugin's real client
API and session shape, recorded below).

## Progress (handoff log)

| Stage | Status | Commit |
| --- | --- | --- |
| 1. Tables: `ministry`, `organization`, `member`, `invitation`, `session.active_organization_id`, `user.last_church_id` | [x] | `5d75479` |
| 2. `statements.ts`: `permissionsFor(roles, products)`, `invitation` and `member`, platform roles; the two internal users routes per church | [x] | `d03c550` |
| 3. Organization plugin, platform admin role, session / JWT builders, switching, `lastChurchId` | [x] | `3fd1528` |
| 4. Invitations replace `better-invite`; guard per church; people-listing gates; invite email | [x] | `07aca3d` |
| 5. Internal routes and email / push church context; member-link notifier with `churchId` | [x] | `cf0683a` |
| 6. Data migration script | [ ] | |
| 7. Platform CLI scripts (`pnpm cli ...`) and CLAUDE.md | [ ] | |

### Decisions and deviations

(Filled in as the stages land.)

## Stage 1: Tables

`src/data/schemas/auth-schema.ts` plus one Drizzle migration (`pnpm drizzle-kit generate`).

- `ministry` (`id`, `name`, `slug` unique, `initial`, `logo_url` nullable, timestamps).
- `organization` (the plugin's columns plus `ministry_id` not null -> `ministry.id`, and `products`
  text array default `{members}`), `member`, `invitation` with the plugin's own field names.
- `session.active_organization_id`, `user.last_church_id` (nullable).
- `invite` and `invite_use` (better-invite) stay for now: the data migration script lists the open
  invitations, and dropping them is a later migration.

## Stage 2: Statements

`src/permissions/statements.ts`: `permissionsFor(roles: string[], products: string[])`; `invites`
becomes `invitation: ['create', 'cancel']`; `member: ['update', 'delete']` added for `admin` and
`elder`; a `productOf` map (every app resource is `members`); unknown roles grant nothing; `pending`
is no longer a role. Platform roles (`user`, `platformAdmin`) are a separate map for the admin plugin.
Unit tests.

## Stage 3: Organization plugin, session, JWT, switching

`src/lib/auth.ts`, a church-context module with the pure builders. Organization plugin with
`allowUserToCreateOrganization: false`, `ac` and `roles` from `statements.ts`; admin plugin
`defaultRole: 'user'`, `adminRoles: ['platformAdmin']`; `customSession` returns the contract's
shape; `definePayload` returns `{ church, roles, perms }`; rule 10 picks the church at session
creation and heals a session whose church is gone; `user.last_church_id` follows every switch.

## Stage 4: Invitations and guard

Remove `better-invite` and `routes/custom-auth/invites.ts`. Organization invitations
(`sendInvitationEmail` with church and ministry names, `afterAcceptInvitation` -> member-link
notifier). `adminGuard` per church (rules 14, 15, 16). Ban and unban are platformAdmin-only.

## Stage 5: Internal routes, emails and push

`church` required on `with-permission` (`400 church_required`), `churchId` on `users/permissions`
and on notification requests (`400 unknown_church`), `?church=<id>` on every link, church and
ministry names in emails; the notifier sends `churchId`.

## Stage 6: Data migration script

One-off, run once in the deploy (never against a real DB from this branch).

## Stage 7: Platform CLI scripts

`create-ministry`, `create-church`, `invite-church-admin`, `set-platform-admin`, behind `pnpm cli`.

## For the other repos

(Filled in at the end.)
