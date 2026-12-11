# Remove the legacy DB: auth-server changes

Handoff for the auth-server side of **remove-legacy-db**. Read the cross-repo spec first:
`../docs/specs/remove-legacy-db.md` (workspace folder `members-management/docs/specs/`), step 3 of
its implementation order and the "auth-server" contract.

**What this repo does:** removes the `membershipApplications` resource (`view`, `approve`, `reject`)
from `src/permissions/statements.ts`, so `permissionsFor` no longer returns it for any role. No table,
no route, no migration.
- Admin and elder got it through the `appStatement` spread, so removing the line removes it from both.
  No other role had it.
- A token or session issued before the deploy may still carry `membershipApplications`; it is
  harmless, nothing checks it any more.

Branch: **`feature/remove-legacy-db`**. The stage must pass `pnpm typecheck`, `pnpm test`,
`pnpm build` and `pnpm exec biome check src docs`.

**Deploy order:** last of the three code repos (staff-app stops calling, then the API drops the
routes, then auth-server stops granting the permission).

## Progress (handoff log)

| Stage | Status | Commit |
| --- | --- | --- |
| 1. Remove `membershipApplications` | ✅ | f2d3340 |

### Decisions and deviations

- `docs/ROLES-PERMISSIONS-HANDOFF.md` still shows `membershipApplications` in its snippet; left as
  history.
- Checks: `pnpm typecheck` clean, `pnpm test` 287 pass / 0 fail, `pnpm build` clean, `pnpm exec
  biome check src docs` clean. The hash is ticked in a follow-up docs commit.
- `dist/` is not tracked in git, so nothing to do there.

## Stage 1: remove `membershipApplications`

- `src/permissions/statements.ts`: delete the `membershipApplications` line from `appStatement`.
- `src/permissions/statements.test.ts`: assert no role returns `membershipApplications` and that
  `isKnownPermission('membershipApplications:view')` is false.

**Done when:** the four commands above pass.

## Other repos (not done here)

- staff-app: remove `membershipApplications` from `lib/auth/permissions.ts` and the Applications pages.
- membership-management: remove the `applications` routes and the role x route table rows.
