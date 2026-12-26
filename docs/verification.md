# Starter verification

Verification date: 27 December 2026 (NZ time).

| Check | Result |
|---|---|
| Node 24.24.0 / npm 11.21.3 | Used for validation |
| npm ci with lockfile | Passed |
| TypeScript strict type check | Passed |
| Vitest / Cloudflare Workers runtime and local D1 | 14 tests passed across 2 files |
| Wrangler local D1 migrations (both SQL files) | Passed |
| Wrangler local seed | Passed |
| OpenAPI export, schema/reference validation and snapshot check | Passed |
| Wrangler deploy --dry-run | Passed; 473.18 KiB gzip upload estimate |
| npm audit (production + development dependency tree) | 0 known vulnerabilities reported at check time |
| Standalone wrangler dev + HTTP smoke script | Environment prevented startup: uv_interface_addresses system error; not verified over a listening TCP socket |

The Workers-runtime integration suite executes the actual request handler with real simulated D1 and Better Auth, and also invokes the configured Worker service binding with its configured rate limit bindings. Tests include guest signup and signed bearer validation, logout and expired sessions, rolling expiration, CORS and cookie-only rejection, membership, disabled games, cross-user and cross-game score/save isolation, one-use score sessions, minimum duration, expiration, personal bests in both directions, optimistic save concurrency, size and complexity limits, strict validation and rate limit refusal.

The standalone development server issue is an execution-environment restriction; do run the smoke script on your Mac using the README. No remote resources were created or modified, no GitHub operations were performed and no real Cloudflare CPU, network, load, billing or SLA measurements were made. A clean dependency audit is not proof of application security.
