# Hono Migration Drift Register

Branch: `feat/hono-migration`
Target: replace Next.js with Hono on Node (`@hono/node-server`), keeping route-handler bodies intact behind a small compat layer.

| D-ID | Expectation | Files | Status |
| --- | --- | --- | --- |
| D1 | Hono scaffold + Next compat layer (`NextResponse`, `NextRequest`, `after`) | `src/hono/next-compat.ts`, `src/hono/mount.ts` | ✅ DONE (gate pending) |
| D2 | All route modules mounted: 101/101 `src/app/api/**/route.ts` | `src/hono/routes.generated.ts`, `src/hono/generate-routes.mjs` | ✅ DONE (gate pending) |
| D3 | Middleware (CORS + security headers, port of `src/proxy.ts`) and startup checks (port of `src/instrumentation.ts`) | `src/hono/middleware.ts`, `src/hono/startup.ts`, `src/server.ts` | ✅ DONE (gate pending) |
| D4 | Pages: `/` → `/docs`, `/docs` → `https://docs.amazecc.com`, 404 fallback | `src/server.ts` | ✅ DONE (gate pending) |
| D5 | Tooling: scripts + Dockerfile on the Hono entry | `package.json`, `Dockerfile` | ✅ DONE (gate pending) |
| D6 | Verification gate | - | tsc OK · vitest 77 passed / 8 skipped · smoke: `/healthz`, `/api/health`, `/api/status`, `OPTIONS` preflight, `POST /api/attendance {}` → 400 |
| D7 | Retire the Next app shell and dependencies | deleted `src/app` pages/`docs` UI, `src/proxy.ts`, `next.config.ts`, `next-env.d.ts`, `postcss.config.mjs`, `src/lib/utils.ts`; `tsconfig.json`, `eslint.config.mjs`, `package.json`, `pnpm-lock.yaml` | ✅ DONE (gate pending) |

## Notes

- Route files changed only their `next/server` import to `@/hono/next-compat` (106 files: 101 routes, `proxy.ts`, 4 lib helpers).
- `req.nextUrl` is attached by the mount wrapper, covering the 4 qbank uses.
- `after()` is now a macrotask queue (`setImmediate`) instead of Next's request-scoped hook.
- Next dependencies and `src/app` pages stay until D4 is decided; the Hono server runs independently.

## Critic round 1 (FAIL) and remediation

| Finding | Fix |
| --- | --- |
| `NextResponse.json()` returned a bare `Response`, breaking 64 `instanceof NextResponse` auth guards | `json()` now returns a real `NextResponse` (`new NextResponse(r.body, r)`); unit test added in `src/hono/next-compat.test.ts` |
| Dockerfile runner missing `config.json` (read at startup by `socialVocabulary.ts`) | `COPY ... /app/config.json ./config.json` added |
| `NextResponse.next()` lacked `x-middleware-next` | header set in the compat, matching Next's middleware protocol |
| CORS/security headers lost on error responses | headers applied before `next()` and again in `finally`; verified for both a thrown error (500) and a normal 401 |
| Non-`Response` handler return became a 200 | now a 500 with a diagnostic message |
| `tsx` (runtime dep of `start`) sat in devDependencies; `build` still ran Next | moved to dependencies; `build` = `tsc --noEmit`, `build:next` = `next build` |
| Auth-failure path untested | smoke: `GET /api/admin/users` with no token → 401 with CORS headers |

Gate after remediation: tsc OK · vitest 77 passed / 8 skipped · re-audit dispatched.
