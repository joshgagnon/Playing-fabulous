# Operations and security

## Architecture

All games share a Worker and one D1 database. Better Auth owns the global identity and session tables. A player's game-specific membership and public ID are independent per title. Scores and saves are always scoped by authenticated user and game; leaderboards are scoped by game and board. Enabled games are open enrollment. This isolates player-owned data, not hostile game publishers: a shared valid player token can intentionally join any enabled game. Private games would need an entitlement/invite model.

Cloudflare rate limiting bindings: 120 API requests/IP/minute, 10 guest creations/IP/minute, 30 writes/user/minute. Missing IP uses one shared fallback key (local testing). Limits are approximate per Cloudflare location, not strict global quotas. Choose distinct namespace IDs if other Workers on your account use the same IDs. Do not trust forwarded IP headers from an arbitrary reverse proxy. For public releases add abuse monitoring, bot challenges where feasible, and budget controls. Guests can be created in bulk by distributed bots; anonymous sessions are intentionally lightweight.

A guarded SQLite UPDATE consumes the run; a trigger updates the personal best in the same statement. Save writes use conditional SQL and unique keys, so concurrent writes cannot silently overwrite each other.

## Before first production deployment

Review all configuration in `wrangler.jsonc` and decide whether to use the free Workers tier or paid. Free limits and prices change; consult the pricing links below. On free tiers, exhaustion normally causes service errors rather than unlimited capacity. No promise is made that this backend will fit a particular CPU limit; benchmark cold and warm requests after deploying, especially guest account creation. No live Cloudflare account, paid resources or performance/SLA testing was performed.

Commands below are for the owner to run when ready. They are not part of CI.

1. Log in: `npx wrangler login`.
2. Create a D1 database: `npx wrangler d1 create playing-fabulous`. Replace the all-zero database_id in the config with the returned ID. Never reuse the production database in a development Worker.
3. Decide the real HTTPS Worker URL/custom domain. Set `BETTER_AUTH_URL` in Wrangler vars to the exact origin; optionally set `WEB_ORIGINS` to a comma-separated list of trusted browser origins. Do not commit secrets.
4. Set the auth secret using `npx wrangler secret put BETTER_AUTH_SECRET` (generate using `openssl rand -hex 32`). Use different secrets per environment. Changing the secret invalidates existing signed tokens, and guests cannot recover.
5. Apply migrations with `npx wrangler d1 migrations apply DB --remote`. Seed only your own production games using `npx wrangler d1 execute DB --remote --file=./scripts/my-games.sql` after carefully reviewing the SQL. Do not seed the demo unless you intend it to be public.
6. Deploy manually with `npx wrangler deploy`. This is the first deployment action; no automation in this starter deploys.
7. Run smoke tests against a designated production test game (never use real player data). Confirm TLS, auth revocation, CORS, score rules, D1 migration state, quotas and rate limits.

For staging, use a separate Worker name, database ID, auth secret, URL, and rate limit namespace IDs. Use a separate config or named environment with explicit bindings. Wrangler does not inherit every binding between environments. Keep production and local secrets out of Git.

## Data retention and backups

The cron runs every 15 minutes, removing at most 500 expired scoring sessions (after one day of grace) and 500 expired auth sessions per run. Guest user records and persistent scores/saves are intentionally retained so expiry alone does not delete data. Set a deliberate retention/deletion policy before public release; include means for players to request deletion. Operator deletion of a user cascades to sessions, memberships, scores and saves. Make backups before destructive SQL; verify IDs carefully. At high creation volumes, monitor cleanup backlog and storage. Do not expose an arbitrary SQL endpoint to clients.

D1 has its own recovery features, but independent backups are advisable. Use `npx wrangler d1 export DB --remote --output=backup.sql` (or database name if required by your Wrangler version). Verify the command for your version and store encrypted dumps outside the application account, restrict access and test restoration to a separate D1 database. Exports contain sensitive auth tokens and player data. Do not put backups in the repository or make them public.

## Threat model / limits

- TLS, signed bearer tokens, server-side session verification on every protected request, no public auth manager routes, no client DB credentials. Bearer tokens are not encrypted and are replayable if stolen. Active guest sessions slide; a stolen token can also remain active until revoked.
- Auth route wrapper returns only the signed token, not internal email/user/session data or cookies. Client cannot choose an internal user ID or import another game's membership.
- Scores are client reported. Malicious players can fabricate plausible scores and wait for minimum duration. For a competitive game add server validation of game-specific mechanics, replay verification or authority.
- User-controlled display names are restricted but not moderated. Always escape them client-side. Add reporting/moderation if needed.
- No recovery, OAuth, bans, invite-only games, administration UI, achievements, delete-save API, or real-time multiplayer.
- One D1 database and a shared identity system are a shared blast radius. Separate infrastructure for unrelated publishers or higher-trust isolation requirements.
- Rate limits and payload caps are not a guarantee against quota exhaustion. Inspect metrics and budget before public launch. Avoid caching authenticated responses; the API sends no-store.
- Do not enable logging of Authorization, cookies, full requests, SQL values or save data. Enable Cloudflare observability deliberately, with privacy and retention considered. The default config disables it.
- Dependencies are exact-pinned and lockfile checked in. Dependabot proposes updates; CI tests but does not deploy. Rerun npm audit, review changes and test Better Auth migrations when upgrading.

## References

- Cloudflare Workers: https://developers.cloudflare.com/workers/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Rate limiting: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- Workers Vitest: https://developers.cloudflare.com/workers/testing/vitest-integration/
- Better Auth anonymous: https://better-auth.com/docs/plugins/anonymous
- Better Auth bearer: https://better-auth.com/docs/plugins/bearer
- Drizzle D1: https://orm.drizzle.team/docs/connect-cloudflare-d1
