# BeeReady question admin

The admin uses Payload's official Cloudflare template with the pinned stable Payload 3, D1, R2, and OpenNext packages. Its Worker is `beeready-admin-dev`; no staging or production mode is configured.

## Local development

1. From the repository root, run `bun install`.
2. Create `apps/admin/.env.local` with a random 32+ character `PAYLOAD_SECRET`. Do not commit this file.
3. Keep `apps/admin/wrangler.jsonc` pointed at the dedicated admin D1 and R2 bindings, then run `bun run --filter @beeready/admin dev` (port 3001).
4. Create the first account through Payload's first-run screen. Add later users in the Users collection and assign `admin`, `editor`, or `reviewer`.

Import sample questions with `bun run --filter @beeready/admin import:packs`. Export published questions with `bun run --filter @beeready/admin export:packs`; `GET /api/export` returns versioned QuestionPack JSON and requires an authenticated reviewer or admin.

## Publish to the app

A reviewer or admin publishes a question after an editor submits it for review. Run the export script, review and commit the generated versioned JSON pack(s) and catalog reference under `apps/app/public/packs`, then redeploy the app with `bun run app:export` and the normal dev app deployment command. The updated questions reach users when the app assets are redeployed.

## Dev deployment

The admin is the exception to BeeReady's `cf` deployment flow. `cf` 1.1 reports that OpenNext builds are unsupported and directs users to migrate to vinext; this project keeps Payload's official OpenNext Cloudflare path, so deploy this Worker with OpenNext's Wrangler adapter. The rest of BeeReady continues to use `cf`.

The dedicated D1 database and R2 bucket are `beeready-admin-dev`; the Wrangler config includes the GoGoCash account ID and D1 ID. To migrate and deploy:

```sh
bun install
bun run --filter @beeready/admin migrate:dev
bun run --filter @beeready/admin deploy:dev
```

`migrate:dev` runs Payload migrations against the configured remote D1. `deploy:dev` builds with `bunx opennextjs-cloudflare` and deploys through its Wrangler integration. The Worker needs a `PAYLOAD_SECRET`; set it once if provisioning a fresh environment without exposing its value:

```sh
openssl rand -hex 32 | bunx wrangler secret put PAYLOAD_SECRET --config apps/admin/wrangler.jsonc
```

Payload requires the Workers Paid plan for this bundle. Do not upgrade the account; stop if Cloudflare rejects the bundle size or reports any paid account change. The deployed dev admin is <https://beeready-admin-dev.myinternal.workers.dev/admin>. The owner creates the first admin account on the first-run screen; no account was created during deployment.
