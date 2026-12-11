# BeeReady question admin

The admin uses Payload's official Cloudflare template with pinned stable Payload 3, Next.js, D1, R2, and OpenNext packages. Its Worker is `beeready-admin-dev`; no staging or production mode is configured. Next.js is pinned to 15.4.11, a version allowed by Payload's peer range; Next.js 16 caused server errors on unauthenticated first-run routes.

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

`migrate:dev` runs Payload migrations against the configured remote D1. `deploy:dev` builds with `bunx opennextjs-cloudflare` and uploads the resulting OpenNext Worker with `bunx wrangler deploy`. OpenNext's deploy wrapper tries to open a remote runtime proxy, which cannot authenticate when the Worker is protected by Cloudflare Access; direct Wrangler deployment avoids that proxy and uses the same generated Worker/config. The Worker needs a `PAYLOAD_SECRET`; set it once if provisioning a fresh environment without exposing its value:

```sh
openssl rand -hex 32 | bunx wrangler secret put PAYLOAD_SECRET --config apps/admin/wrangler.jsonc
```

Payload requires the Workers Paid plan for this bundle. Do not upgrade the account; stop if Cloudflare rejects the bundle size or reports any paid account change. The deployed dev admin is <https://beeready-admin-dev.myinternal.workers.dev/admin>. The owner creates the first admin account on the first-run screen; no account was created during deployment.

## Runtime D1 migration fix

The first deployed Worker returned a Payload error during `/api/users/init` because the Payload migration command had run against Wrangler's local D1 simulator. The Wrangler D1 binding had the correct `D1` name and database ID, but lacked `"remote": true`; `getPlatformProxy` therefore did not connect the migration CLI to Cloudflare's remote database. The live tail showed the failed user query, while remote `sqlite_master` and `payload_migrations` confirmed the schema was absent. `PAYLOAD_SECRET` was present and the Worker binding pointed to the expected admin D1.

The D1 binding now has `"remote": true`, `migrate:dev` explicitly runs Payload migrations in production mode, and `deploy:dev` runs migrations before building and deploying. The migration was applied remotely and verified in `payload_migrations`; `PAYLOAD_SECRET` is configured on the Worker.

The next live tail showed `TypeError: Cannot read properties of undefined (reading 'id')` on unauthenticated Payload admin pages. The production OpenNext build was using Next.js 16.5.1, which triggered a Payload App Router server component failure for `/admin` and the first-user page. Pinning Next.js to Payload-supported 15.4.11 fixes this compatibility issue.

The current Worker deployment is behind Cloudflare Access. Unauthenticated requests from this environment receive a 302 Access login challenge before reaching Payload, so the live headless smoke cannot verify the admin form, initialization response, or Payload's `/api/export` 401 until the owner provides an authenticated test context or permits an appropriate smoke environment. Do not alter the account-wide Access policy as part of admin deployment.

Run the production smoke checks with `bun run --filter @beeready/admin smoke:admin`. Install the headless browser once with `bunx playwright install chromium` if Playwright reports that its Chromium executable is missing. The smoke visits `/admin` in a real headless browser, checks the first-user form and `initialized: false`, then verifies `/api/export` returns 401 without a login; it never creates an account.
