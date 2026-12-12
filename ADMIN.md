# BeeReady question admin

The admin uses Payload's official Cloudflare template with pinned stable Payload 3, Next.js, D1, R2, and OpenNext packages. Its Worker is `beeready-admin-dev`; no staging or production mode is configured. Next.js is pinned to 16.5.1, which is supported by Payload 3.96.0 and OpenNext 1.20.20. The dev and build scripts select Webpack to keep the admin's existing module resolution configuration.

## Local development

1. From the repository root, run `bun install`.
2. Create `apps/admin/.env.local` with a random 32+ character `PAYLOAD_SECRET`. Do not commit this file.
3. Keep `apps/admin/wrangler.jsonc` pointed at the dedicated admin D1 and R2 bindings, then run `bun run --filter @beeready/admin dev` (port 3001).
4. Create the first account through Payload's first-run screen. It asks only for an email and a password: the first account is always an admin. Then add the other users in the Users collection and give each one a role (see "Roles").

Run `bun run --filter @beeready/admin import:packs` to import the synthetic fixture into local D1. It creates the exam structure and 100 clearly fake questions with the same IDs as the initial release. The import leaves existing records intact.

`GET /api/export` returns a private JSON snapshot of currently published CMS questions in the initial catalog structure, including the unchanged packs. It applies the catalog's checks but not the first release's (below), so it also previews a bank whose original questions were edited or replaced. Sign in as a Payload admin before opening it. Adding `?subject=<id>` filters the returned packs for inspection. For a private local seed, save the **complete** response outside the checkout with permissions restricted to your account and pass its absolute path to `bun run content:seed /absolute/path/to/private-export.json`.

## Roles

Every user has one role. `admin`, `editor` and `reviewer` can sign in to the panel; a user with any other or no role cannot, and gets no access to any collection.

- **admin:** manages users and their roles, and the catalog collections (exams, subjects, topics). Writes and edits drafts, sends them for review, publishes or sends back questions in review, unpublishes (published → draft), deletes questions and media, and is the only role allowed to preview or release packs through `/api/export`.
- **editor:** writes questions, edits them only while they are drafts, and sends drafts for review. Uploads media. Reads the catalog. Sees only their own user account.
- **reviewer:** publishes (approves) a question in review or sends it back to draft. Cannot write or change question content, and cannot touch drafts or published questions. Reads the catalog. Sees only their own user account.

Question status moves:

| Move | Who |
|---|---|
| new question | admin, editor (it starts as a draft; a new question cannot be published) |
| draft → in-review | admin, editor (needs an explanation and exactly one correct choice) |
| in-review → published | admin, reviewer, but **never the question's author** (`createdBy`, set from the signed-in user) |
| in-review → draft (send back) | admin, reviewer |
| published → draft (unpublish) | admin |
| anything else (draft → published, published → in-review) | nobody |

Question content can be changed only while the question is a draft; for reviewers and for questions in review or published, the content fields are read-only. Imported questions have no author, so any reviewer or admin may publish them again after an admin unpublishes one to revise it. Only `import:packs` creates a question as published: it passes a flag through Payload's local API `context`, which no request can set, and the flag is ignored for a signed-in user.

Users: only an admin creates, edits or deletes other users, and only an admin sets or changes a role (field-level access on create and update). A user can change their own name and password, never their own role. The first user is always made an admin by a hook, whatever the first-run form sends; the first-run form does not show the role field. The last admin cannot lose the admin role or be deleted.

`apps/admin/test/roles.test.ts` checks all of this through Payload's local API (`overrideAccess: false`, one user per role) on a temporary local D1 built from the real migrations. Migration `20261211_124452_roles` adds `users.name` and `questions.createdBy`, and rebuilds the (empty on dev) `users` table, because the role column becomes nullable once the field is hidden on the first-run screen. A user stored without a role cannot sign in to the panel.

## Publish to the app

A reviewer or admin approves each question in Payload. A Payload admin then releases the published questions to a chosen environment. From the signed-in admin page, run this in the browser console:

```js
const response = await fetch('/api/export?mode=dev', { method: 'POST' });
console.log(response.status, await response.json());
```

Use `mode=staging` for staging. The response includes the active catalog version, changed pack paths, and question count. A repeated release with identical published questions keeps the current version. The publisher checks catalog references, answer fields, and mock counts, then writes immutable keyed and public copies. It advances the live pointer after all writes succeed; the pointer also lists every completed release, and the app serves only those, so what an interrupted or conflicting release wrote stays unreachable. Browser sessions that started before a release keep using their version. New page loads pick up the current catalog within about a minute.

The first release of a bucket is catalog v2, the version browsers used before the move: saved mock exams resume on it and clients from before the move are scored with it. The publisher therefore accepts it only when every pack is byte for byte the original release (`INITIAL_RELEASE_SHA256` in `apps/admin/src/lib/source-packs.ts`); same IDs, order and counts are not enough, because a saved mock keeps the positions of its answers. Each attempt is rebuilt from the questions published at that moment, so a retry after an interrupted first release cannot release a question that was edited or unpublished meanwhile. If the response names a pack that differs from the original release, restore those questions in the CMS as they were imported, release v2, and then release the edits: they become a later version.

## Content bucket

Momo creates two private buckets in the GoGoCash account:

| Bucket | App Worker binding | Admin Worker binding |
| --- | --- | --- |
| `beeready-content-dev` | `beeready-dev` → `CONTENT` | `beeready-admin-dev` → `CONTENT_DEV` |
| `beeready-content-staging` | `beeready-staging` → `CONTENT` | `beeready-admin-dev` → `CONTENT_STAGING` |

Keep R2 public access and public custom domains disabled. The bindings are already in the Worker configs and bind on deploy. Keep **Workers R2 Storage Read** on the GitHub deploy token for both environments. The preflight uses it to read and validate the active version. The publisher writes through the admin Worker's R2 bindings, so the deploy token needs no new write permission. Preserve `catalog/v*.json` and the versioned packs in `keyed/` and `public/` so saved attempts can finish and old results still display.

### One-time migration

1. Create both buckets before GitHub deploys the merged admin. Once the PR lands, confirm the admin deploy has finished. An app deploy trying to use an empty bucket fails preflight before changing the Worker, which keeps the existing app live.
2. Sign in to the deployed admin and run the publish command above with `mode=dev`. Confirm the response reports catalog version 2 and 100 questions. This seeds the original packs, byte for byte, for legacy attempts and saved mock exams.
3. In GitHub Actions, run **CI** on `main` to deploy the app with the seeded bucket. Confirm the app smoke checks pass. Before the first staging deploy, publish with `mode=staging` and then run **Deploy staging**.
4. Git history still contains the earlier question bank. Decide separately whether to rewrite history.

### Rolling back the app

Once a release other than v2 has been live, do not roll the app Worker back to a version from before this move. That Worker ignores `catalogVersion` and scores every set against its bundled v2 key, so a queued set from a newer release could be scored wrongly or rejected and dropped by the app, and bringing the new Worker back does not replay it. Roll back only to a Worker version that reads the content bucket; it honours every released version. To withdraw content, release a corrected version from the admin instead.

## Dev deployment

GitHub Actions runs these steps on `main` whenever `apps/admin/`, `packages/shared/` or `content/` change, and again after a release that was not verified ([CONTRIBUTING.md](CONTRIBUTING.md), "CD"). Use the manual steps below only when Actions cannot deploy, and not while a CI deploy is running. Afterwards, run CI on `main` by hand (Actions > CI > Run workflow), so that the dev release record matches what is live.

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

`migrate:dev` reaches the remote D1 through Wrangler's remote proxy, which goes through the Access-protected `beeready-admin-dev.myinternal.workers.dev` host. In a non-interactive shell it then stops with "no Access Service Token credentials were found". Set `CLOUDFLARE_ACCESS_CLIENT_ID` and `CLOUDFLARE_ACCESS_CLIENT_SECRET` for that run; the service token in `apps/admin/.env.access-smoke` works, without printing it:

```sh
cd apps/admin
( set -a; eval "$(grep -E '^CF_ACCESS_CLIENT_(ID|SECRET)=' .env.access-smoke | sed 's/^CF_/CLOUDFLARE_/')"; set +a; bun run deploy:dev )
bun run smoke:admin
```

Payload requires the Workers Paid plan for this bundle. Do not upgrade the account; stop if Cloudflare rejects the bundle size or reports any paid account change. The deployed dev admin is <https://beeready-admin-dev.myinternal.workers.dev/admin>. The owner creates the first admin account on the first-run screen; no account was created during deployment. Version `5f6b7ee4` (2026-12-11) is the first with the `content/packs` export; `smoke:admin` passed on it.

The initial 100 published questions were imported into the deployed D1 on 2026-12-12. The one-time migration above reads that D1 through the authenticated admin Worker.

## Runtime D1 migration fix

The first deployed Worker returned a Payload error during `/api/users/init` because the Payload migration command had run against Wrangler's local D1 simulator. The Wrangler D1 binding had the correct `D1` name and database ID, but lacked `"remote": true`; `getPlatformProxy` therefore did not connect the migration CLI to Cloudflare's remote database. The live tail showed the failed user query, while remote `sqlite_master` and `payload_migrations` confirmed the schema was absent. `PAYLOAD_SECRET` was present and the Worker binding pointed to the expected admin D1.

The D1 binding now has `"remote": true`, `migrate:dev` explicitly runs Payload migrations in production mode, and `deploy:dev` runs migrations before building and deploying. The migration was applied remotely and verified in `payload_migrations`; `PAYLOAD_SECRET` is configured on the Worker.

The first live tail showed `TypeError: Cannot read properties of undefined (reading 'id')` on unauthenticated Payload admin pages. The project temporarily pinned Next.js 15.4.11 after a server component error on the first-run routes. The build now uses local bindings when Next.js evaluates the route configuration. The deployed Worker gets its bindings from OpenNext at runtime, and the production Payload CLI still connects to remote bindings for migrations.

The current Worker deployment is behind Cloudflare Access. Do not alter the account-wide Access policy as part of admin deployment.

## Payload adapter lifecycle fix

The live tail on version `1fd65955` showed Payload's D1 `findOne` failing inside the admin root's first-user check with `Cannot read properties of undefined (reading 'id')`. The `/api/export` handler called `payload.destroy()` in `finally`; `getPayload()` returns the process-wide cached instance, and `destroy()` cleared that instance's `db.tables` schema. The next request then failed resolving the users table. The handler now leaves the shared Payload instance alive. The smoke checks `/api/users/init` both before and after `/api/export` so this regression is covered.

For Access-protected dev smoke runs, the ignored, mode-600 `apps/admin/.env.access-smoke` file may define `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`. `smoke:admin` reads those values without printing them and sends them as Cloudflare Access request headers; it stops with a clear error if the file or variables are missing. It opens `/admin/login`, `/admin/create-first-user` and `/admin` in headless Chromium at 1280×800 and 390×844. Before the first admin exists it checks the first-user email/password/confirm-password fields and that the form offers no role field; after, that the first-user page and the dashboard send a visitor who is not signed in to the login. On every page it checks error text, the browser console, that no image is broken, and that nothing is requested from another host. It then confirms that `initialized` did not change and the unauthenticated export 401. It never submits a form or creates an account.

For a local preview with a migrated local D1, run `ADMIN_BASE_URL=http://127.0.0.1:8788 bun run --filter @beeready/admin smoke:admin`, using the port of your preview. Loopback URLs use no Cloudflare Access credentials.

## First-user form fix: password hashing on Workers

On version `d08e6d5e` the first-run form failed with Payload's "Something went wrong." and no user was stored (`/api/users/init` stayed `initialized: false`). Payload 3.96 hashes passwords with PBKDF2 at 600,000 iterations by default, and the deployed Workers runtime refuses more than 100,000: `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported (requested 600000).` Payload turns that into an `InvalidConfiguration` error (500) while hashing, before the insert, so nothing was written. Local `wrangler dev` and Node accept any count, so every local check passed; a probe Worker run with `wrangler dev --remote` reproduced the refusal on Cloudflare's edge.

The fix is `auth.passwordHashIterations: 100000` (`apps/admin/src/auth.ts`, used by `payload.config.ts` and the test configs), the value Payload documents for Cloudflare Workers. Stored hashes made with the other count are still verified and are rehashed on the next successful login.

Coverage:

- `test/first-user.test.ts` posts to `/api/users/first-register` through Payload's REST handler on a temporary local D1 built by the migrations, with Node's PBKDF2 held to the Workers limit (`test/local-payload.ts`). With 600,000 iterations it returns the same "Something went wrong." and stores nothing; with the fix the user is created as an admin even when the request says `editor`, the response's cookie and token both resolve to that admin on `/api/users/me`, the stored hash starts `pbkdf2-sha256-100k-v1:`, the password signs in again, and a second first-register gets 403. `test/roles.test.ts` runs under the same limit.
- `bun run --filter @beeready/admin smoke:first-user:local` (after `bunx opennextjs-cloudflare build`) runs the built Worker under `wrangler dev` with a throwaway D1 in a temp directory: no account, no remote bindings, so it cannot touch the deployed admin. It submits `/api/users/first-register`, then the `/admin/create-first-user` form in headless Chromium, each on a fresh database, and checks that the browser lands signed in on `/admin` as the only user, an admin, whose stored hash uses 100,000 iterations.

Workers observability is on in `wrangler.jsonc` (`"observability": { "enabled": true }`), so the deployed admin's errors appear in Workers Logs.

Version `52b0e415` (2026-12-12, branch `fix/admin-first-user`) is the first deployed with the fix and with observability; `smoke:admin` passed on it with `initialized: false`. No account was created.

Never test the first-user flow on the deployed admin: the first user becomes the only admin, and the last admin cannot be deleted. The owner creates that account.

## Dashboard avatar

The account avatar at the top right of the dashboard showed a broken image with the text "yas". Payload's default `admin.avatar` is `'gravatar'`: an `<img>` from `https://www.gravatar.com/avatar/<md5 of the email>`, whose alt text Payload hard-codes as "yas". The owner's network DNS (192.168.0.1) answers `NXDOMAIN` for `www.gravatar.com` (a public resolver returns its address), so the image never loaded. It was not CSP (the admin sends none), Cloudflare Access (the image is on another host) or a missing asset. The admin now uses `admin.avatar: 'default'`, Payload's built-in account icon (an inline SVG): no third-party request, and no hash of a user's email sent to Gravatar. `smoke:first-user:local` signs in a throwaway local admin and checks that the dashboard shows the built-in icon, has no broken image and requests nothing from another host; with `'gravatar'` it fails.
