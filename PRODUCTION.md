# Production runbook (beeready.ing)

Worker `beeready-prod`, D1 `beeready-prod` (APAC; migrations `0000_init.sql`–`0028_security_hardening.sql`), optional private R2 content bucket `beeready-kru-content-prod` (binding `KRU_CONTENT_R2`; falls back to 4 bundled sets until created and seeded), dedicated private slip buckets `beeready-slips-{dev,staging,prod}` (binding `SLIP_R2`, currently falling back to `mode.r2.name` until `SLIP_R2_BUCKET` is set), one SQLite Durable Object per user/learner (created on first request), and cron triggers as on other modes. Canonical domain `beeready.ing` (zone `beeready.ing`, GoGoCash Cloudflare account), with `www.beeready.ing` attached for `301` redirects → `https://beeready.ing`. Mode key `prod`.

Production admin Worker `beeready-admin-prod` (`apps/admin/wrangler.jsonc`, `--env prod`) serves only `https://admin.beeready.ing` behind Cloudflare Access (`CF_ACCESS_TEAM_DOMAIN=gogocash.cloudflareaccess.com`, `preview_urls: false`, `workers_dev: false`), with its own D1 (`beeready-admin-prod`), R2 (`beeready-admin-prod`), and `APP_WORKER` service binding to `beeready-prod`.

## One-time setup (before the first deploy)
1. **GitHub environments** (Settings > Environments):
   - **`production`**: deployment branches `main` only; required reviewer = owner; secret `CLOUDFLARE_API_TOKEN` (Workers Routes/Custom Domains edit for `beeready.ing`, Zone: Read, D1/R2/Workers edit), `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` (Cloudflare Access service token for `deploy-admin-production.yml` post-deploy check), and variable `CLOUDFLARE_ACCOUNT_ID` = `187ab61ed9dbc6e616cb23e6b95aa8f1`.
   - **`preview` / `production` (EAS mobile releases, `.github/workflows/eas-release.yml`)**: configure mobile release secrets/signing credentials per environment before triggering native builds.
   - **`dev` (`.github/workflows/ci.yml`)**: `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` are required for admin smoke checks.
2. **First deploy by hand** (needs `BETTER_AUTH_SECRET`, which `cf deploy` demands): `cd apps/worker && ./scripts/provision.sh prod` from a machine signed in with `bunx cf auth login`. Wave 3 adds `--confirm-remote-upload` before uploading `.dev.vars` secrets to Cloudflare (prod never uploads LINE/Google secrets from `.dev.vars`). The script migrates D1, generates `BETTER_AUTH_SECRET`, switches a new prod Worker into **maintenance mode** (`MAINTENANCE` is an undeclared secret set separately; `/api/health` must report `"maintenance":true`; resume interrupted bootstrap with `BOOTSTRAP=1 ./scripts/provision.sh prod`), refuses to run if the D1 ID differs from the committed one (`5db75a5e-…`), deploys, and attaches the custom domain. After that, use GitHub Actions.
3. **Runtime secrets** (`cf workers secrets update --worker beeready-prod --mode prod`):
   - **Email**: `RESEND_API_KEY` (send-only, domain `formulal.cc`), `EMAIL_VERIFY_SINCE` (epoch ms cutoff paired with verification so unverified-account cleanup never touches pre-verification accounts), and optional `EMAIL_VERIFICATION=on` (off by default since 2026-12-24; set `on` only when product wants mandatory email verification before first sign-in).
   - **Admin-to-Worker auth**:
     - Legacy/settings: `SETTINGS_WRITE_TOKEN` (for `PUT /api/admin/kru-settings`, and fallback for scoped routes until scoped tokens are set) and `REPORTS_READ_TOKEN` (for `GET /api/admin/reports`).
     - Scoped Wave 3 tokens (recommended for blast-radius isolation — once set on `beeready-prod`, only that scoped token is accepted on its route group):
       - `ADMIN_READ_TOKEN` (overview, stats, insights, bank, learner read routes)
       - `ADMIN_SLIPS_TOKEN` (PromptPay/pass slip queue, image fetch, approve/reject)
       - `ADMIN_LEARNER_MUTATE_TOKEN` (grant, revoke, sign-out, delete learner)
     - Set matching values on `beeready-admin-prod` (`wrangler secret put ... --config wrangler.jsonc --env prod`) and `SETTINGS_PUSH_URL` (`https://beeready.ing/api/admin/kru-settings`). `deploy-admin-production.yml` (`set_tokens: true`) rotates `SETTINGS_WRITE_TOKEN` and `REPORTS_READ_TOKEN` on both Workers; scoped tokens should be set/rotated out-of-band until added to the workflow.
   - **Social poster (`beeready-social`, `apps/social-poster`)**: set `STATUS_TOKEN` (Bearer token for `GET /status`; unset fails closed with `404`), plus optional `MEDIA_SIGNING_SECRET` (HMAC-SHA-256 expiring `/media/*` URLs) and `META_APP_SECRET` (attaches `appsecret_proof` to Graph API calls).
   - **Optional providers**: `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` (billing stays off unless `PAYMENTS_OPEN=yes` AND both keys are set), `GOOGLE_CLIENT_SECRET`, `LINE_CHANNEL_SECRET`, `LINE_MESSAGING_TOKEN`, `SLIP_VERIFY_KEY`, `ANTHROPIC_API_KEY`, `AI_GATEWAY_TOKEN`. All secrets stay out of git.
4. **Private R2 question bank (atomic release-prefix upload)**: `provision.sh` checks `beeready-kru-content-<mode>` non-destructively. `scripts/import-drive-qbank.ts` invokes the local `node_modules/.bin/wrangler` directly, uploads immutable shards under `kru/releases/<version>/{tracks,lessons,flashcards}...` **first**, and publishes `kru/live/manifest.json` **last** as an atomic pointer swap (`releasePrefix: "kru/releases/<version>"`). Always run with `--verify --dry-run` first, pass `--engine-sha256 <hex>` when running an external `engine_600m.py` binary, and only add `--confirm-remote-upload` when ready to push:
   ```sh
   bunx cf r2 buckets create --name beeready-kru-content-prod --location-hint apac --mode prod
   bun run scripts/import-drive-qbank.ts \
     --source <golden_2400.jsonl> --flashcards <flashcards.jsonl> \
     --engine <engine_600m.py> --engine-sha256 <sha256-hex> --major-count 100 --seed 42 \
     --version <release-tag> --verify --upload --bucket beeready-kru-content-prod --dry-run
   # After reviewing the plan (manifest pointer uploaded last):
   bun run scripts/import-drive-qbank.ts \
     --upload --bucket beeready-kru-content-prod --confirm-remote-upload
   ```
5. **Email DNS**: `formulal.cc` is already verified in Resend with DKIM/SPF and DMARC; nothing new for the subdomain.
6. **Admin (`beeready-admin-prod`)**: deploy via Actions → **Deploy admin (production)** (`main` only, requires green `typecheck`, `test`, `build`, `e2e smoke` CI checks and `production` environment approval). Runs `bun run migrate:prod` (includes `20270102_000000_questions_composite_indexes`), idempotent content imports, and `wrangler deploy --config wrangler.jsonc --env prod`. `APP_WORKER` service binding (`apps/admin/wrangler.jsonc`) routes admin → app Worker calls directly inside Cloudflare without public HTTPS hairpinning, with automatic fallback to `SETTINGS_PUSH_URL` / `REPORTS_FEED_URL` when unbound (local dev/tests).

## Wave 0–3 manual cloud-ops cutover checklist
Complete these out-of-band Cloudflare / GitHub steps after merging the Wave 0–3 branch (no remote resources are mutated by CI or offline scripts):

- [x] **Dedicated slip R2 buckets (`beeready-slips-{dev,staging,prod}`)**: created (`locationHint: apac`) with 30-day object expiration (`expire-slips-30d`) and 7-day incomplete multipart abort (`abort-incomplete-multipart-7d`), wired as `SLIP_R2` default in `apps/worker/cloudflare.config.ts`. Live prod slip (`slips/pi_3UqU0VBM0uJuZEoV27jCgw6S/1798187974604-7b4dfd1e`, 1,422,213 B) copied cleanly to `beeready-slips-prod` (source object kept in `beeready-kru-content-prod` as fallback until after prod deploys).
- [ ] **Verify `APP_WORKER` service binding**: confirm `beeready-admin-dev` binds `APP_WORKER -> beeready-dev` and `beeready-admin-prod` binds `APP_WORKER -> beeready-prod` after deploying both Workers (and keep `SETTINGS_PUSH_URL` / `REPORTS_FEED_URL` origin-pinned as fallback).
- [x] **Scoped admin tokens**: distinct 32-byte hex tokens generated and set on `beeready-dev` + `beeready-admin-dev` and (separately) `beeready-prod` + `beeready-admin-prod` for `ADMIN_READ_TOKEN`, `ADMIN_SLIPS_TOKEN`, and `ADMIN_LEARNER_MUTATE_TOKEN`. `deploy-admin-production.yml` (`set_tokens: true`) now rotates all 5 tokens and checks `/api/admin/overview` with `ADMIN_READ_TOKEN`. Verify cross-scope rejection after deploy.
- [ ] **Cloudflare Access service tokens for CI/deploy (owner UI)**: create Access service token for `admin.beeready.ing` (`production` GitHub env) and renew `beeready-admin-dev smoke tests` (expires `2027-01-10`, `dev` GitHub env); store `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` in the matching GitHub environments.
- [x] **`beeready-social` `STATUS_TOKEN`**: generated and set on `beeready-social`. Still needs redeploy of `apps/social-poster` so the Wave 0 code enforces it (`GET /status` returns `404` without token and `200` with `Authorization: Bearer <STATUS_TOKEN>`); optionally configure `MEDIA_SIGNING_SECRET` and `META_APP_SECRET`.
- [ ] **GitHub `preview` and `production` environment secrets (owner UI)**: create the `preview` environment if using preview EAS builds and audit `CLOUDFLARE_API_TOKEN`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`, and EAS/store signing secrets across `dev`, `preview`, and `production`.
- [x] **`NOTICE_QUEUE` Cloudflare Queues**: created `beeready-notices-{dev,staging,prod}` and `-dlq` pairs and bound producer + consumer trigger in `apps/worker/cloudflare.config.ts` for deployed modes (`maxBatchSize: 50`, `maxBatchTimeout: 5`, `maxRetries: 3`, `retryDelay: 30`). Active on next deploy.
- [x] **`D1_READ_REPLICATION` on `beeready-prod`**: enabled `read_replication.mode = "auto"` on D1 `beeready-prod` (`5db75a5e-5064-48a6-86c1-df0b3d9738e0`) and set `D1_READ_REPLICATION = "on"` for `prod` in `apps/worker/cloudflare.config.ts`.
- [ ] **`EMAIL_VERIFICATION=on` activation on `beeready-prod`**: `EMAIL_VERIFICATION="on"` secret is set on `beeready-prod` only (dev/staging kept off so Playwright email sign-up E2E stays green). Note: `emailVerificationOn(env)` stays inactive until `RESEND_API_KEY` and `EMAIL_VERIFY_SINCE=<epoch-ms>` are also set on `beeready-prod`.
- [ ] **CSP Report-Only → Enforcement rollout**: `HTML_CSP_REPORT_ONLY` (`apps/worker/src/security-headers.ts`) is emitted on non-API `text/html` responses (self-hosted fonts only, zero Google Fonts, covering Stripe, Cloudflare Insights, Firebase/reCAPTCHA, LINE LIFF, Google, Apple, PostHog). Verify zero unexpected violations across staging/prod routes (login, checkout, LIFF, phone OTP, PostHog, printable lessons), replace `'unsafe-inline'` in `script-src` with nonces or hashes, and promote to enforced `Content-Security-Policy`.
- [ ] **D1 migrations**: apply automatically on CI deploy — `apps/worker/migrations/0027_perf_indexes.sql` & `0028_security_hardening.sql` on `beeready-{dev,staging,prod}` (currently at `0026_pay_email.sql`), and `20270102_000000_questions_composite_indexes` on `beeready-admin-{dev,prod}` (currently at `20261224_000000_questions_stem_hash`).

## Go-live checklist
Run `provision.sh prod` only from a clean checkout of the `main` commit that passed CI and was deployed to staging (`git status` clean, `git rev-parse HEAD` = that SHA). Order matters: staging verified and `RESEND_API_KEY` ready **before** the first `provision.sh prod`. Running it is the owner's go-live approval; it starts in maintenance mode only as a safety net, and the site is opened in the same session.

- [ ] PR #16 (features + email verification) and PR #28 (billing) merged, billing OFF (`PAYMENTS_OPEN` unset); Sprint 1 hardening (`#44`–`#50`) and Wave 0–3 changes merged
- [ ] Migrations on `main` apply cleanly to a copy: `bun run db:migrate:staging` already ran in staging (through `0028_security_hardening.sql`)
- [ ] Deploy staging from `main`; verify sign-up, email verification mail (if `EMAIL_VERIFICATION=on`), password reset, practice run, export/delete account, and self-hosted `/fonts/*.woff2` loading with zero `fonts.googleapis.com` requests
- [ ] `RESEND_API_KEY`, `EMAIL_VERIFY_SINCE`, `SETTINGS_WRITE_TOKEN`, and scoped admin tokens set on prod; `MAINTENANCE` secret deleted (`cf workers secrets delete MAINTENANCE --worker beeready-prod --mode prod`) once ready. Maintenance returns 503, so smoke and manual registration checks need it OFF; if they fail, set `MAINTENANCE=true` again
- [ ] Run **Deploy production** on the same commit; approve in GitHub
- [ ] Smoke: `apps/worker/scripts/smoke.sh https://beeready.ing` (the workflow does this)
- [ ] Manual: register with a real inbox, verify email (if enabled), log in, practice, log out; check headers (`curl -I`, verifying `Content-Security-Policy-Report-Only` and HSTS) and `/api/health` shows `beeready.ing`
- [ ] Set the GitHub repo homepage to `https://beeready.ing`
- [ ] Optional: create & seed `beeready-kru-content-prod` (`KRU_CONTENT_R2`) via release-prefix upload, then confirm `GET /api/kru/catalog` reports `source: "r2"` and `GET /api/kru/flashcards` returns cards (otherwise bundled 4-set fallback serves safely)
- [ ] Optional: enable live Stripe keys + `PAYMENTS_OPEN=yes`, Google/LINE OAuth clients, `NOTICE_QUEUE`, `D1_READ_REPLICATION=on`

## Rollback
- **Worker rollback**: Workers dashboard "Deployments": pick the last known-good version by its ID/time (record the ID of each good release; the previous list entry may be the same bad code after a secret change), then roll back to it. First cancel queued/approved production runs and wait for or stop any in-progress one (Actions), so none can publish over the recovery. A rollback restores bindings stored on that version, so afterwards check `/api/health` and restore the maintenance state the site had before the rollback (live: `cf workers secrets delete MAINTENANCE --worker beeready-prod --mode prod`; in maintenance: set it again). D1 migrations are forward-only and must stay backward compatible. Switch on `MAINTENANCE=true` first if needed (README "Maintenance mode").
- **R2 question-bank rollback**: because immutable shards live under `kru/releases/<version>/`, rolling back content only requires re-uploading the previous verified `manifest.json` to `kru/live/manifest.json` (do not delete old `kru/releases/<prev>/` shards until active sessions drain).

## Needs the owner (L)
Resend API key for prod (and policy decision on `EMAIL_VERIFICATION=on`), GitHub `preview`/`production` environment secrets and Cloudflare Access service tokens, scoped admin tokens and `beeready-social` `STATUS_TOKEN`, approval to create `beeready-slips-*` (with 30-day lifecycle) and `beeready-kru-content-prod`, decision on prices / `PAYMENTS_OPEN` / live Stripe keys, optional `NOTICE_QUEUE` and `D1_READ_REPLICATION`, and go-ahead after staging verification.

## Accepted risk: shared token
The Cloudflare token has account-wide Workers/D1 edit rights, so the `production` environment reviewer gates the workflow, not the token itself (same tradeoff as dev/staging in CONTRIBUTING.md). Only a separate Cloudflare account would remove it; `dev`/`staging` jobs run only on `main` through reviewed PRs. `provision.sh prod` never uploads LINE or Google secrets from `.dev.vars`, and secret uploads require `--confirm-remote-upload`.

