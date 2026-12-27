# Playing Fabulous Administration

An additive administration portal for Playing Fabulous v0.1.x. It is a separate Worker, shares the existing D1 database and does not change the public API code. Use your own Cloudflare Access identity to manage games, leaderboards and players.

## Installation in your existing repository

Extract the add-on ZIP at the **root of your existing Playing-fabulous repository**. It adds:

- `admin/` (independent Worker package, assets, tests and configuration)
- `migrations/0003_admin_audit.sql` (audit events and activity indexes)
- `.github/workflows/admin-ci.yml` (test/build only; no deployment)

It does not overwrite your original `wrangler.jsonc`, public Worker code, package lock or credentials. Inspect `git status` before committing. If your repository already has any of these files or a migration numbered 0003, stop and reconcile first rather than replacing your work.

### 1. Apply the additive migration

From the existing repository root (with your correct remote DB configuration):

```sh
npx wrangler d1 migrations list DB --remote
npx wrangler d1 migrations apply DB --remote
```

This adds the admin audit table and two indexes. Existing game records and the public Worker are unaffected. Confirm the target database before applying; index creation may briefly use database resources. It does not require redeployment of the public Worker.

### 2. Configure the separate admin Worker

```sh
cd admin
npm ci
npm run check
```

Edit **admin/wrangler.jsonc**. Set only its `database_id` to the same UUID used in your existing root configuration (your current binding named `DB`). Keep its separate name `playing-fabulous-admin`. Its `ADMIN_ORIGIN` is prefilled as `https://playing-fabulous-admin.fiddles.workers.dev`; update it if the URL differs. Keep the remaining Access configuration placeholders for the initial bootstrap deployment.

```sh
npx wrangler deploy
```

This deploys only the admin Worker. You should see a 503 JSON configuration error at the new URL for now; every request is intentionally rejected until Access credentials are configured. There is no hardcoded admin password, fallback authentication or guest login. Do not reuse the public Worker auth secret.

### 3. Protect **only the admin Worker** with Cloudflare Access

In the Cloudflare dashboard:

1. Open Workers & Pages > **playing-fabulous-admin** > Access. If prompted, set up Cloudflare Zero Trust for your account. Review the available plan and seat limits.
2. Choose Protect this Worker behind Access, then **All traffic** (not previews-only).
3. Configure an Allow policy limited to your exact administrator email address(es), with a short session duration. Choose an identity provider or email one-time PIN according to your risk tolerance; prefer MFA via an identity provider for production.
4. Apply Access. **Do not enable account-wide Access** or protect the public `playing-fabulous` Worker; games must continue to reach its API.
5. In Zero Trust > Access controls > Applications, select the admin application's details/settings and copy its Application Audience (AUD) tag and your team domain. The team domain is the `https://<team>.cloudflareaccess.com` origin with no trailing slash.

References:
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

### 4. Activate the protected portal

Update the `vars` section of **admin/wrangler.jsonc** (illustrative placeholders below):

```json
"vars": {
  "ADMIN_ORIGIN": "https://playing-fabulous-admin.fiddles.workers.dev",
  "TEAM_DOMAIN": "https://YOUR-TEAM.cloudflareaccess.com",
  "POLICY_AUD": "YOUR-ADMIN-APPLICATION-AUD-TAG",
  "ADMIN_EMAILS": "your-real-email@example.com"
}
```

`POLICY_AUD` must be the actual 64-character hexadecimal Access audience tag; multiple administrator emails may be comma-separated. The admin allowlist must match the Access policy. Treat configuration containing operator emails as private if desired: keep it out of a public repo by maintaining a separate ignored deployment config and passing `--config` explicitly. The database UUID and audience tag are identifiers, not authentication secrets.

Deploy from the **admin directory**:

```sh
npx wrangler deploy
```

Open the admin URL in a browser and complete Access authentication. Check all of the following:

- In a private/incognito session without Access credentials, the admin URL and /api/overview must not reveal dashboard/player data.
- A valid Access identity not on the application's email allowlist must be rejected.
- Signed-in admin can view existing games and create a test game/board.
- Inspect a test save, rename a test player, or remove a test score, and confirm the audit entry.
- The public game endpoint still works independently at `https://playing-fabulous.fiddles.workers.dev/health`, and guest authentication still works.

If login succeeds but the portal returns 401, verify the team domain and exact application AUD. If it returns 503, confirm the four configured vars. For a 500, check D1 binding and migration status, then use `npx wrangler tail --format pretty` from admin. Do not paste JWTs or saved player data into support chats.

### What the portal does

- Overview of registered games, game memberships (not unique accounts), retained personal bests and cloud-save slots; last-24h new memberships and scoring runs started. Counts cap at 10,000+ for hobby usage. True HTTP request volume, CPU, errors and D1 analytics are available through a Cloudflare dashboard link — not queried by this portal, to avoid storing an account-wide analytics API token.
- Register games, change their name and disable/enable them. Existing data is retained; disabled games are inaccessible through existing public API logic.
- Create leaderboards, edit names and configure rank direction, score bounds and minimum duration before scoring activity. After activity, create a new leaderboard ID to change rules.
- Review the top 100 personal bests and remove a suspicious entry. Players can submit another valid run later.
- Search up to 50 matching players by game-specific display name or exact public ID; view their best scores and cloud-save metadata. Explicitly inspect an individual save as read-only JSON.
- Rename profiles; players may rename themselves again. Revoke all sessions for an account across all games. **Guest accounts cannot recover access after revocation.** The action is confirmed and audited. This is not an account/device ban or account deletion; public guest enrollment remains possible.
- View latest 100 audit events. The log records operator email, action, public target and timestamp, not auth tokens or save contents. Successful nontrivial mutations and save inspections are recorded; some rejected no-op mutation attempts are also recorded.

No permanent bans, admin-initiated account recovery, admin save editing, permanent data deletion, analytics token, or arbitrary SQL endpoint. For larger datasets, add pagination, filtered aggregates and retention policies.

## Security design

- Cloudflare Access checks each admin request at the edge. Independently, the Worker verifies the signed RS256 assertion against the configured team's rotating JWKS, expected issuer, audience, expiry, not-before and exact email allowlist. It does not trust email headers. No dev bypass is included.
- All routes, including static assets, execute the Worker authentication check first; previews are disabled. Missing or invalid configuration fails closed.
- Same-origin JSON writes require exact Origin and a custom anti-CSRF header. No permissive CORS. Responses are private/no-store; CSP prevents inline scripts and framing. User controlled strings render as DOM text, not HTML.
- All user-derived D1 values are bound parameters. Paths are validated; no client-supplied SQL. Audit rows are written in the same D1 batch as mutations; save inspection logs before returning JSON.
- Cloudflare Access administrator session and Worker quotas remain subject to your account's plan and usage. The shared D1 database is a shared trust boundary; this privileged Worker can read game data. Protect operator accounts with MFA, keep an explicit allowlist, monitor usage and back up independently.
- Treat player saves as potentially private data. Access should be limited to legitimate operational needs. Decide audit retention and permitted admin roles before opening the service to others.

## Local verification

From `admin/`:

```sh
npm ci
npm run check
npm audit
```

Vitest uses a generated RSA test key and real local D1 migrations. The production export always uses the configured Cloudflare Access JWKS; no local-auth bypass can be enabled via a request. `npm run dev` without a real valid Access assertion will deny access intentionally. To exercise the authenticated UI before production, use a separate Access-protected staging Worker with separate D1 and identity settings.

The included GitHub workflow runs tests and a Wrangler dry build only. It never deploys or modifies production.

## API overview (operator-only)

- GET /api/me, /api/overview, /api/games, /api/audit
- POST /api/games; PUT /api/games/:gameId
- GET/POST /api/games/:gameId/boards; PUT /api/games/:gameId/boards/:boardId
- GET /api/games/:gameId/boards/:boardId/scores
- POST /api/games/:gameId/boards/:boardId/scores/:playerId/remove
- GET /api/games/:gameId/players?q=; GET /api/games/:gameId/players/:playerId
- PUT /api/games/:gameId/players/:playerId/name
- POST /api/games/:gameId/players/:playerId/revoke
- POST /api/games/:gameId/players/:playerId/saves/:slot/inspect

Mutating and inspection POST/PUT requests require a valid Cloudflare Access identity, `Origin` equal to the configured portal origin, `Content-Type: application/json`, and `X-Admin-Request: 1`. Destructive/inspection operations also require `{"confirm":true}`.

