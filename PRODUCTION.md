# Production runbook (beeready.ing)

Worker `beeready-prod`, D1 `beeready-prod` (APAC, created empty), optional private R2 content bucket `beeready-kru-content-prod` (binding `KRU_CONTENT_R2`; falls back to 4 bundled sets until created and seeded), one SQLite Durable Object per user (created on first request), cron triggers as on other modes. Canonical domain `beeready.ing` (zone `beeready.ing`, GoGoCash Cloudflare account), with `www.beeready.ing` and legacy `beeready.formulal.cc` attached for `301` redirects → `https://beeready.ing`. Mode key `prod`.

## One-time setup (before the first deploy)
1. **GitHub environment `production`** (Settings > Environments): deployment branches `main` only; required reviewer = owner; secret `CLOUDFLARE_API_TOKEN` (same token scope as dev/staging; also needs Workers Routes/Custom Domains edit for the `beeready.ing` and `formulal.cc` zones, and Zone: Read) and variable `CLOUDFLARE_ACCOUNT_ID` = `187ab61ed9dbc6e616cb23e6b95aa8f1`.
2. **First deploy by hand** (needs `BETTER_AUTH_SECRET`, which `cf deploy` demands): `cd apps/worker && ./scripts/provision.sh prod` from a machine signed in with `bunx cf auth login`. It migrates the D1, generates `BETTER_AUTH_SECRET`, switches the new Worker to **maintenance mode** right after its first deploy (`MAINTENANCE` is an undeclared secret, so it is set by a separate command; the script fails unless `/api/health` reports `"maintenance":true`; there is a few-second window before that; if the first run is interrupted, resume with `BOOTSTRAP=1 ./scripts/provision.sh prod`; the script refuses to run if the D1 id found by name differs from the committed one (`5db75a5e-…`), on an unannounced host), deploys and attaches the custom domain. After that, use the workflow.
3. **Runtime secrets** (`cf workers secrets update --worker beeready-prod --mode prod`): `RESEND_API_KEY` (send-only, domain `formulal.cc`), `EMAIL_VERIFY_SINCE` (epoch ms cutoff paired with `RESEND_API_KEY` so unverified-account cleanup never touches pre-verification accounts), and `SETTINGS_WRITE_TOKEN` (dedicated secret for `PUT /api/admin/kru-settings`, separate from `REPORTS_READ_TOKEN`). On the admin Worker, set matching `SETTINGS_WRITE_TOKEN` and `SETTINGS_PUSH_URL` (the full `https://<host>/api/admin/kru-settings` URL), plus `REPORTS_READ_TOKEN` / `REPORTS_FEED_URL` if using the reports inbox. Optional later: `STRIPE_*` (2 secrets: `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, see README "Payments (Stripe)"), `GOOGLE_CLIENT_SECRET` (plus client ID in config), `LINE_CHANNEL_SECRET` (plus non-placeholder `lineChannelId`). Leave `STRIPE_*` unset = billing off. These external secrets are managed out-of-band and never committed.
4. **Private R2 question bank (optional, manual upload)**: `provision.sh` checks `beeready-kru-content-<mode>` non-destructively and prints the create/upload commands if missing. To enable the live Wave 2 question bank (instead of falling back to the 4 bundled sets), create the bucket and upload verified shards (`kru/live/manifest.json`, `kru/live/tracks/<id>.json`, `kru/live/flashcards.json`) explicitly:
   ```sh
   bunx cf r2 buckets create --name beeready-kru-content-prod --location-hint apac --mode prod
   bun run scripts/import-drive-qbank.ts \
     --source <golden_2400.jsonl> --flashcards <flashcards.jsonl> \
     --engine <engine_600m.py> --major-count 100 --seed 42 \
     --verify --upload --bucket beeready-kru-content-prod
   ```
5. **Email DNS**: formulal.cc is already verified in Resend with DKIM/SPF and DMARC; nothing new for the subdomain.
6. Admin (Payload) has no production yet: it is dev-only (`beeready-admin-dev` behind Cloudflare Access). Production content comes from the bundled packs and (once seeded) the private `beeready-kru-content-prod` R2 bucket until a prod admin is provisioned.

## Go-live checklist
Run `provision.sh prod` only from a clean checkout of the `main` commit that passed CI and was deployed to staging (`git status` clean, `git rev-parse HEAD` = that SHA). Order matters: staging verified and `RESEND_API_KEY` ready **before** the first `provision.sh prod`. Running it is the owner's go-live approval; it starts in maintenance mode only as a safety net, and the site is opened in the same session.

- [ ] PR #16 (features + email verification) and PR #28 (billing) merged, billing OFF (no Stripe secrets); Sprint 1 hardening (`#44`–`#50`) ready
- [ ] Migrations on main apply cleanly to a copy: `bun run db:migrate:staging` already ran in staging
- [ ] Deploy staging from main; verify sign-up, email verification mail, password reset (implemented in Sprint 1; live email test needs `RESEND_API_KEY`), a practice run, export/delete account
- [ ] `RESEND_API_KEY`, `EMAIL_VERIFY_SINCE`, and `SETTINGS_WRITE_TOKEN` set on prod; `MAINTENANCE` secret deleted (`cf workers secrets delete MAINTENANCE --worker beeready-prod --mode prod`) once `RESEND_API_KEY` is set. This opens the site, so do it only after staging is verified. Maintenance returns 503, so the smoke check and the manual registration check below need it OFF; if they fail, set `MAINTENANCE=true` again
- [ ] Run **Deploy production** on the same commit; approve in GitHub
- [ ] Smoke: `apps/worker/scripts/smoke.sh https://beeready.ing` (the workflow does this)
- [ ] Manual: register with a real inbox, verify email, log in, practice, log out; check headers (`curl -I`) and `/api/health` shows `beeready.ing`
- [ ] Set the GitHub repo homepage to https://beeready.ing
- [ ] Optional: create & seed `beeready-kru-content-prod` (`KRU_CONTENT_R2`), then confirm `GET /api/kru/catalog` reports `source: "r2"` and `GET /api/kru/flashcards` returns cards (otherwise bundled 4-set fallback serves safely)
- [ ] Later: live Stripe keys, Google/LINE OAuth clients, prod admin, Cloudflare Access on prod admin

## Rollback
Workers dashboard "Deployments": pick the last known-good version by its ID/time (record the ID of each good release; the previous list entry may be the same bad code after a secret change), then roll back to it. First cancel queued/approved production runs and wait for or stop any in-progress one (Actions), and confirm none is left, so none can publish over the recovery. A rollback restores the bindings stored on that version, so afterwards check `/api/health` and restore the maintenance state the site had before the rollback (live: `cf workers secrets delete MAINTENANCE --worker beeready-prod --mode prod`; in maintenance: set it again) (confirm this behaviour once on a disposable Worker); D1 migrations are forward-only and must stay backward compatible, so rolling the Worker back is safe. Switch on `MAINTENANCE=true` first if needed (README "Maintenance mode").

## Needs the owner (L)
Resend API key for prod (or reuse the existing send-only key), the GitHub `production` environment and token (above), a decision on prices/live Stripe keys, Google/LINE OAuth credentials if wanted, approving creation & manual upload of `beeready-kru-content-prod` from verified Drive files, and the go-ahead after staging is verified.

## Accepted risk: shared token
The Cloudflare token has account-wide Workers/D1 edit rights, so the `production` environment reviewer gates the workflow, not the token itself (same tradeoff as dev/staging in CONTRIBUTING.md). Only a separate Cloudflare account would remove it; `dev`/`staging` jobs run only on `main` through reviewed PRs. `provision.sh prod` never uploads LINE or Google secrets from `.dev.vars`.
