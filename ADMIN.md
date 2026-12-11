# BeeReady question admin

The admin is based on Payload's official Cloudflare D1/R2 template, adapted to pinned stable Payload packages and Bun. Its worker is configured as `beeready-admin-dev`; no staging or production mode is defined.

## Local development

1. From the repository root, run `bun install`.
2. Create `apps/admin/.env.local` with `PAYLOAD_SECRET` (a random 32+ character value). Do not commit it.
3. Configure local Cloudflare D1 and R2 bindings for `apps/admin/cloudflare.config.ts`, then run `bun run --filter @beeready/admin dev` (port 3001).
4. The first account is created using Payload's first-run screen. Add subsequent users in the Users collection and assign `admin`, `editor`, or `reviewer`.

Import existing sample questions with `bun run --filter @beeready/admin import:packs`. Export currently published questions with `bun run --filter @beeready/admin export:packs`; `GET /api/export` returns versioned QuestionPack JSON.

## Publish to the app

Reviewers or admins publish questions after an editor submits them for review. Run the export script, review and commit the generated versioned JSON pack(s) and catalog reference under `apps/app/public/packs`, then redeploy the app with `bun run app:export` and the normal dev app deployment command. A content update reaches users when the app assets are redeployed; packs use the existing cache behavior.

## Dev deployment

The Worker uses its own D1 database, R2 bucket, and `PAYLOAD_SECRET`. Create the dedicated `beeready-admin-dev` D1 database and R2 bucket and bind them before running `bun run --filter @beeready/admin deploy:dev`. Do not reuse the app's D1. Payload requires the Workers Paid plan for this bundle. The deployment script does not create resources or change plans.

## Deployment status

The dedicated D1 database and R2 bucket have been created. Deployment is currently blocked: `bunx cf build --mode dev` reports, “OpenNext builds are not supported by cf. To use cf, migrate this project to vinext.” No Worker was deployed and no admin URL is available. Keep the Payload Cloudflare template on OpenNext only if the deploy path is explicitly allowed to use its Wrangler adapter; otherwise migrate the Next.js adapter to vinext before deploying with cf.
