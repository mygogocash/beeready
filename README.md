# BeeReady 🐝

**BeeReady** is a phone- and iPad-friendly web app that helps people prepare for Thai government exams. Learners study a topic, try questions on it, then read the answer explanations (เฉลย), and a dashboard tracks their progress. Practice also works on its own, for people who have already learned the material. The UI is in Thai.

BeeReady is made by Formula L (บริษัท ฟอร์มูล่า แอล จำกัด / FORMULA L CO., LTD.). It is proprietary; see [License](#license).

## Status (2026-12-19)

| Exam | What it has | Status |
|---|---|---|
| **ครูผู้ช่วย** (the assistant-teacher recruitment exam) | sign-up with a 30-day free trial (admin-configurable), a profile with an optional encouragement notebook (สมุดกำลังใจ) and 15 teaching majors (`major-01`–`major-15`; major-15 ประถมศึกษา split from major-07), Home with a study calendar pre-filled with the official dates, ภาค ก, ข and ค (including expanded CAT01/CAT03/CAT04/CAT05 + Part C `c-sjt` syllabus), lesson cards with a short 5-question try-out (ลองทำ), practice sets with answers always viewable afterwards, active-recall flashcards (`/kru/flashcards`), the full mock exam (สอบชุดเต็ม, 60% pass line, per-subject pass lines in Sprint 1) with a celebration on a pass, progress analysis overall or per ภาค, practice history, mistake notebook (`#44`), daily plan & strict Bangkok streak (`#46`), handwriting on the whole lesson page on iPad, A4 lesson printing (plain or highlighted), printable question papers with a 2B-pencil answer sheet for every practice set, About, FAQ and Contact pages, privacy and terms pages (PDPA), download my data and delete my account | PRs #16, #23, and #28–#43 merged; Sprint 1 (`#44`–`#50` + hardening); Wave 2 adds private R2 question bank (`KRU_CONTENT_R2`), 14 majors, `CAT03`/`CAT04`/`CAT05`/`c-sjt` syllabus, `refRule`/`trapNote` review fields, flashcards, and Drive importer CLI (bundled 4 sets remain as fallback) |
| **ก.พ. ภาค ก** (the civil-service general-knowledge exam) | guest onboarding, a learning path, practice lessons, a timed mock exam and results | first free version (v1), live on dev and staging (production redirects to `/kru`) |

Work in progress:

- **Look:** the "Honey & Cocoa" UI kit (honey yellow, cocoa brown and cream, with a sky-blue accent for selection only; Space Grotesk headings and Sarabun body text) is in `apps/app/src/components/bee/`, with a dev-only preview at `/kru/ui-kit` (excluded from production web exports). Merged via PR #16 and updated with new bee illustrations (PR #24/#43).
- **Admin:** the staff studio built with the [Loopo](https://github.com/mygogocash/Loopo) dashboard kit on top of Payload CMS is merged ([PR #23](https://github.com/mygogocash/beeready/pull/23)). See [ADMIN.md](ADMIN.md).
- **Sprint 1 (`#44`–`#50` + hardening):** mistake notebook (`#44`), per-subject pass lines (`#45`), daily plan & strict Bangkok streak (`#46`), email verification & password reset with Resend (`#47`), LINE sign-in (`#48`), Stripe one-time pass checkout UI on `/kru/plans` (`#49`), 2-device session limit & active devices (`#50`), plus security, CI, and observability fixes.
- **Wave 2 (question bank & syllabus expansion):** private R2 question bank (`KRU_CONTENT_R2` serving `kru/live/manifest.json`, `kru/live/tracks/<id>.json`, and `kru/live/flashcards.json` with cached fallback to the 4 bundled sets), 15 teaching majors (`major-01`–`major-15` / `MAJOR_01`–`MAJOR_15`) via `profile.majorId`, expanded syllabus (`CAT01`, `CAT03` alongside legacy `a-teacher-*`, `CAT04`, `CAT05`, Part C `c-sjt`), public `difficulty` vs answer-only `refRule`/`trapNote` review fields, `/kru/flashcards`, `GET /api/kru/catalog`, `GET /api/kru/flashcards`, and the Drive Golden Seed importer CLI (`scripts/import-drive-qbank.ts`).
- **Still pending:** live Stripe keys & production launch (`PRODUCTION.md`), real LINE/Google OAuth credentials, and creating/seeding the remote `beeready-kru-content-{dev,staging,prod}` R2 buckets from Drive files.

What was built for v1, the tests, the measurements and the known gaps are in [REPORT.md](REPORT.md).

## Documents

| File | What it covers |
|---|---|
| [README.md](README.md) | this overview: status, stack, environments, running and deploying |
| [REPORT.md](REPORT.md) | build reports: what was built, tests, measurements, known gaps and owner decisions |
| [ADMIN.md](ADMIN.md) | the content admin: roles, review and publish flow, deploys, sign-in |
| [CONTRIBUTING.md](CONTRIBUTING.md) | how code lands: pull requests, CI, CodeRabbit, auto-merge, CD and secrets |
| [LICENSE](LICENSE) | the proprietary license |

## Stack

Everything runs on Cloudflare, in a Bun monorepo:

| Path | What it is |
|---|---|
| `apps/app` | the learner app: Expo Router (web export), React Native and NativeWind |
| `apps/worker` | the API and host: a Hono Worker, Better Auth on D1 (Drizzle), SQLite Durable Objects for each learner's progress |
| `apps/admin` | the content admin: Payload CMS on Next.js via OpenNext, with an editor, reviewer and publish flow, behind Cloudflare Access ([ADMIN.md](ADMIN.md)) |
| `packages/shared` | scoring, streak, readiness, timer and ครูผู้ช่วย logic, with unit tests |
| `content/` | source question packs and sample content for the app |
| `e2e/` | the Playwright smoke test |

It is planned to run as a LINE MINI App later.

### Admin sign-in

The deployed admin is behind Cloudflare Access. Staff with a `gogocash.co` or `formulal.cc` email sign in with Microsoft 365 (formulal.cc), Google Workspace (gogocash.co), a passkey, or a one-time code by email. The admin then checks its own roles (admin, editor, reviewer); see [ADMIN.md](ADMIN.md).

## Environments

| Mode | App | Admin |
|---|---|---|
| dev | https://beeready-dev.myinternal.workers.dev/ | https://beeready-admin-dev.myinternal.workers.dev/ (Cloudflare Access) |
| staging | https://beeready-staging.myinternal.workers.dev/ | none |
| production | https://beeready.ing/ (`www.beeready.ing` `301` redirects here) | none |

### Domains and email

Production runs on `https://beeready.ing/` (with `www.beeready.ing` issuing a `301` redirect to `https://beeready.ing`). `dev` and `staging` stay on `workers.dev`.

| Mode | Address | Status |
| --- | --- | --- |
| production | https://beeready.ing/ | active (`www.beeready.ing` `301` → `https://beeready.ing`) |
| staging | https://beeready-staging.myinternal.workers.dev/ | active |
| dev | https://beeready-dev.myinternal.workers.dev/ | active |

- Email (password reset and notices, through Resend; sign-up verification is off since 2026-12-24 and comes back only with the secret `EMAIL_VERIFICATION=on`) sends from `noreply@formulal.cc`. The `formulal.cc` domain is verified in Resend (region Tokyo, `ap-northeast-1`), and a send-only key for that domain is set as the `RESEND_API_KEY` secret on `beeready-dev` and `beeready-staging` (undeclared in `cloudflare.config.ts`, so deploys keep it; pair with `EMAIL_VERIFY_SINCE` for unverified-account cleanup). The sending code is integrated in `apps/worker/src/kru/mail.ts` and `apps/worker/src/auth.ts`.
- The public contact address is `info@formulal.cc`, the same mailbox as in [LICENSE](LICENSE). Staff Access sign-in also allows `gogocash.co` and `formulal.cc` emails.
- Production Custom Domains use the `beeready.ing` zone, active in the same Cloudflare account as the Workers (see `ACCOUNT_ID` in `apps/worker/cloudflare.config.ts`).
- Moving a mode to its new address, in this order:
  1. Attach the hostname to that mode's Worker as a Custom Domain (Cloudflare: Workers > the Worker > Settings > Domains & Routes) and check that `https://<host>/api/health` answers. Changing the URLs first would leave the new host unavailable while POSTs from the old host fail the origin check.
  2. Change its `url` in `apps/worker/cloudflare.config.ts` (it becomes `BETTER_AUTH_URL`, which the origin check also uses), the URLs in `.github/workflows/deploy-app.yml`, the LINE and Google callback URLs (`/api/auth/callback/line`, `/api/auth/callback/google`), the links under "Environments" above, and the web addresses in `REPORT.md`.
  3. The `workers.dev` address stays on (`workersDev: true`) for health checks, but from then on sign-in works only on the new host, because the origin check compares against `BETTER_AUTH_URL`. It is not redirected. Turn it off with `workersDev: false` once nothing uses it.
  4. Guest progress does not move: the guest session cookie belongs to the old host, so a guest on the new host starts fresh, and the old guest is deleted by the 90-day inactive-guest clean-up. On dev and staging this only affects test accounts and is accepted. Production starts on the new host, so it is not affected.

## Run it locally

```sh
bun install
bun run build                                        # Expo static web export (apps/app/dist)
cd apps/worker && cp .dev.vars.example .dev.vars     # fill in (the Google pair is optional)
bun run db:migrate:local && bun run dev              # http://localhost:8787 (Worker + app + API)
```

## Tests

- `bun run typecheck` checks every workspace.
- `bun run packs:check` verifies `apps/app/public/packs` matches `content/packs` with no answer fields.
- `bun run qbank:fixture` generates and verifies a self-contained synthetic R2 question-bank fixture (`scripts/import-drive-qbank.ts --fixture --verify`, no Drive files needed).
- `cd packages/shared && bun run test` runs the shared unit tests (pass `CI=true` after `bun run build` to require and scan `apps/app/dist`, including `refRule`/`trapNote` leak checks).
- `cd apps/worker && bun run test` runs the API tests on workerd (local D1 and Durable Objects).
- `cd apps/admin && bun run test` runs the admin tests (Payload on a temporary local D1).
- `bunx playwright test` runs the E2E smoke tests against `localhost:8787`. Set `BASE_URL=` to run against a live URL.

## Private R2 question bank (Wave 2)

The ครูผู้ช่วย live question bank lives in a **private R2 bucket** bound as `KRU_CONTENT_R2` (`beeready-kru-content-dev`, `beeready-kru-content-staging`, `beeready-kru-content-prod`). Answer keys never go to static browser assets: the Worker reads shards server-side, caches them briefly in memory, strips answer-only fields (`answerIndex`, `explanation`, `refRule`, `trapNote`), and exposes only public `difficulty` (1–5) before submission.

- **Object layout (`kru/live/`):**
  - `kru/live/manifest.json` — track summaries, merged set definitions, version, totals, flashcard count
  - `kru/live/tracks/<id>.json` — keyed question shards (including `refRule`/`trapNote` for post-submit review)
  - `kru/live/flashcards.json` — active-recall flashcards served via `GET /api/kru/flashcards` and `/kru/flashcards`
- **Fallback:** if the bucket is unbound, empty, or fails schema validation (`isKruR2Manifest` / `isKruR2TrackShard`), the Worker falls back gracefully to the 4 bundled sets.
- **API & profile fields:** `GET /api/kru/catalog` returns the merged catalog (`source: 'r2' | 'bundled'`); `GET /api/kru/flashcards` serves filtered flashcards; `PUT /api/kru/profile` persists optional `profile.majorId` (`major-01`–`major-15`, matching `MAJOR_01`–`MAJOR_15`).
- **Syllabus:** `KRU_CATALOG` retains all legacy `a-teacher-*` topic IDs and the 4 bundled sets while adding `CAT01` (`a-analysis-inequalities`, `a-analysis-tables`, `a-analysis-logic`), `CAT03` (`a-teacher-admin`, `a-teacher-governance`, `a-teacher-procedure`, `a-teacher-conduct`), `CAT04` (`b-teaching-curriculum`, `b-teaching-psychology`, `b-teaching-assessment`, `b-law-education`), `CAT05` + 15 majors (`b-major-stem`, `b-major-humanities`, `b-major-early`, `b-major-01`–`b-major-15`), and Part C SJT (`c-sjt`: `c-sjt-ethics`, `c-sjt-demo`).
- **Drive Golden Seed importer CLI (`scripts/import-drive-qbank.ts`):**
  ```sh
  bun run qbank:fixture                                   # synthetic CI fixture + lessons + --verify
  bun run scripts/import-drive-qbank.ts \
    --source <golden_2400.jsonl> \
    --flashcards <flashcards.jsonl> \
    --lessons <rag_curriculum_chunks.jsonl> \
    --engine <engine_600m.py> \
    --major-count 100 --seed 42 \
    --out .cache/kru-r2 --verify                          # verify locally (.cache/ is gitignored)
  bun run scripts/import-drive-qbank.ts --seed-local      # local R2 seeding commands/flow
  ```
  Remote uploads are **manual and explicit** (never automatic in CI). First create the bucket if needed, then run the importer with `--upload --bucket`:
  ```sh
  bunx cf r2 buckets create --name beeready-kru-content-dev --location-hint apac --mode dev
  bun run scripts/import-drive-qbank.ts \
    --source <golden_2400.jsonl> --flashcards <flashcards.jsonl> \
    --lessons <rag_curriculum_chunks.jsonl> \
    --engine <engine_600m.py> --major-count 100 --seed 42 \
    --verify --upload --bucket beeready-kru-content-dev --confirm-remote-upload
  ```
  Structured lessons (`kru/live/lessons/<lessonId>.json`) replace raw PDFs with fast, maintainable JSON (`LessonDoc`) across PreStudy, Textbook, and Visual Atlas tiers. Use `--export-admin-lessons <dir>` or `KRU_LESSONS_DIR=../../.cache/kru-r2/lessons bun run import:kru` in `apps/admin` to load them into Payload Admin Studio for ongoing editing.

## Deploy

AI tutor ("อธิบายเพิ่ม" / "ยกตัวอย่าง"): off until the owner creates the AI Gateway `beeready` and sets the Worker secret `ANTHROPIC_API_KEY`. See [TUTOR.md](TUTOR.md).

### Official LINE MINI App setup (#58, GoGo Provider)

Created under the verified **GoGo Provider** (`GOGO HOLDING (Thailand) Limited Partnership`, ID `2004537359`) in the [LINE Developers Console](https://developers.line.biz/console/) (never commit secrets to this repo):

- **Official LINE MINI App (`BeeReady`, Region: Thailand, Scopes: `openid, profile`, Size: `full`):**
  - **Developing:** Channel ID `2013293537` · LIFF ID `2013293537-UlFHmsCn` · Endpoint `https://beeready-dev.myinternal.workers.dev/kru/`
  - **Reviewing:** Channel ID `2013293538` · LIFF ID `2013293538-xNLJMJZF` · Endpoint `https://beeready-staging.myinternal.workers.dev/kru/`
  - **Published:** Channel ID `2013293539` · LIFF ID `2013293539-SBdHVPy1` · Endpoint `https://beeready.ing/`
- **Linked LINE Official Account:** **`@614mmwyf`** (`BeeReady`, Messaging API Channel ID `2013293616`, Add friend option `On (normal)`).
- **LINE notifications (ready, OFF until one secret is set):** the Worker already sends exam-date, trial and slip notices to learners who signed in with LINE, as a message from the OA above (`apps/worker/src/notices.ts`, `sendLine`). The only step left: in the LINE Developers Console open the Messaging API channel `2013293616` > Messaging API tab > issue a **long-lived channel access token**, then `cd apps/worker && bunx cf workers secrets update LINE_MESSAGING_TOKEN` for each mode (no redeploy needed). Until then LINE sends are skipped and the LINE switch is hidden in the app's notification settings; inbox, push and email work without it. The OA must stay in the same provider as LINE Login (the user IDs only match inside one provider), and the learner must have added the OA as a friend (LINE refuses the rest, which is ignored).
- **Public LIFF IDs** are wired in `LIFF_ID_BY_HOST` in `apps/app/src/lib/config.ts` (`window.__BEE_CONFIG__ = { liffId }` can still override at runtime). Inside LINE, `openExternalUrl()` and `<LiffBrowserFallback />` use `liff.openWindow({ url, external: true })` to jump to the system browser for checkout/downloads.
- **LINE OAuth credentials (still OFF until secret is set out-of-band):**
  - Setting `LINE_CHANNEL_SECRET` alone does **not** enable LINE OAuth. To enable a deployed mode (`dev`, `staging`, `prod`), set `LINE_CHANNEL_SECRET` via `cf workers secrets update`, replace `MODES.<mode>.lineChannelId` (`REPLACE_WITH_LINE_CHANNEL_ID`) in `apps/worker/cloudflare.config.ts` with that mode's channel ID (`2013293537`, `2013293538`, or `2013293539`), and deploy (replacing the placeholder attaches the required `LINE_CHANNEL_SECRET` Worker binding).
  - **Local dev:** put both `LINE_CHANNEL_ID` and `LINE_CHANNEL_SECRET` in `apps/worker/.dev.vars` (never in git).
  - `GET /api/features` reports `"line": true` only when both `LINE_CHANNEL_ID` (non-placeholder) and `LINE_CHANNEL_SECRET` are set.
- **LINE MINI App Review prerequisites:**
  - Privacy Policy URL: `https://beeready.ing/kru/privacy` (Formula L Co., Ltd., operated under GoGo Provider)
  - Terms of Use URL: `https://beeready.ing/kru/terms`
  - Verified GoGo Provider identity in LINE Developers Console
  - Payment flow note: web/LINE checkout uses Stripe or Direct PromptPay; `<LiffBrowserFallback />` opens the external browser when needed inside LINE's webview.

Provision a mode with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`). Day-to-day deploys go through GitHub Actions (below). A deploy to dev by hand bypasses the dev release gate, so run CI on `main` by hand afterwards ([CONTRIBUTING.md](CONTRIBUTING.md), "CD").

## Contributing and CI/CD

Code lands through a pull request to `main`: CI must pass and CodeRabbit must approve, then the PR is squash-merged (auto-merge is used, so a clean PR merges itself). After that, dev deploys itself through GitHub Actions; staging deploys only on demand. [CONTRIBUTING.md](CONTRIBUTING.md) describes the flow, the checks, the deploys, and the GitHub secrets and who manages them.

## Payments (Stripe)

BeeReady sells two **one-time passes** (no auto-renew, no subscription): **month** (30 days, default 45 THB) and **year** (365 days, default 245 THB, shown as a cut from 540; "under 1 baht a day"). Prices are **flat and admin-configurable** via `/settings` in the admin studio (pushed to `PUT /api/admin/kru-settings`). Checkout is Stripe hosted Checkout in `mode: payment` with inline `price_data` (THB), so there are no Stripe products or prices to create. Card and PromptPay are both offered: turn PromptPay on in the Stripe Dashboard (Settings, Payment methods; it needs THB), the code never passes `payment_method_types`. The price is always computed on the server from the active `pricing` setting; `pass_sale` records anonymous sales (no user id, so deleting an account keeps sales history intact). A pass is granted by the webhook (`apps/worker/src/billing.ts`) only for a paid `payment` session in THB; PromptPay pays later, so `checkout.session.async_payment_succeeded` grants it too. Passes stack (a new one starts when the last one ends); the Stripe session id is the pass id, so a resent event does nothing. Prices on `/account` and `/kru/plans` come from `GET /api/billing/status`.

Billing is **off** (`/api/billing/*` answers 503, status says `enabled: false`) until two Worker secrets exist:

| Secret | What |
| --- | --- |
| `STRIPE_SECRET_KEY` | A restricted key (`rk_...`) from a **sandbox** first: Checkout Sessions write; nothing else |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` of the endpoint `https://<host>/api/billing/webhook`, subscribed to `checkout.session.completed` and `checkout.session.async_payment_succeeded` |

Set them like the other undeclared secrets (`cf workers secrets update`); locally put them in `apps/worker/.dev.vars`. Never commit keys: this repo is public. Test with Stripe's test cards (e.g. `4242 4242 4242 4242`) in a sandbox. Stripe, not BeeReady, holds the buyer's email and payment record (no Stripe customer is created, so account deletion has nothing to erase there). Refunds are manual in the Dashboard; a paid session for an account that no longer exists is logged for a manual refund.

**Access limits.** `PAYWALL` (a text binding, `"off"` by default in every config) turns enforcement on when set to `"on"`. While off, everyone has full access. When on, a learner without a pass or free period gets 10 questions a day (Bangkok day; the placement quiz is not counted), no full mock exams (`POST /api/attempts` answers 402 `locked` / `daily_limit`) and no analysis numbers. Order of entitlement: pass, then promo or trial, then the free tier. `GET /api/access` tells the app which applies. Known gap: the one-by-one practice feedback (`/api/check`) is not counted against the daily limit.

**If billing is down:** nothing renews on its own, so there is nothing to cancel; passes already bought keep working. Webhook events Stripe could not deliver are retried by Stripe, and can be resent from the Dashboard (a resent event is harmless).

## Launch promo, free round and QR tracking

By default `PROMO_SPOTS` is `0` (no launch-promo spots), so new accounts start with a **30-day** no-card trial (admin-configurable via the `promo` setting). When `PROMO_SPOTS > 0`, the first `PROMO_SPOTS` accounts get full access free for `PROMO_DAYS` (default `60`) days from sign-up before falling back to the 30-day trial. It starts by itself on the first signed-in visit (`GET /api/promo` or `/api/access`), there is no button. Both defaults are text bindings in `apps/worker/cloudflare.config.ts`; `GET /api/promo` returns the live remaining count. Put `?ref=<tag>` on any link or QR code (for example `https://beeready.ing/?ref=poster1`): the app keeps the first tag it sees and stores it with the claim. Sign-ups per source: `SELECT ref, kind, COUNT(*) FROM promo_claim GROUP BY ref, kind` (run with `cf d1 execute`).

**Free round (`/free`).** One permanent link or QR code, no sign-in: **10 questions that renew daily** at Bangkok midnight (`ROUND_QUESTIONS = 10`, `ROUND_EPOCH` and `ROUND_MS = 86_400_000` in `apps/worker/src/free-round.ts`), a countdown, the previous round, then a sign-up button. The questions come from the practice pool by a seeded shuffle, so every visitor sees the same ten. The visitor answers the whole set and submits to the server (`POST /api/free-round/grade`, rate-limited per IP); the key never reaches the browser early, and grading returns right/wrong without explanations (signing up unlocks explanations). Use `?ref=<tag>` per channel (for example `/free?ref=fbgroup1`); the tag follows the visitor into sign-up.

## Analytics and privacy (PDPA)

- **Cloudflare Web Analytics** is a cookieless beacon. It loads only on hosts that have a site token in `WEB_ANALYTICS_TOKEN_BY_HOST` (`apps/app/src/lib/config.ts`). The token is a public site token, and a blank one means no beacon. The same build serves dev and staging, so the token is chosen by hostname.
- **PostHog** loads only after "ยอมรับทั้งหมด" in the consent banner, or later in ฉัน → ความเป็นส่วนตัว. Its key and host come from the Worker (`POSTHOG_KEY` and `POSTHOG_HOST`, per mode in `apps/worker/cloudflare.config.ts`, or `.dev.vars` locally) through `/api/features`. The key is a public `phc_…` project key; with no key, PostHog is off. Session replay masks all text and inputs.
  - The person ID is a salted hash from `/api/analytics/id`, never the account ID, email or name. It stays the same when a guest links Google.
  - Events are typed in `packages/shared/src/analytics.ts`; use `track()` from `apps/app/src/lib/analytics.ts`.
- `/privacy` and `/terms` are Thai **drafts that need legal review**. The text in `[brackets]` is for the owner to fill in.

## Maintenance mode

With the Worker secret `MAINTENANCE` set to `true`, app pages answer with a Thai "ปิดปรับปรุงชั่วคราว" page (HTTP 503, `Retry-After: 600`) and `/api/*` answers `{"error":"maintenance","retryAfter":600}` (503). `/api/health` keeps working and reports `"maintenance": true`. Static files (the app bundle, packs, icons) are still served. Learners' progress is kept, and the daily guest clean-up is skipped while maintenance is on, because guests cannot renew their session then. The first clean-up afterwards uses the usual 90-day cutoff, so a guest who could only come back during the outage, on their last days, can be deleted then: keep maintenance short. The hourly purge of already-deleted accounts still runs.

Switch it without a redeploy (each command makes a new version of the running Worker with only that secret changed; `cf deploy` keeps it):

```sh
cd apps/worker
bunx cf workers secrets update MAINTENANCE --text true --worker beeready-dev --mode dev    # on
bunx cf workers secrets delete MAINTENANCE --worker beeready-dev --mode dev                # off
curl -s https://beeready-dev.myinternal.workers.dev/api/health                             # "maintenance":true|false
```

Use `--worker beeready-staging --mode staging` for staging. Only `true` (any case) turns it on; any other value, or no secret, means off. Locally, put `MAINTENANCE=true` in `apps/worker/.dev.vars` and restart `bun run dev`.

## License

Copyright © 2026 Formula L (FORMULA L CO., LTD.). All rights reserved.

BeeReady is proprietary software, not open source. The code and content are visible here for reference only: copying, editing, or any commercial or personal use needs written permission from Formula L. See [LICENSE](LICENSE). To ask for permission, email info@formulal.cc.
