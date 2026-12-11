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
| 6. Data migration script | [x] | `5480f93` |
| 7. Platform CLI scripts (`pnpm cli ...`) and CLAUDE.md | [x] | `0c72a91` |

### Decisions and deviations

- **Stage order.** The two internal users routes moved from stage 5 to stage 2 (they are the main consumers
  of `permissionsFor`, which changed signature there); stage 5 is the notification route only.
- **Drizzle relations.** The organization plugin reads members with their user and an organization with its
  members through joins, and the Drizzle adapter only joins when `db` knows the relations; without them
  `findMemberByOrgId` finds nobody. `authRelations` is now `defineRelations(...)` over every table and
  `database.ts` passes it to `drizzle()`.
- **Church roles vs platform role.** `statements.ts` exports `churchRoles` (admin, elder, smallGroupLeader,
  deacon, user; `pending` is gone) for `member.role`, and `platformRoles` (`user`, `platformAdmin`) for
  `user.role` and the admin plugin. The name `user` exists in both and means different things.
- **Church roles lost the `user:*` / `session:*` statements** (admin had `adminAc`, elder `user: create, list, get,
  ban, set-role`): banning and the platform role are `platformAdmin`-only (rule 15), and the Users page is
  the church's members. So `perms` no longer contains `user` or `session`. staff-app must not gate anything
  on `user:*` any more.
- **`productOf`** tags every resource the church roles grant (`members`, `smallGroups`, `smallGroupReports`,
  `guests`, `ownProfile`, `careLog`, `care`, `prayerRequest`, `invitation`, `member`, `adminAccounts`) with
  product `members`; a resource not in the map is never granted. `permissionsFor` keeps declared action
  order, each action once.
- **Session** is as in the spec. `session.activeOrganizationId` is the *resolved* church (healed when the
  stored one is gone, rule 11) and is saved back to the session row. `roles` shows known church roles only.
  `GET /get-session` costs one extra query (memberships). JWT: `{ sub, church, roles, perms }`; with no
  church: `{ sub, roles: [], perms: {} }`, no `church` claim.
- **Rule 10 / `last_church_id`** is kept by `databaseHooks.session.create/update.after` instead of an
  after-hook on set-active, so it also follows accepting an invitation. The self-heal writes the session
  row directly, so it doesn't move `last_church_id` (harmless: the next pick lands on the same church).
  Impersonated sessions never move it. New sessions pick their church in `session.create.before`
  (`churchForNewSession`).
- **set-active guard.** Before better-auth acts: `organizationId: null`, no id, or a church you don't belong to
  are refused (`400 CHURCH_REQUIRED`, `403 YOU_ARE_NOT_A_MEMBER_OF_THIS_CHURCH`), because the plugin otherwise
  clears the session's church first and answers 403 afterwards.
- **People guard** (`hooks.before`, rules 13-16), codes: `INVALID_ROLE` (400: roles must be `churchRoles`,
  which also keeps better-auth's default `owner`/`member` out), `YOU_CANNOT_CHANGE_YOUR_OWN_ROLE` (400),
  `YOU_CANNOT_REMOVE_YOURSELF` (400, also for `/organization/leave`: nobody removes their own roles, a
  deviation-by-extension, no leave in the UI), `YOU_CANNOT_ASSIGN_ADMIN_ROLE`, `YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS`
  (403; also cancelling an admin invitation). Platform: self `set-role` is still refused.
- **Listing is gated** (not in the spec): better-auth lets any church member call `list-members`,
  `list-invitations` and `get-full-organization`, exposing names and emails. They now need `member: update`
  (members, full organization) or `invitation: create` (invitations), else
  `403 YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH`. `get-organization`, `list`, `set-active`,
  `get-active-member` stay open to members.
- **Plugin options:** `allowUserToCreateOrganization: false`, `membershipLimit: 2000` and `invitationLimit: 500`
  (defaults were 100), `invitationExpiresIn` 7 days (as better-invite), `cancelPendingInvitationsOnReInvite`,
  `requireEmailVerificationOnInvitation: true`. `organization.products` default `{members}` is also the
  Drizzle default. The plugin does not look at a church's `products` for `invitation`/`member` checks (only
  our `permissionsFor` does).
- **Invitations.** Accept link: `${STAFF_APP_URL}/accept-invite?invitation=<id>&email=<email>` (no `church`
  parameter: the invitee is not in it yet, and accepting makes it their current church). The invitation's
  `role` is a comma-separated list. `getInvitation` fails unless the inviter is still a member of the church
  (which is never true for `invite-church-admin`, whose inviter is a platform admin), so staff-app should call
  `acceptInvitation({ invitationId })` directly and not rely on it. `better-invite`, its route
  (`/api/custom-auth/invites`) and package are removed; its `invite` / `invite_use` tables stay until a later
  migration (the data migration prints the open ones).
- **Emails/push.** `churchId` is in the envelope of `POST /internal/notifications` (validated after the
  envelope: 400 `church_required`, 400 `unknown_church`; it is optional in the zod shape only so those codes
  can be answered). The path is validated as given, then `?church=<id>` (or `&church=`) is appended, for email
  and push; the idempotency hash covers the final path. The email footer names church and ministry through a
  React context set in `notifications/send.ts` (templates unchanged). Verify and reset-password emails have no
  church.
- **Data migration** (`migrate-to-multi-tenancy.ts`): sessions and `last_church_id` are pointed at
  `petra-managua` only for users who became members (the spec says every session; a non-member's would be
  healed to "no church" anyway). A user whose role is not a church role (never expected) is skipped and
  reported. Idempotent: it stops once `petra-managua` has members. `--dry-run` rolls back. A mistyped
  `--platform-admin` aborts everything.
- **`set-role.ts` is removed** (it wrote church roles to `user.role`); `set-platform-admin` replaces it.
- **`create-church`** generates the church id (a UUID) and defaults `--reminder-day 6`, `--reminder-time 08:00`
  (Petra Managua's current values) and guest groups off. It inserts the organization inside a transaction,
  calls `PUT /internal/churches/{id}`, and commits only if that answers 2xx.
- **Checks run** (against throwaway DB `mt-verify-auth`, a `CREATE DATABASE ... TEMPLATE` copy of the local dev
  DB, dropped at the end; in-process `auth.api`, no server started; the dev DB itself was not touched): sign-in
  church choice, switch, `last_church_id`, new sign-in after a switch, bad switches, removal healing, no
  church, platform admin, plugin joins; the people guard cases above through `auth.api`; the migration script
  (dry run, bad email, real run, second run) and the CLI commands (create-church only against a closed port).
  Invitation emails and `invite-church-admin` were not run live (they would send real mail). Drizzle migration
  `20261211022924_multi_tenancy_tables` was applied to the scratch copy only, not to the dev DB.
- **Pre-existing:** `pnpm exec biome check .` already fails on `.agents/` and `.claude/` files (not touched
  here); `src/`, `drizzle/` and `docs/` are clean.

### Review fixes

From the workspace review (spec-reviewer), made on this branch:
- `invite-church-admin` cancels the old invitation and inserts the new one in one transaction; a bad
  `--email` is a usage error (exit 2).
- `last_church_id` is not moved by impersonated sessions.
- `--platform-admin` on the data migration promotes verified addresses only, as `set-platform-admin` does.
- Stale `better-invite` comments in `config.ts` and `.env.example` rewritten.
- Push link with a `notificationId`: left to staff-app's service worker (see *For the other repos*), no
  change to the push payload.
- From the bot review on PR #48: `invite-church-admin` reads the church and ministry names on `withDb`'s
  client (the app pool kept the task alive) and exits 1 when Resend refuses the email (`send()` in
  `emails.tsx` now resolves to whether it was accepted; still never rejects); `set-active` with
  `organizationId: ""` is `400 CHURCH_REQUIRED`; `--reminder-day ""` is a usage error; the
  `definePayload` and `customSession` comments describe the church claims.
- From membership-management's review: `create-church --reminder-day` is an ISO weekday 1-7 (1 Monday,
  7 Sunday), as membership-management has always stored it; it was 0-6, which made Sunday impossible and
  `0` a 422 there. The default stays 6 (Saturday).
- Not changed: a `church` over 200 characters answers `church_required`, not `unknown_church` (harmless).
  An email retried with the same idempotency key across the deploy gets 409 `idempotency_conflict`, because
  the stored hash now covers `?church=` (48-hour window, rare).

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

**staff-app**
- Client: add `organizationClient()` from `better-auth/client/plugins` to `createAuthClient` (same-origin
  `/api/auth/*` proxy). Use `organization.setActive({ organizationId })` (switch),
  `organization.inviteMember({ email, role: string | string[], organizationId })`,
  `organization.listMembers`, `organization.listInvitations`, `organization.updateMemberRole({ memberId,
  role: string[] })`, `organization.removeMember({ memberIdOrEmail })`, `organization.cancelInvitation`,
  `organization.acceptInvitation({ invitationId })`. Ban/unban stay `authClient.admin.banUser/unbanUser`,
  for `platformRole === 'platformAdmin'` only. Do not use `organization.create` / `update` / `delete` / `leave`.
- Session (`GET /api/auth/get-session`): `{ user, session, platformRole, church, churches, roles, permissions }`
  as in the spec; `session.activeOrganizationId === church?.id`; `churches` is sorted by ministry name then
  church name and carries `{ id, name, slug, ministry: { id, name, slug, initial, logoUrl } }`; `church` also has
  `products`. `user.lastChurchId` is on `user` (read only). No `user.role` church role any more: `user.role` is
  `user` | `platformAdmin`. No-church state: `church === null`, `churches === []`, `roles === []`,
  `permissions === {}`.
- Permissions: `invites` is gone; `invitation: create, cancel` and `member: update, delete` (admin, elder);
  `adminAccounts: manage` (admin). `user` / `session` are no longer in `permissions`.
- Error codes (`code` in the body): `INVALID_ROLE`, `YOU_CANNOT_CHANGE_YOUR_OWN_ROLE`,
  `YOU_CANNOT_REMOVE_YOURSELF`, `YOU_CANNOT_ASSIGN_ADMIN_ROLE`, `YOU_CANNOT_MANAGE_ADMIN_ACCOUNTS`,
  `YOU_ARE_NOT_ALLOWED_TO_SEE_THE_PEOPLE_OF_THIS_CHURCH`, `CHURCH_REQUIRED`,
  `YOU_ARE_NOT_A_MEMBER_OF_THIS_CHURCH`, plus better-auth's own (`USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION`,
  `USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION`, `YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION`,
  `INVITATION_NOT_FOUND`, ...).
- Accept invite page: URL `/accept-invite?invitation=<id>&email=<email>`; sign up (email pre-filled) and
  verify, or sign in, then `acceptInvitation`; it becomes the current church. Avoid `getInvitation`.
- Old `/api/custom-auth/invites` and `authClient.invite.*` are gone; the open invitations are
  `organization.listInvitations` (admin/elder only).
- `?church=<id>` on every email/push link; the `ekk_church` cookie and `siteConfig` churches go away.
- Push: `path` carries `?church=<id>`, but with a `notificationId` the service worker opens
  `/notifications/open/{id}`, which has none. The service worker must copy the `church` parameter from `path`
  onto that URL (rule 12; in-app entries are per church, so without it another church's entry is a 404).
- Tokens: the JWT has `church` / `roles` / `perms` and no `role`; the switch changes it on the next
  `/api/auth/token` call.

**membership-management** (must match)
- `PUT /internal/churches/{id}` body `{ timezone, reportReminderDay, reportReminderTime, guestGroupsEnabled }`
  (`reportReminderTime` is sent as `"HH:MM"`, day an ISO weekday `1-7`, 6 = Saturday), 2xx on success; the `create-church` script treats any
  non-2xx as failure. Church ids are Petra Managua's `petra-managua` or a generated UUID.
- `POST /internal/member-links/accepted-invite` gets `{ userId, email, churchId }`.
- Calls to auth-server: `GET /internal/users/with-permission?church=<id>&permission=...` (400
  `church_required` / `unknown_church`) and `POST /internal/users/permissions` `{ churchId, userIds }`;
  `POST /internal/notifications` must send `churchId` (400 `church_required` / `unknown_church`). Paths are sent
  without `church=`: auth-server adds it.
- JWT claims `{ sub, church?, roles, perms }`, no `role`.

**Deploy order** (auth-server): `node dist/migrate.js`, then
`node dist/scripts/migrate-to-multi-tenancy.js --platform-admin <email>` (try `--dry-run` first), then the
app. Until staff-app is deployed, invitations are unavailable.
