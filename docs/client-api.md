# Client API

Base URL in development: `http://localhost:8787`. Use HTTPS in production. All requests and responses are JSON. Each protected request includes `Authorization: Bearer <token>`. Native clients have no browser CORS constraints; explicitly allow browser origins via `WEB_ORIGINS`.

A game client is untrusted. It never needs a Cloudflare token, database credentials or a shared game API secret.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | /health | Public liveness (not DB readiness) |
| GET | /openapi.json | Public OpenAPI 3.1 |
| POST | /v1/auth/guest | No body; new guest; returns token |
| POST | /v1/auth/logout | Revoke current token (guest loses access) |
| GET | /v1/games | Up to 100 enabled games |
| PUT | /v1/games/{gameId}/player | Join or update your game-local name |
| GET | /v1/games/{gameId}/player | Your game-local profile |
| GET | /v1/games/{gameId}/leaderboards | Up to 100 leaderboards |
| GET | /v1/games/{gameId}/leaderboards/{boardId}?limit=20 | Top 1–100, best score per player |
| POST | /v1/games/{gameId}/leaderboards/{boardId}/sessions | Start a run; no body |
| POST | /v1/games/{gameId}/leaderboards/{boardId}/scores | Submit once per run |
| GET | /v1/games/{gameId}/saves/{slot} | Fetch private save slot 0–4 |
| PUT | /v1/games/{gameId}/saves/{slot} | Create/update private save |

All endpoints except health, OpenAPI and guest creation require a valid bearer token. Join each game before accessing its boards or saves.

## Example requests

Set a base URL and run the following in a shell with curl and jq.

```sh
BASE=http://localhost:8787
TOKEN=$(curl -fsS -X POST "$BASE/v1/auth/guest" | jq -r .token)
GAME="$BASE/v1/games/demo"
BOARD="$GAME/leaderboards/high-score"

curl -fsS -X PUT "$GAME/player" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"displayName":"Josh"}'

SESSION=$(curl -fsS -X POST "$BOARD/sessions" -H "Authorization: Bearer $TOKEN" | jq -r .sessionId)
curl -fsS -X POST "$BOARD/scores" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d "{\"sessionId\":\"$SESSION\",\"score\":4200}"

curl -fsS "$BOARD?limit=20" -H "Authorization: Bearer $TOKEN"

curl -fsS -X PUT "$GAME/saves/0" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"expectedVersion":0,"data":{"level":2,"coins":50}}'

curl -fsS "$GAME/saves/0" -H "Authorization: Bearer $TOKEN"
```

### Auth and guest lifecycle

Create a guest only when no saved token exists. The token is a **secret**. On desktop/mobile, persist it in the OS credential store (Keychain, Keystore, Credential Manager, etc.). Avoid plain text save files, URLs, telemetry and logs. Browser games can hold it in memory; persistent browser tokens are vulnerable to XSS, so use strict CSP and avoid third-party scripts. For production web games consider a first-party cookie/BFF integration or permanent accounts.

Guest sessions are valid for 30 days of inactivity; when used after approximately one day they slide forward another 30 days without changing the signed bearer token. Protected responses expose `X-Session-Expires-At` (Unix epoch milliseconds). The creation response includes initial `expiresIn` (seconds).

**Do not log out a guest unless they understand that the guest token cannot be recovered.** Losing the token before upgrading permanently loses access. Players can upgrade to a verified Google or magic-link account and transfer progress using the [permanent account flow](accounts-and-deployment.md). Do not automatically create a replacement guest on 401 without prompting the player.

### Scoring

Start a new session at the beginning of a run. It is tied to your user, game and board, expires in 30 minutes and allows only one score submission. Scores must be integer and within board bounds; minimum run duration is measured server-side. A valid worse score consumes its session without replacing the best.

A network failure after submission is ambiguous: fetch the leaderboard to inspect your score. Reusing a consumed session returns 409 rather than claiming success twice. The score itself is client-reported, not proof that gameplay occurred. Do not label results cheat-proof.

The leaderboard returns per-game pseudonymous public player IDs, names, scores, timestamps and ordinal ranks (ties sort by earliest best achievement and then internal user ID). Render names as text, not HTML. Names are not unique or moderated.

### Daily boards

A board whose `cadence` is `daily` is a template. Read, start sessions and submit on `{template}-YYYY-MM-DD`, using the player's local date, such as `daily-2026-12-27`. The server creates that board on first use. New sessions are accepted from one day before to one day after the current UTC date, which covers every time zone; after that they return 409 `board_closed`, and results stay readable. Dated boards are left out of the leaderboard list.

Untimed puzzles on a board with no minimum duration may start the session and submit straight after the solve, so the 30-minute limit doesn't apply to the solve itself.

### Saves

Five slots, 0–4, each at most 32 KiB of encoded JSON. Request bodies are capped at 200 KiB, JSON objects at 20,000 visited nodes and 40 levels of nesting. JSON may be an object, array or scalar. To create an empty slot, send `expectedVersion:0`. To update it, send the last version returned by GET. A write returns the next version. On 409, fetch the latest data, reconcile changes or ask the player before retrying. Never blindly overwrite another device's save. No delete endpoint yet; save JSON null to clear logical content (version remains).

### Errors

All timestamps except `expiresIn` use Unix epoch milliseconds. Error shape:

```json
{"error":{"code":"save_conflict","message":"Save version has changed; fetch the latest save."}}
```

- 400 malformed or invalid input
- 401 invalid, missing or expired credentials
- 403 origin denied or missing game membership
- 404 missing game, leaderboard or save
- 409 invalid/expired/used score session, closed daily board or save conflict
- 413 request or save too large
- 415 unsupported media type
- 422 score outside board bounds
- 429 rate limit (respect Retry-After and back off with jitter)
- 500/503 unexpected/unavailable; retry safe reads with exponential backoff, not writes blindly

Do not assume a Cloudflare platform error (quota limit, network failure) will have the application's JSON format.
