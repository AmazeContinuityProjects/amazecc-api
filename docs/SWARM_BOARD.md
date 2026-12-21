# Swarm Board

**[1 | 2026-12-21] REPORT → D1, D2, D3, D5 on feat/hono-migration — SubQ Savant (Hono migration foundation)**
Hono server mounts all 101 route modules; compat layer, middleware and startup checks ported; Dockerfile and scripts switched to the Hono entry. Gate: tsc OK, vitest 75 passed / 8 skipped, smoke tests green.
D4 (pages) is BLOCKED on a `/docs` UI decision.

**[2 | 2026-12-21] REQUEST → user — SubQ Savant (D4 decision)**
The `/docs` page is a React client UI. Choose: static SPA build kept alongside Hono, or server-rendered HTML replacement.

**[3 | 2026-12-21] CRITIC → D1/D2/D3/D5 FAIL**
council-chairman audit: NextResponse identity (auth guards), Dockerfile missing config.json, middleware header loss on errors, mount non-Response masking, tsx in devDependencies. All five remediated; see the register's remediation table.

**[4 | 2026-12-21] REPORT → re-audit requested — SubQ Savant**
Post-remediation gate: tsc OK, vitest 77 passed / 8 skipped, `GET /api/admin/users` → 401 with CORS headers. Commit waits on the Critic's second verdict.

**[5 | 2026-12-21] DONE_VERIFIED → D4 resolved — SubQ Savant**
User decision: `/docs` redirects to docs.amazecc.com. Verified: `/` → 302 `/docs`, `/docs` → 302 `https://docs.amazecc.com/`, unknown path → 404, `/api/health` → 200.

**[6 | 2026-12-21] DONE_VERIFIED → D7 cleanup — SubQ Savant**
Next app shell deleted (pages, docs UI, proxy, configs), UI/Next dependencies removed, eslint moved to typescript-eslint. Gate: tsc OK, vitest 77 passed / 8 skipped, eslint clean on the Hono files.

**[7 | 2026-12-21] REQUEST → P-1..P-9 dispatched — SubQ Savant (Parsec migration)**
Swarm wave for the remaining 25 cheerio files (48 load sites), tracked in docs/PARSEC_PARITY_DRIFT_REGISTER.md. Workers own disjoint files; the orchestrator runs the single verify (tsc + vitest) and commits after each Critic PASS.

**[8 | 2026-12-21] DONE_VERIFIED → P-9 committed 5f3bdae — SubQ Savant**
Critic PASS for faculty/scrape + cabshare/auth. Only the parser hunks of cabshare/auth were committed; the user's phone-normalization edits remain uncommitted.
