# Playing Fabulous

A small, engine-agnostic game backend on Cloudflare Workers and D1. Designed for several hobby games sharing a backend, especially single-player games with online scores and cloud saves.

**MVP:** guest identity, per-game profiles, configurable personal-best leaderboards, one-use scoring sessions, five private cloud-save slots per game/player, and JSON REST/OpenAPI. Optional Google and email magic-link sign-in, with guest progress transfer. No multiplayer.

For permanent accounts and automated production deployment, see [accounts and deployment](docs/accounts-and-deployment.md).

## Quick start (local only)

Requirements: Node.js 24 LTS, npm, and a terminal. No Cloudflare account needed to run locally.

```sh
nvm use                       # optional if already on Node 24
npm ci
cp .dev.vars.example .dev.vars
```

Generate a secret, then replace the placeholder in the untracked `.dev.vars` with it:

```sh
openssl rand -hex 32
```

```sh
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

The server listens at http://localhost:8787. Test the health endpoint:

```sh
curl http://localhost:8787/health
```

Try a complete guest → leaderboard → cloud save flow:

```sh
node scripts/smoke.mjs
```

Or call the endpoints individually as described in [API examples](docs/client-api.md). The live OpenAPI 3.1 contract is at [http://localhost:8787/openapi.json](http://localhost:8787/openapi.json); import that URL or save the document for Postman/SDK generation. The repository also ships a snapshot in `docs/openapi.json`. Runtime contract source: `src/openapi.ts`. After changes, run `npm run openapi:export` to regenerate and validate the snapshot.

## Project layout

```text
src/
  index.ts           Worker, middleware, auth routes, scheduled cleanup
  auth.ts            Better Auth + Drizzle adapter, anonymous and bearer plugins
  errors.ts          API errors and validation helper
  validation.ts      Zod schemas
  openapi.ts         Live OpenAPI specification
  types.ts           Worker bindings and Hono context
  db/schema.ts       Drizzle table mappings
  routes/games.ts    Players, leaderboards and saves
migrations/          Authoritative SQL schema and triggers
scripts/             Local demo seed and smoke test
tests/               Workers-runtime, D1 and validation tests
docs/                API examples, operational/security notes
.github/workflows/   CI (no deployment)
```

## Development and checks

```sh
npm run typecheck
npm test
npm run build        # Wrangler dry run; no deployment
npm run openapi:check # validate the contract and check snapshot freshness
npm run check        # all checks
npm audit
```

Tests use the actual local Workers runtime, D1 migrations, Better Auth and simulated bindings. Most tests substitute deterministic rate limiters, with an additional smoke case exercising the configured binding. The local D1 database used by Wrangler dev is separate from tests.

SQL migrations are authoritative. Drizzle maps the tables for typed reads and auth; SQL is used where conditional updates and SQLite triggers are clearer and provide atomicity. **Do not run Drizzle's schema push or regenerate migrations from the mappings**: they do not attempt to represent every constraint/index/trigger. Add numbered, forward-only SQL migrations, update mappings as needed, and test from a fresh database.

## Registering games

Game and leaderboard registration are deliberately **operator-only** via D1 SQL; there is no remotely accessible admin route or admin API key in the game.

For local development, see `scripts/seed.sql`. For your own game, create a local file such as `scripts/my-games.sql`:

```sql
INSERT INTO game(id,name) VALUES ('space-runner','Space Runner');
INSERT INTO leaderboard(game_id,id,name,direction,min_score,max_score,min_duration_ms)
VALUES ('space-runner','classic','Classic high score','desc',0,1000000,5000);
```

```sh
npx wrangler d1 execute DB --local --file=scripts/my-games.sql
```

For a daily puzzle, set `cadence` to `'daily'` on one board and the API creates a dated board each day. See `scripts/substitutely.sql` and [daily boards](docs/client-api.md#daily-boards). Keep template IDs to 37 characters so the date fits.

IDs use lowercase letters, digits and hyphens (1–48 characters). Leaderboard direction is `desc` for higher-is-better or `asc` for lower-is-better. Scores are safe integers between ±10^12 and constrained by the board. Game IDs are public routing identifiers, NOT secrets. Enable a separate board ID for each mode or season; don't change direction after submissions.

## Future deployment (not performed)

See [operations](docs/operations.md) before you deploy. You will need your own Cloudflare account, a real D1 database ID, a production URL and a secret. No account IDs, credentials or infrastructure are preconfigured beyond the placeholder in Wrangler. CI never deploys.

## Priorities after the MVP

1. Permanent account linking and recovery (Google/Apple/Steam where appropriate).
2. Game-specific score verification/replays for competitive leaderboards.
3. Admin interface using separate operator authentication.
4. Load testing, monitoring, backups and cost controls for your actual player population.
5. Larger saves in R2, achievements, SDKs, and multiplayer only if needed.

No open-source license is assumed. Choose one before distributing modified source as an open-source project.
