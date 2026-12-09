# Prayer requests: auth-server changes

Handoff for the auth-server side of **prayer requests** (*peticiones de oración*). Read the
cross-repo spec first: `../docs/specs/prayer-requests.md` (workspace folder
`members-management/docs/specs/`); its rules are referred to as *rule N*.

**What this repo does:** adds one resource to `appStatement` (rule 28). Nothing else: no table, no
route, no email, no migration.
- `permissionsFor` already ships every statement in the session (`permissions`) and the JWT
  (`perms`), so the new resource reaches staff-app and membership-management on the next request.
- Admins are treated exactly as elders: both get every action through the `appStatement` spread.

Branch: **`feature/prayer-requests`**. The stage must pass `pnpm typecheck`, `pnpm test`,
`pnpm build` and `pnpm exec biome check src docs`.

**Unblocks:** membership-management and staff-app (spec implementation order, step 1).

## Progress (handoff log)

| Stage | Status | Commit |
| --- | --- | --- |
| 1. `prayerRequest: all, view, create, update` | ✅ | 196432d |

### Decisions and deviations

- No permission tests existed for any resource (the care handoff checked `permissionsFor` by hand
  with a throwaway script). The spec says its permission tests list the new resource per role, so
  this stage adds `src/permissions/statements.test.ts`, covering `prayerRequest` for all six roles
  plus a missing role, `null` and `"toString"`. `CLAUDE.md` said only the notification templates have
  tests; it now says the permissions have one too.

- Checks: `pnpm typecheck` clean, `pnpm test` 286 pass / 0 fail, `pnpm build` clean, `pnpm exec
  biome check src docs` clean. No servers started, no live session or token checked. The stage's
  hash is ticked in a follow-up docs commit, since a commit can't contain its own hash.

## Stage 1: `prayerRequest`

In `src/permissions/statements.ts`:

- `appStatement` gains `prayerRequest: ['all', 'view', 'create', 'update']`, with a comment in the
  style of `care` (rule 28): `all` sees and changes every request whatever its visibility; `view` is
  the page and requests by rule 19; `create` is adding one; `update` is changing one, checked by
  rule 20 on top in membership-management.
- `admin` and `elder` get all four through the `appStatement` spread.
- `smallGroupLeader` and `deacon` get `prayerRequest: ['view', 'create', 'update']`.
- `user` and `pending` get nothing.
- The header comment names `prayerRequest: all` among the scope-lifting actions.

Also: `src/permissions/statements.test.ts` (see deviations) and the `CLAUDE.md` sentence about tests.

**Done when:** the four commands above pass and the test asserts each role's `prayerRequest`
actions.

## Other repos (not done here)

- staff-app: `lib/auth/permissions.ts` typed unions get `prayerRequest`.
- membership-management: `docs/ARCHITECTURE.md` route table gets `prayerRequest`.
