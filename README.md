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

Deploy with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`).

## Contributing and CI/CD

Code lands through a pull request to `main`. CI must pass and ladykirsah must approve, and then the PR is squash-merged. After that, dev deploys itself through GitHub Actions; staging deploys only on demand. [CONTRIBUTING.md](CONTRIBUTING.md) describes the flow, the checks, the deploys, and the GitHub secrets and who manages them.
