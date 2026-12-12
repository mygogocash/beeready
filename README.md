# BeeReady

Exam practice for the Thai civil-service exam (ก.พ. ภาค ก): a phone-first web app on Cloudflare, built with Expo Router (web), NativeWind, a Hono Worker, Better Auth on D1 and one Durable Object per user. It is planned to run as a LINE MINI App later.

This is the **first free version (v1)**: guest-first, with onboarding, a learning path, practice lessons, a timed mock exam and results, using original sample questions. What was built, the tests, the measurements and the known gaps are in [REPORT.md](REPORT.md). The earlier spike report is kept there as an appendix.

- dev: https://beeready-dev.myinternal.workers.dev/
- staging: https://beeready-staging.myinternal.workers.dev/

```sh
bun install
bun run build                                        # Expo static web export (apps/app/dist)
cd apps/worker && cp .dev.vars.example .dev.vars     # fill in (the Google pair is optional)
bun run db:migrate:local && bun run dev              # http://localhost:8787 (Worker + app + API)
```

Tests:
- `bun run typecheck` checks every workspace.
- `cd packages/shared && bunx vitest run` runs the unit tests.
- `cd apps/worker && bunx vitest run` runs the API tests on workerd.
- `bunx playwright test` runs the smoke test against localhost:8787. Set `BASE_URL=` to run it against a live URL.

Provision a mode with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`). Day-to-day deploys go through GitHub Actions (below). A deploy to dev by hand bypasses the dev release gate, so run CI on `main` by hand afterwards ([CONTRIBUTING.md](CONTRIBUTING.md), "CD").

## Contributing and CI/CD

Code lands through a pull request to `main`: CI must pass and CodeRabbit must approve, then the PR is squash-merged. After that, dev deploys itself through GitHub Actions; staging deploys only on demand. [CONTRIBUTING.md](CONTRIBUTING.md) describes the flow, the checks, the deploys, and the GitHub secrets and who manages them.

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
