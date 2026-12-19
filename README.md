# BeeReady 🐝

**BeeReady** is a phone- and iPad-friendly web app that helps people prepare for Thai government exams. Learners study a topic, try questions on it, then read the answer explanations (เฉลย), and a dashboard tracks their progress. Practice also works on its own, for people who have already learned the material. The UI is in Thai.

BeeReady is made by Formula L (บริษัท ฟอร์มูลา แอล จำกัด / FORMULA L CO., LTD.). It is proprietary; see [License](#license).

## Status (2026-12-19)

| Exam | What it has | Status |
|---|---|---|
| **ครูผู้ช่วย** (the assistant-teacher recruitment exam) | sign-up with a 30-day free trial (admin-configurable), a profile with an optional encouragement notebook (สมุดกำลังใจ), Home with a study calendar pre-filled with the official dates, ภาค ก, ข and ค, lesson cards with a short 5-question try-out (ลองทำ), practice sets with answers always viewable afterwards, the full mock exam (สอบชุดเต็ม, 60% pass line, per-subject pass lines in Sprint 1) with a celebration on a pass, progress analysis overall or per ภาค, practice history, mistake notebook (`#44`), daily plan & strict Bangkok streak (`#46`), handwriting on the whole lesson page on iPad, A4 lesson printing, About, FAQ and Contact pages, privacy and terms pages (PDPA), download my data and delete my account | PRs #16, #23, and #28–#43 merged (bee illustrations in #24/#43); Sprint 1 covers `#44`–`#50` + security hardening; sample content only |
| **ก.พ. ภาค ก** (the civil-service general-knowledge exam) | guest onboarding, a learning path, practice lessons, a timed mock exam and results | first free version (v1), live on dev and staging (production redirects to `/kru`) |

Work in progress:

- **Look:** the "Honey & Cocoa" UI kit (honey yellow, cocoa brown and cream, with a sky-blue accent for selection only; Space Grotesk headings and Sarabun body text) is in `apps/app/src/components/bee/`, with a dev-only preview at `/kru/ui-kit` (excluded from production web exports). Merged via PR #16 and updated with new bee illustrations (PR #24/#43).
- **Admin:** the staff studio built with the [Loopo](https://github.com/mygogocash/Loopo) dashboard kit on top of Payload CMS is merged ([PR #23](https://github.com/mygogocash/beeready/pull/23)). See [ADMIN.md](ADMIN.md).
- **Sprint 1 (`#44`–`#50` + hardening):** mistake notebook (`#44`), per-subject pass lines (`#45`), daily plan & strict Bangkok streak (`#46`), email verification & password reset with Resend (`#47`), LINE sign-in (`#48`), Stripe one-time pass checkout UI on `/kru/plans` (`#49`), 2-device session limit & active devices (`#50`), plus security, CI, and observability fixes.
- **Still pending:** live Stripe keys & production launch (`PRODUCTION.md`), real LINE/Google OAuth credentials, and the full real question bank (ภาค ข and ค content follows ภาค ก).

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
| dev | https://beeready-dev.myinternal.workers.dev/ (https://dev.beeready.formulal.cc/ is attached but not usable yet, see below) | https://beeready-admin-dev.myinternal.workers.dev/ (Cloudflare Access) |
| staging | https://beeready-staging.myinternal.workers.dev/ (https://staging.beeready.formulal.cc/ is attached but not usable yet, see below) | none |
| production | planned at https://beeready.formulal.cc/ | none |

There is no public production site yet. Until each mode moves to its new host (below), use the `workers.dev` addresses: on the `*.beeready.formulal.cc` hosts the Worker refuses sign-in, including the automatic guest sign-in, so the app cannot start a session and practice does not work there.

### Planned domains and email

Decided by the owner on 2026-12-13: BeeReady lives under the `formulal.cc` domain (no separate domain is bought).

| Mode | Planned address | Today |
| --- | --- | --- |
| production | https://beeready.formulal.cc/ | not created yet |
| staging | https://staging.beeready.formulal.cc/ | attached and serving; sign-in still uses the `workers.dev` address above |
| dev | https://dev.beeready.formulal.cc/ | attached and serving; sign-in still uses the `workers.dev` address above |

- Email (verification and password reset, through Resend) sends from `noreply@formulal.cc`. The `formulal.cc` domain is verified in Resend (region Tokyo, `ap-northeast-1`), and a send-only key for that domain is set as the `RESEND_API_KEY` secret on `beeready-dev` and `beeready-staging` (undeclared in `cloudflare.config.ts`, so deploys keep it; pair with `EMAIL_VERIFY_SINCE` for unverified-account cleanup). The sending code is integrated in `apps/worker/src/kru/mail.ts` and `apps/worker/src/auth.ts`.
- The public contact address is `info@formulal.cc`, the same mailbox as in [LICENSE](LICENSE).
- A Worker Custom Domain needs the `formulal.cc` zone to be active in the same Cloudflare account as the Workers (see `ACCOUNT_ID` in `apps/worker/cloudflare.config.ts`).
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
- `cd packages/shared && bun run test` runs the shared unit tests (pass `CI=true` after `bun run build` to require and scan `apps/app/dist`).
- `cd apps/worker && bun run test` runs the API tests on workerd (local D1 and Durable Objects).
- `cd apps/admin && bun run test` runs the admin tests (Payload on a temporary local D1).
- `bunx playwright test` runs the E2E smoke tests against `localhost:8787`. Set `BASE_URL=` to run against a live URL.

## Deploy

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

By default `PROMO_SPOTS` is `0` (no launch-promo spots), so new accounts start with a **30-day** no-card trial (admin-configurable via the `promo` setting). When `PROMO_SPOTS > 0`, the first `PROMO_SPOTS` accounts get full access free for `PROMO_DAYS` (default `60`) days from sign-up before falling back to the 30-day trial. It starts by itself on the first signed-in visit (`GET /api/promo` or `/api/access`), there is no button. Both defaults are text bindings in `apps/worker/cloudflare.config.ts`; `GET /api/promo` returns the live remaining count. Put `?ref=<tag>` on any link or QR code (for example `https://beeready.formulal.cc/?ref=poster1`): the app keeps the first tag it sees and stores it with the claim. Sign-ups per source: `SELECT ref, kind, COUNT(*) FROM promo_claim GROUP BY ref, kind` (run with `cf d1 execute`).

**Free round (`/free`).** One permanent link or QR code, no sign-in: **10 questions that renew daily** at Bangkok midnight (`ROUND_QUESTIONS = 10`, `ROUND_EPOCH` and `ROUND_MS = 86_400_000` in `apps/worker/src/free-round.ts`), a countdown, the previous round, then a sign-up button. The questions come from the practice pool by a seeded shuffle, so every visitor sees the same ten. The visitor answers the whole set and submits to the server (`POST /api/free-round/grade`, rate-limited per IP); the key never reaches the browser early, and grading returns right/wrong without explanations (signing up unlocks explanations). Use `?ref=<tag>` per channel (for example `/free?ref=fbgroup1`); the tag follows the visitor into sign-up.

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
