# BeeReady 🐝

**BeeReady** is a phone- and iPad-friendly web app that helps people prepare for Thai government exams. Learners study a topic, try questions on it, then read the answer explanations (เฉลย), and a dashboard tracks their progress. The UI is in Thai.

| Exam | Status |
|---|---|
| **ครูผู้ช่วย** (the assistant-teacher recruitment exam): ภาค ก, ข and ค, lessons, practice sets, a full mock exam (สอบชุดเต็ม), a study calendar and progress analysis | in development |
| **ก.พ. ภาค ก** (the civil-service general-knowledge exam): onboarding, a learning path, practice lessons, a timed mock exam and results | first free version (v1), live on dev |

What was built for v1, the tests, the measurements and the known gaps are in [REPORT.md](REPORT.md). The earlier spike report is kept there as an appendix.

## Stack

Everything runs on Cloudflare, in a Bun monorepo:

| Path | What it is |
|---|---|
| `apps/app` | the learner app: Expo Router (web export), React Native and NativeWind |
| `apps/worker` | the API and host: a Hono Worker, Better Auth on D1 (Drizzle), one SQLite Durable Object per learner for progress |
| `apps/admin` | the content admin: Payload CMS on Next.js via OpenNext, with an editor, reviewer and publish flow ([ADMIN.md](ADMIN.md)) |
| `packages/shared` | scoring, streak, readiness and timer logic, with unit tests |
| `content/` | source question packs for the app |
| `e2e/` | the Playwright smoke test |

It is planned to run as a LINE MINI App later.

## Environments

- dev: https://beeready-dev.myinternal.workers.dev/
- staging: https://beeready-staging.myinternal.workers.dev/

There is no public production site yet.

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

Code lands through a pull request to `main`: CI must pass and CodeRabbit must approve, then the PR is squash-merged. After that, dev deploys itself through GitHub Actions; staging deploys only on demand. [CONTRIBUTING.md](CONTRIBUTING.md) describes the flow, the checks, the deploys, and the GitHub secrets and who manages them.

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

Copyright © 2026 Formula L. All rights reserved.

BeeReady is proprietary software, not open source. The code and content are visible here for reference only: copying, editing, or any commercial or personal use needs written permission from Formula L. See [LICENSE](LICENSE). To ask for permission, email info@formulal.cc.
