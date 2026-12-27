# Permanent accounts & production deployments

This update is additive. Keep your existing root and admin Wrangler configuration,
D1 ID, Cloudflare Access policy, and BETTER_AUTH_SECRET. Do not rotate that secret
unless deliberately revoking existing sessions. The game API remains public; the
admin Worker remains protected by Cloudflare Access.

## 1. Configure Google sign-in

In Google Cloud Console (Google Auth Platform):

1. Create or select a project, configure branding and audience. For External / Testing
   add your own Google email as a test user.
2. Create an OAuth client of type **Web application**.
3. Set an authorized redirect URI exactly to
   `https://playing-fabulous.fiddles.workers.dev/api/auth/callback/google`.
   If you later change the API host, update this URI and BETTER_AUTH_URL together.
4. From the **repository root** (not admin), set the two Worker secrets:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Use the values Google supplies at the interactive prompts. No OAuth secret is
included in a game or in git. When ready for public users, complete Google's
app publishing/verification requirements as applicable.

## 2. Configure email sign-in

This implementation uses Resend's transactional send API. Create a Resend
account, verify a sender domain you control (add the DNS records Resend
supplies), then create a sending-only API key restricted to that domain.
A workers.dev subdomain cannot be used as your own email sender domain.
Use a dedicated sender subdomain if you prefer. Review the current email plan,
limits and provider terms before launch.

```sh
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put MAGIC_LINK_FROM
```

For MAGIC_LINK_FROM, enter a verified sender such as
`Playing Fabulous <auth@your-verified-domain.example>` (replace with your own).
Links are single-use and expire after ten minutes. Never log links or tokens.
If only one provider is configured, only that provider appears in the portal.
If neither is configured, guest accounts still work and device start returns 503.

## 3. Set up GitHub Actions

The new workflow is separate from the existing CI workflows. It tests both
Workers before migrating and deploying. It does not deploy pull requests or
non-main branches.

* Cloudflare dashboard → API Tokens → Create Token → custom token.
  Grant **Account / Workers Scripts / Edit** and **Account / D1 / Edit**
  (the UI may call these Write), restricted to your own account. No Zone or
  DNS permissions are needed by this workflow. Keep the token secret.
* GitHub repository → Settings → Environments → create `production`.
  Restrict deployment branches to main if available on your plan; optional
  required reviewers provide a manual approval gate where supported.
* Under the production environment's secrets add
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The account ID is the
  Cloudflare account identifier, not the D1 database ID.
* Make sure both committed Wrangler configs point to the actual production
  D1 database and worker names. Keep the D1 binding named DB in both configs.
  Do not commit any credential to the configs. Ensure the public Worker has
  BETTER_AUTH_URL set to its HTTPS origin and its existing BETTER_AUTH_SECRET.
  Preserve the admin Team domain, audience and authorized emails. Configure
  Cloudflare Access for all admin traffic, not just previews.
* Commit and push the patch. In GitHub Actions run **Deploy production** manually
  on main first. It applies pending D1 migrations, deploys the API and admin,
  then checks API health and that anonymous admin requests receive a redirect
  or authentication error. Review the run log. This is a smoke check, not an
  end-to-end authentication test.
* After the manual deployment works, set repository Settings → Secrets and
  variables → Actions → Variables → `PRODUCTION_DEPLOY_ENABLED` to `true`.
  Future pushes to main automatically deploy. To disable automatic deployment,
  remove or change this variable. Manual dispatch remains available.
* Optional repository variables `PRODUCTION_API_URL` and `PRODUCTION_ADMIN_URL`
  override the default smoke test URLs if you change domains.

Database migrations are applied exactly once by Wrangler, before either Worker
is deployed. The migration is additive; deployment is not an atomic transaction
across both Workers. If the second deployment fails, fix and rerun from main.
Inspect migration compatibility and D1 recovery procedures before any future
destructive migration. Don't enable another automatic deployment system for the
same Workers concurrently. Existing Cloudflare runtime secrets are retained;
`--keep-vars` preserves dashboard-set plain variables. No Cloudflare API token
is needed by game clients. Workflow-file pushes require appropriate GitHub token
workflow permission (classic workflow scope, or fine-grained Workflows write).

## 4. Game integration (all engines)

1. Guest play still starts with POST /v1/auth/guest. Keep that token in the
   platform's secure credential storage.
2. On "Sign in", call POST /v1/auth/device/start. Display the returned userCode,
   open verificationUriComplete in the system browser, and hold deviceCode
   privately in the game. Never put deviceCode or the guest token in the URL.
3. The browser user enters/compares the code, signs in via Google or an emailed
   link, verifies the device and explicitly approves it. Use the same browser
   for the email link where practical.
4. Call POST /v1/auth/device/poll with `{"deviceCode":"..."}` only at the
   returned interval (seconds), until approved, expired or denied. 202 is
   pending; 429 means wait at least Retry-After and slow polling; 409 or 400
   means restart. Stop polling after success. The response contains an ordinary
   signed bearer token. Never send that token to the browser or analytics.
5. If upgrading an existing guest, **before creating a permanent game profile**
   call POST /v1/auth/link-guest with the permanent bearer token and JSON
   `{"guestToken":"..."}`. On 200, guest memberships, public player IDs, best
   scores and saves are transferred across all games, and guest sessions revoked.
   On 409, the accounts already overlap in at least one game: keep both tokens
   and don't automatically overwrite progress. There is deliberately no automatic
   conflict resolver. New permanent sign-ins without guest progress can skip
   linking. If the transfer response is lost, check the permanent player's
   data before retrying or deleting the locally held guest token.
6. GET /v1/auth/account returns account type and verified email (private to the
   caller). Use normal game endpoints with the permanent token. Logout is still
   POST /v1/auth/logout. Store bearer tokens securely; sessions expire and can
   be revoked. Use the expiry header for authenticated API responses.

### End-to-end production smoke test (manual, creates a real account)

```sh
BASE=https://playing-fabulous.fiddles.workers.dev
curl -fsS "$BASE/health" | jq
DEVICE=$(curl -fsS -X POST "$BASE/v1/auth/device/start")
printf '%s\n' "$DEVICE" | jq '{userCode,verificationUriComplete,interval,expiresIn}'
# Open verificationUriComplete in your browser. Sign in and explicitly approve.
# Wait at least interval seconds between all polling requests.
POLL=$(curl -sS -X POST "$BASE/v1/auth/device/poll" \
  -H 'Content-Type: application/json' \
  -d "$(printf '%s' "$DEVICE" | jq '{deviceCode}')")
printf '%s\n' "$POLL" | jq '{status,error}'
# Repeat the POLL assignment at the specified interval if still pending.
TOKEN=$(printf '%s' "$POLL" | jq -er '.token')
curl -fsS "$BASE/v1/auth/account" -H "Authorization: Bearer $TOKEN" | jq
unset TOKEN DEVICE POLL
```

Test both providers separately. The local suite exercises the actual Better Auth
device and magic-link handlers with a mocked Resend HTTP response, Google OAuth
redirect creation, replay, polling throttles, ownership checks, and D1 transfer.
Actual Google callback completion, email delivery, production secrets and
GitHub deployment require the owner to test after setup. No live service is
modified by local tests.

References: https://better-auth.com/docs/plugins/device-authorization ,
https://better-auth.com/docs/plugins/magic-link ,
https://better-auth.com/docs/authentication/google ,
https://resend.com/docs/dashboard/domains/introduction ,
https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/
