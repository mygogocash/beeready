# BeeReady question admin

The admin uses Payload's official Cloudflare template with pinned stable Payload 3, Next.js, D1, R2, and OpenNext packages. Its Worker is `beeready-admin-dev`; no staging or production mode is configured. Next.js is pinned to 15.4.11, a version allowed by Payload's peer range; Next.js 16 caused server errors on unauthenticated first-run routes.

## Local development

1. From the repository root, run `bun install`.
2. Create `apps/admin/.env.local` with a random 32+ character `PAYLOAD_SECRET`. Do not commit this file.
3. Keep `apps/admin/wrangler.jsonc` pointed at the dedicated admin D1 and R2 bindings, then run `bun run --filter @beeready/admin dev` (port 3001).
4. Create the first account through Payload's first-run screen. It asks only for an email and a password: the first account is always an admin. Then add the other users in the Users collection and give each one a role (see "Roles").

Import the sample questions with `bun run --filter @beeready/admin import:packs`. It reads the catalog (`apps/app/public/packs/catalog.v1.json`) and each subject's source pack, `content/packs/<exam>/<subject>.v<N>.json`: a `KeyedPack` (`packages/shared`) with the answer key (`answerIndex`, `explanation`). The questions start as drafts. Mock-exam packs are not imported; the admin manages subject packs only.

`GET /api/export` needs a signed-in admin (401 when not signed in, 403 for other roles). It writes nothing: it returns, as JSON, the next version of each subject pack whose published questions changed (a `KeyedPack` with its target path under `content/packs`), and the packs that did not change. `?subject=<id>` limits it to one subject.

## Roles

Every user has one role. `admin`, `editor` and `reviewer` can sign in to the panel; a user with any other or no role cannot, and gets no access to any collection.

- **admin:** manages users and their roles, and the catalog collections (exams, subjects, topics). Writes and edits drafts, sends them for review, publishes or sends back questions in review, unpublishes (published → draft), deletes questions and media, and is the only role allowed to use `GET /api/export`.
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

Question content can be changed only while the question is a draft; for reviewers and for questions in review or published, the content fields are read-only. Imported sample questions have no author, so any reviewer or admin may publish them after review.

Users: only an admin creates, edits or deletes other users, and only an admin sets or changes a role (field-level access on create and update). A user can change their own name and password, never their own role. The first user is always made an admin by a hook, whatever the first-run form sends; the first-run form does not show the role field. The last admin cannot lose the admin role or be deleted.

`apps/admin/test/roles.test.ts` checks all of this through Payload's local API (`overrideAccess: false`, one user per role) on a temporary local D1 built from the real migrations. Migration `20261211_124452_roles` adds `users.name` and `questions.createdBy`, and rebuilds the (empty on dev) `users` table, because the role column becomes nullable once the field is hidden on the first-run screen. A user stored without a role cannot sign in to the panel.

## Publish to the app

An editor sends a question for review; a reviewer (or an admin) other than its author publishes it (see "Roles"). The answer key never goes to `apps/app/public/packs`: the browser downloads those files, and since main's hardening (REPORT.md, "Hardening") they carry no answers. The admin writes the source packs in `content/packs`, and `bun run packs` builds the public copies from them.

1. Run `bun run --filter @beeready/admin export:packs`. It reads the published questions from the D1 that `payload.config.ts` connects to (the local Wrangler D1 unless `NODE_ENV=production`). For every subject whose published questions differ from its current source pack, it:
   - writes the next version, `content/packs/<exam>/<subject>.v<N+1>.json`, as a `KeyedPack` with the same pack `id`, `examId`, `title` and question order (new questions last), and removes `.v<N>.json`;
   - points the subject's `pack` in `catalog.v1.json` at the new file and bumps the catalog `version`;
   - replaces the old file name in the files that import source packs by name: `apps/worker/src/content.ts`, `apps/worker/test/helpers.ts` and `apps/admin/src/lib/source-packs.ts`;
   - runs `bun run packs`, which rewrites `apps/app/public/packs` from `content/packs` without answers and removes the old public version.

   A subject whose questions did not change keeps its version. The export writes nothing if a published question fails validation (stem, at least two choices, exactly one correct, an explanation), uses a topic of another subject, or if a question that the catalog's units or placement quiz use is not published.
2. Review the diff, then run `bun run packs:check`, `bun run typecheck` and the tests (`packages/shared`, `apps/worker`, `apps/admin`). If you edit `content/packs` by hand instead, run `bun run packs` yourself afterwards.
3. Commit, and redeploy the app Worker (`cd apps/worker && ./scripts/provision.sh dev`, or `staging`). It bundles the new answer key and serves the rebuilt public packs. Users get the new questions after that deploy.

`apps/admin/test/export.test.ts` runs the export and the real `scripts/build-packs.ts` on a copy of the pack folders. It checks that the export writes nothing under `apps/app/public/packs` except the catalog, and that after `bun run packs` no public pack has an answer field or the explanation text. `bun run packs:check` and the answer-key tests in `packages/shared` and `apps/worker` guard the committed packs.

## Dev deployment

GitHub Actions runs these steps on `main` whenever `apps/admin/`, `packages/shared/` or `content/` change ([CONTRIBUTING.md](CONTRIBUTING.md), "CD"). The manual steps below are still valid.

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

## Runtime D1 migration fix

The first deployed Worker returned a Payload error during `/api/users/init` because the Payload migration command had run against Wrangler's local D1 simulator. The Wrangler D1 binding had the correct `D1` name and database ID, but lacked `"remote": true`; `getPlatformProxy` therefore did not connect the migration CLI to Cloudflare's remote database. The live tail showed the failed user query, while remote `sqlite_master` and `payload_migrations` confirmed the schema was absent. `PAYLOAD_SECRET` was present and the Worker binding pointed to the expected admin D1.

The D1 binding now has `"remote": true`, `migrate:dev` explicitly runs Payload migrations in production mode, and `deploy:dev` runs migrations before building and deploying. The migration was applied remotely and verified in `payload_migrations`; `PAYLOAD_SECRET` is configured on the Worker.

The first live tail showed `TypeError: Cannot read properties of undefined (reading 'id')` on unauthenticated Payload admin pages. The initial Next.js 16.5.1 build also hit a Payload server component error on first-run routes; Next.js is now pinned to the Payload-supported stable 15.4.11 release.

The current Worker deployment is behind Cloudflare Access. Do not alter the account-wide Access policy as part of admin deployment.

## Payload adapter lifecycle fix

The live tail on version `1fd65955` showed Payload's D1 `findOne` failing inside the admin root's first-user check with `Cannot read properties of undefined (reading 'id')`. The `/api/export` handler called `payload.destroy()` in `finally`; `getPayload()` returns the process-wide cached instance, and `destroy()` cleared that instance's `db.tables` schema. The next request then failed resolving the users table. The handler now leaves the shared Payload instance alive. The smoke checks `/api/users/init` both before and after `/api/export` so this regression is covered.

For Access-protected dev smoke runs, the ignored, mode-600 `apps/admin/.env.access-smoke` file may define `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`. `smoke:admin` reads those values without printing them and sends them as Cloudflare Access request headers; it stops with a clear error if the file or variables are missing. It reads `initialized` from `/api/users/init`, then opens `/admin/login` and `/admin/create-first-user` in headless Chromium at 1280×800 and 390×844, and checks error text and the browser console. The first-user page is checked according to `initialized`:
- `false` (no user yet): it shows the email/password/confirm-password fields and no role field;
- `true` (the owner created the first admin on 2026-12-12): it leads to the login form.

Finally, it confirms that `initialized` does not change, before and after `/api/export`, and that the unauthenticated export returns 401. It never submits a form or creates an account.
