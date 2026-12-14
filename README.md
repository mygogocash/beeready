# BeeReady 🐝

**BeeReady** is a phone- and iPad-friendly web app that helps people prepare for Thai government exams. Learners study a topic, try questions on it, then read the answer explanations (เฉลย), and a dashboard tracks their progress. Practice also works on its own, for people who have already learned the material. The UI is in Thai.

BeeReady is made by Formula L (บริษัท ฟอร์มูลา แอล จำกัด / FORMULA L CO., LTD.). It is proprietary; see [License](#license).

## Status (2026-12-13)

| Exam | What it has | Status |
|---|---|---|
| **ครูผู้ช่วย** (the assistant-teacher recruitment exam) | sign-up with a 7-day free trial, a profile with an optional encouragement notebook (สมุดกำลังใจ), Home with a study calendar pre-filled with the official dates, ภาค ก, ข and ค, lesson cards with a short 5-question try-out (ลองทำ), practice sets with answers always viewable afterwards, the full mock exam (สอบชุดเต็ม, 60% pass line) with a celebration on a pass, progress analysis overall or per ภาค, practice history, handwriting on the whole lesson page on iPad, About, FAQ and Contact pages, privacy and terms pages (PDPA), download my data and delete my account | built, in review ([PR #16](https://github.com/mygogocash/beeready/pull/16)); sample content only |
| **ก.พ. ภาค ก** (the civil-service general-knowledge exam) | guest onboarding, a learning path, practice lessons, a timed mock exam and results | first free version (v1), live on dev and staging |

Work in progress:

- **Look:** the "Honey & Cocoa" UI kit (honey yellow, cocoa brown and cream, with a sky-blue accent for selection only; Space Grotesk headings and Sarabun body text) is in `apps/app/src/components/bee/`, with a preview at `/kru/ui-kit`. It ships with PR #16. A set of bee sticker artwork for the screens is in [PR #24](https://github.com/mygogocash/beeready/pull/24).
- **Admin:** a new staff studio built with the [Loopo](https://github.com/mygogocash/Loopo) dashboard kit, on top of the existing Payload CMS, is in [PR #23](https://github.com/mygogocash/beeready/pull/23). See [ADMIN.md](ADMIN.md).
- **Not built yet:** email verification and password reset (the Resend sender is ready, see below), payments, LINE sign-in, production, and the real question bank (ภาค ข and ค content follows ภาค ก).

What was built for v1, the tests, the measurements and the known gaps are in [REPORT.md](REPORT.md). The earlier spike report is kept there as an appendix.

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

- Email (verification and password reset, through Resend) will send from `noreply@formulal.cc`. The `formulal.cc` domain is verified in Resend (region Tokyo, `ap-northeast-1`), and a send-only key for that domain is set as the `RESEND_API_KEY` secret on `beeready-dev` and `beeready-staging` (undeclared in `cloudflare.config.ts`, so deploys keep it). The sending code is not built yet: the Worker has no Resend integration or email callbacks in `apps/worker/src/auth.ts`.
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
- `cd packages/shared && bunx vitest run` runs the unit tests.
- `cd apps/worker && bunx vitest run` runs the API tests on workerd.
- `bunx playwright test` runs the smoke test against localhost:8787. Set `BASE_URL=` to run it against a live URL.

## Deploy

Provision a mode with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`). Day-to-day deploys go through GitHub Actions (below). A deploy to dev by hand bypasses the dev release gate, so run CI on `main` by hand afterwards ([CONTRIBUTING.md](CONTRIBUTING.md), "CD").

## Contributing and CI/CD

Code lands through a pull request to `main`: CI must pass and CodeRabbit must approve, then the PR is squash-merged (auto-merge is used, so a clean PR merges itself). After that, dev deploys itself through GitHub Actions; staging deploys only on demand. [CONTRIBUTING.md](CONTRIBUTING.md) describes the flow, the checks, the deploys, and the GitHub secrets and who manages them.

## Payments (Stripe)

Subscriptions use Stripe hosted Checkout (monthly or yearly plan, 7-day trial with a card on file), the Stripe customer portal for cancel / card / invoices, and a webhook in the Worker (`apps/worker/src/billing.ts`). Entitlement is read from the `billing` table, which only the webhook writes, from a subscription it just retrieved from Stripe. Billing is **off** (`/api/billing/*` answers 503, `/api/billing/status` says `enabled: false`) until all four Worker secrets exist:

| Secret | What |
| --- | --- |
| `STRIPE_SECRET_KEY` | A restricted key (`rk_...`) from a **sandbox** first: Checkout Sessions, Customers, Subscriptions, Customer portal write, Prices read; nothing else |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` of the endpoint `https://<host>/api/billing/webhook` |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | `price_...` IDs of the two recurring THB prices |

Set them like the other undeclared secrets (`cf workers secrets update`); locally put them in `apps/worker/.dev.vars`. Webhook events to subscribe: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Never commit keys: this repo is public. Account deletion cancels a live subscription first and stops if Stripe cannot be reached. Card testing: use Stripe's test cards (e.g. `4242 4242 4242 4242`) in a sandbox. PromptPay cannot be used for recurring subscriptions, so plans are card-only.

**If billing is down (maintenance, or a lost secret):** Stripe keeps renewing subscriptions while the Worker is unreachable. To cancel a learner who asks, cancel their subscription in the Stripe Dashboard (Customers, then the subscription); issue a refund separately only if one is owed. After recovery, do not blindly resend every failed webhook event: first open each affected customer in the Dashboard and check that they have one live subscription (cancel any duplicate), then resend the failed events for that customer one at a time and confirm the plan shown in the app matches Stripe.

## Launch promo and QR tracking

The first `PROMO_SPOTS` (1,000) accounts to press "รับสิทธิ์" get full access free for `PROMO_DAYS` (60) days, no card. After that the same button gives a 7-day no-card trial ("พลาดแล้ว? ยังทดลองฟรี 7 วันได้เลย"). Both are set as text bindings in `apps/worker/cloudflare.config.ts`; `GET /api/promo` returns the live "เหลืออีก X ที่" count. Put `?ref=<tag>` on any link or QR code (for example `https://beeready.formulal.cc/?ref=poster1`): the app keeps the first tag it sees and stores it with the claim. Sign-ups per source: `SELECT ref, kind, COUNT(*) FROM promo_claim GROUP BY ref, kind` (run with `cf d1 execute`). Access is recorded in `promo_claim`; nothing enforces it yet because the app has no paywall.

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
