# BeeReady

Exam practice for the Thai civil-service exam (ก.พ. ภาค ก): a phone-first web app on Cloudflare, built with Expo Router (web), NativeWind, a Hono Worker, Better Auth on D1 and one Durable Object per user. It is planned to run as a LINE MINI App later.

This is the **first free version (v1)**: guest-first, with onboarding, a learning path, practice lessons, a timed mock exam and results, using original sample questions. What was built, the tests, the measurements and the known gaps are in [REPORT.md](REPORT.md). The earlier spike report is kept there as an appendix.

- dev: https://beeready-dev.myinternal.workers.dev/
- staging: https://beeready-staging.myinternal.workers.dev/

```sh
bun install
bun run build                                        # Expo static web export (apps/app/dist)
cd apps/worker && cp .dev.vars.example .dev.vars     # fill in (the Google pair is optional)
bun run db:migrate:local && bun run content:seed && bun run dev              # http://localhost:8787 (Worker + app + API)
```

Tests:
- `bun run typecheck` checks every workspace.
- `cd packages/shared && bunx vitest run` runs the unit tests.
- `cd apps/worker && bunx vitest run` runs the API tests on workerd.
- `bunx playwright test` runs the smoke test against localhost:8787. Set `BASE_URL=` to run it against a live URL.

Provision a mode with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`). Its first step checks the mode's content bucket with the same signed-in session, so that login needs read access to R2 in the GoGoCash account; with `CLOUDFLARE_API_TOKEN` set (Workers R2 Storage Read), the check uses the token instead, as CI does. Day-to-day deploys go through GitHub Actions (below). A deploy to dev by hand bypasses the dev release gate, so run CI on `main` by hand afterwards ([CONTRIBUTING.md](CONTRIBUTING.md), "CD").

## Question bank

The app Worker loads each environment's catalog and keyed packs from a private R2 bucket. It serves only the public catalog and redacted packs under `/packs/`. The repository holds a synthetic fixture for local development and CI. `bun run packs:check` checks its generated content and the public pack format.

The owner creates and seeds `beeready-content-dev` and `beeready-content-staging` using the admin's published questions. See [ADMIN.md](ADMIN.md#content-bucket) for the bindings, release command, and migration order. App deployment checks that the chosen bucket contains a complete release before updating the Worker.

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
