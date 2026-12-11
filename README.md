# BeeReady

Exam practice for Thai government job exams (ก.พ. ภาค ก), as a LINE MINI App on Cloudflare.

This repository currently holds the **spike**: an Expo Router web build running as a LIFF app, with LINE sign-in through Better Auth, served by one Cloudflare Worker. Findings, measurements and the go/no-go are in [REPORT.md](REPORT.md).

```sh
bun install
bun run --filter @beeready/app export:web
cd apps/worker && cp .dev.vars.example .dev.vars && bun run db:migrate:local && bun run dev
```

Deploy with the cf CLI (after `bunx cf auth login`): `cd apps/worker && ./scripts/provision.sh dev` (or `staging`). Day to day: `bun run deploy:dev`, `bun run deploy:staging`, `bun run tail:dev`.
