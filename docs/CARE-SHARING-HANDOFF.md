# Care sharing with the elders (auth-server)

Handoff for the auth-server side of **care sharing with the elders** (Part 1): a new `care-log.shared` template on `POST /internal/notifications` (email en/es and push copy) and its entry link. Cross-repo rules and contracts: `../docs/specs/care-sharing.md` (Part 1, rules 13–14, *Contracts → auth-server*). The other two handoffs: `membership-management/docs/CARE-SHARING-API-HANDOFF.md` and `staff-app/docs/design/CARE-SHARING.md`. Reuses the existing `/internal/notifications` route, `notification_sends`, and Web Push fan-out without any DB migration or route changes.

**Depends on:** nothing in other repos. `membership-management`'s consumer calls `care-log.shared`; both can be built in parallel since the spec fixes the template name, `data`, and `path`.

Branch **`feature/care-sharing`**. Each stage: `pnpm typecheck`, `pnpm exec biome check src`, `pnpm test`, `pnpm build`.

## Progress (handoff log)

| Stage | Status | Commit |
| --- | --- | --- |
| 0. Handoff | [ ] | (this commit) |
| 1. Email template `care-log-shared.tsx` (en/es) | [ ] | |
| 2. Registry entry `care-log.shared`, push copy, tests | [ ] | |
| 3. Docs | [ ] | |

### Decisions and deviations

- (none yet)

## Stage 1: Email template

**Files:** `src/emails/shared/meeting-date.ts` (`formatRowDate`), `src/emails/care-log-shared.tsx`, `src/emails/care-log-shared.es.tsx` (Spanish preview).

- Props: `actorName` (1–200), `kind` (`'call' | 'message' | 'meeting' | 'visit' | 'heard' | 'note'`), `occurredOn` (ISO date `YYYY-MM-DD`, formatted in UTC as short date `"Thu, Dec 4"` / `"jue 4 dic"`), `reason` (`'elder'`), plus `url` and `locale` from auth-server.
- Copy: spec rule 14, word for word (subject, body with lower-case `{kind}` and short `{date}`, button *Open entry* / *Abrir registro*, why line).
- Lock-screen rule (rule 13): only actor name, kind, and date — never entry text, notes, *Others*, *heard from*, people it's about, participants, or visibility.

## Stage 2: Registry entry, push copy, tests

**Files:** `src/notifications/templates.tsx`, `src/notifications/push-copy.ts`, `src/notifications/templates.test.tsx`, `src/notifications/push-copy.test.ts`.

- `care-log.shared` in `notificationTemplates`: strict `data` schema (`actorName` trimmed 1–200, `kind` enum of the 6 kinds, `occurredOn` ISO date, `reason` literal `'elder'`), `path` regex `/^\/care-log\/[1-9]\d*$/`.
- `careLogSharedPushCopy` in `push-copy.ts` and wired into `pushCopyFor`: Title + Secondary line `{Kind} · {date}` per rule 14 (title-case `{Kind}` and short `{date}`).
- Unit tests covering en/es, all 6 kinds, strict `data` validation, `path` validation (valid and invalid), and push copy.

## Stage 3: Docs

`CLAUDE.md` (*Internal API*: add `care-log.shared` to the template list). Mark this log done.
