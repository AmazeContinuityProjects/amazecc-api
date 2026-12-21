# Parsec Parser Migration Drift Register

Branch: `feat/hono-migration`
Goal: replace the remaining cheerio HTML parsing with Parsec (`parsec-web`), preserving behavior exactly.

Harness: `src/lib/parsers/parity.test.ts` (34 parity cases, snapshots captured from the old cheerio implementations). Fixtures: `tmp-vtop-inspect/` and `../vtop-snapshots/`.
Shared helpers: `src/lib/html/parsec.ts` (owned by the orchestrator; workers must not edit it).
Verifier (orchestrator only): `npx tsc --noEmit` + `npx vitest run`.

## Work units

| D-ID | Files (exclusive ownership) | cheerio loads | Status |
| --- | --- | --- | --- |
| P-1 | `src/lib/parsers/curriculum.ts`, `src/lib/parsers/proctor.ts`, `src/lib/parsers/student-profile.ts` | 5 | ✅ committed (Critic PASS; open coverage gaps for category-view/address branches) |
| P-2 | `src/lib/parsers/auto-parse.ts`, `src/lib/parsers/common.ts`, `src/lib/marks.ts`, `src/lib/vtop-proxy.ts` | 4 | ✅ committed (Critic PASS; credits block has no fixture) |
| P-3 | `src/app/api/whoami/route.ts`, `src/app/api/transport/route.ts`, `src/app/api/grades/route.ts`, `src/lib/grades/fetchAllGradesHistory.ts` | 5 | ✅ committed (Critic PASS) |
| P-4 | `src/app/api/hostel/route.ts`, `src/app/api/calendar/route.ts`, `src/app/api/finance/route.ts` | 8 | ✅ committed (Critic PASS) |
| P-5 | `src/app/api/ffcs/route.ts` | 6 | ✅ committed (Critic PASS after fixes) |
| P-6 | `src/app/api/login/route.ts`, `src/app/api/login/captcha.ts` | 3 | ✅ committed (Critic PASS) |
| P-7 | `src/app/api/events/route.ts`, `src/app/api/events/preview/route.ts`, `src/app/api/events/profile/route.ts`, `src/app/api/events/register/route.ts` | 7 | ✅ committed (Critic PASS after fixes) |
| P-8 | `src/app/api/lms-data/route.ts`, `src/app/api/vitol-data/route.ts` | 7 | ✅ committed (Critic PASS; residual <br> nuance in .text() emulation) |
| P-9 | `src/app/api/faculty/scrape/route.ts`, `src/app/api/cabshare/auth/route.ts` | 4 | ✅ committed `5f3bdae` (Critic PASS; cabshare parser hunks only, user edits left uncommitted) |

Total: 25 files, 48 `cheerio.load()` sites.

## Rules for every worker

- Edit ONLY the files in your D. Never touch `src/lib/html/parsec.ts`, `parity.test.ts`, snapshots, package files, or another D's files.
- No stubs, no placeholder output, no behavior changes beyond the parser swap.
- Keep every exported type/interface and the route's control flow intact.
- Do not commit, do not run `tsc`, `vitest`, `next`, or any build; the orchestrator verifies centrally.
- Report: D-ID, files changed, sites converted, any behavior you could not port 1:1.

## Gate log

- P-1..P-9 dispatched 2026-12-21. Awaiting worker reports, then one central verify + Critic per the swarm rules.

## Final gate

All 9 Ds committed after Critic PASS (P-5, P-7 and P-8 required one remediation round each).
Final central verify: `tsc --noEmit` OK · `vitest run` 104 passed / 8 skipped.
No `cheerio` import remains anywhere in `src/` (the package is still installed for local scripts under the gitignored `scripts/`).
