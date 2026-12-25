# BeeReady question admin

The admin uses Payload's official Cloudflare template with pinned stable Payload 3, Next.js, D1, R2, and OpenNext packages. Its Worker is `beeready-admin-dev`; no staging or production mode is configured. Next.js is pinned to 16.5.1, which is supported by Payload 3.96.0 and OpenNext 1.20.20. The dev and build scripts select Webpack to keep the admin's existing module resolution configuration.

## Local development

1. From the repository root, run `bun install`.
2. Create `apps/admin/.env.local` with a random 32+ character `PAYLOAD_SECRET`. Do not commit this file.
3. Keep `apps/admin/wrangler.jsonc` pointed at the dedicated admin D1 and R2 bindings, then run `bun run --filter @beeready/admin dev` (port 3001).
4. Create the first account through Payload's first-run screen. It asks only for an email and a password: the first account is always an admin. Then add the other users in the Users collection and give each one a role (see "Roles").

Import the questions the app ships with `bun run --filter @beeready/admin import:packs` (local D1), or `import:packs:dev` for the deployed admin's D1 (with the Access service token env, as for `deploy:dev`). It reads the catalog (`apps/app/public/packs/catalog.v1.json`) and every pack it names in `content/packs/<exam>/`: each subject's practice pack and each mock exam's pack, a `KeyedPack` (`packages/shared`) with the answer key (`answerIndex`, `explanation`). It creates the exams, subjects and topics, and every question with its id, in pack order, as **published** with no author: the app already serves them. A mock-exam question keeps its mock in the question's **Mock exam** field (empty for practice questions), so an export writes it back to the mock's pack. The import is idempotent: a record whose id is already in the CMS is never changed, so a second run creates nothing; a record that differs from the packs (an edit made in the CMS) is listed and left as it is. It never reads or writes users.

`export:packs --preview` (or `export:packs:preview:dev` for the deployed D1) writes nothing: it checks that the published questions rebuild every catalog pack in `content/packs` byte for byte, that `apps/app/public/packs` has no answer field, and that `bun run packs --check` passes, and exits 1 otherwise.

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

Question content can be changed only while the question is a draft; for reviewers and for questions in review or published, the content fields are read-only. Imported questions have no author, so any reviewer or admin may publish them again after an admin unpublishes one to revise it. Only `import:packs` creates a question as published: it passes a flag through Payload's local API `context`, which no request can set, and the flag is ignored for a signed-in user.

Users: only an admin creates, edits or deletes other users, and only an admin sets or changes a role (field-level access on create and update). A user can change their own name and password, never their own role. The first user is always made an admin by a hook, whatever the first-run form sends; the first-run form does not show the role field. The last admin cannot lose the admin role or be deleted.

`apps/admin/test/roles.test.ts` checks all of this through Payload's local API (`overrideAccess: false`, one user per role) on a temporary local D1 built from the real migrations. Migration `20261211_124452_roles` adds `users.name` and `questions.createdBy`, and rebuilds the (empty on dev) `users` table, because the role column becomes nullable once the field is hidden on the first-run screen. A user stored without a role cannot sign in to the panel.

## Studio (the admin UI)

Staff use the **studio**, a custom admin UI built with the [Loopo](https://github.com/mygogocash/Loopo) dashboard kit (MIT, React + Tailwind CSS v4, Geist): `/` (overview), `/questions`, `/questions/new`, `/questions/<id>`, `/review`, `/catalog`, `/media`, `/users` (admins), `/export` (admins), `/account` and `/sign-in`. Payload's own panel stays at `/admin` as a fallback until the studio covers every task.

The studio is only a UI. Payload stays the database and the rules: every read and write goes through Payload's Local API with the signed-in user and `overrideAccess: false` (`src/studio/server.ts`), so the roles, field access and hooks above apply exactly as they do to the REST API. Sign-in, sign-out and the first admin use Payload's REST endpoints (`/api/users/login`, `/logout`, `/first-register`), which set the httpOnly session cookie and apply the lockout; media uploads go to `POST /api/media`, so the raster-only checks run on the bytes. The status buttons mirror the collection hook (`src/studio/questions.ts`), and the hook still decides.

- Kit files: `src/studio/ui/` (copied from Loopo commit 191a4bc; demo-only components left out; BeeReady icons added in `icons.tsx`) and the tokens `src/studio/loopo.css` and `theme.css` (Thai fallback fonts added). Studio components are in `src/studio/components/`, server actions in `src/studio/actions/`.
- Tailwind runs only for the `(studio)` route group (`postcss.config.mjs`, `src/app/(studio)/studio.css`); Payload's precompiled admin CSS is untouched.
- The question stem is Lexical rich text; the studio edits it as text, one paragraph per line, with `**bold**` for key terms (`src/studio/stem.ts`).
- Light and dark mode: the switch in the top bar (saved in the browser).

### Write guards and accepted risk

D1 has no transactions. A studio save or status move sends the version the user saw and holds a short lock on the question (table `question_locks`, 15 s) from the hook's check until the write is read back, so two studio writes cannot interleave and a stale approval or a save after the question left draft is refused. Staff accounts and media items have their own short lock (table `write_locks`, 15 s). A studio role change, removal, unlock, own-account change, alt-text edit or image delete takes it, checks the record (id plus email or file name, and creation time) with the lock held, and only then writes by id; every other change or delete of that record, from the studio, `/admin` or REST, takes the same lock in the collection hooks (for media before Payload touches the stored file), so the record cannot be removed, replaced or renamed between that check and the write. A write whose own lock expired is refused rather than carried on under a new lock. The studio checks the current password for a password change without signing in, so it creates no session; a wrong password still counts towards the account lockout. Accepted risk (owner's decision, 2026-12-13): question writes made at the same moment through the old `/admin` panel or the REST API do not take the question lock, and a lock holder that outlives the 15 s is not fenced. Each needs two staff acting on the same question or account within milliseconds, and the result shows on the next reload.

### Lessons, practice sets, exam settings and reports

The studio also edits the ครูผู้ช่วย content: `/lessons` and `/sets` (drafts by editors, published by an admin or reviewer; a published set needs published questions), `/settings` (admin only), and `/reports` (what learners reported). `bun run import:kru` copies the app's current lessons, practice sets, and `content/kru/questions/*.json` question bank into the CMS (idempotent, questions imported first as published). Nothing writes to `content/kru` directly from the studio: the Export page previews `content/kru/lessons/*.json`, `sets.json`, and `settings.json` for review and commit.

**Live settings push (`PUT /api/admin/kru-settings`).** Saving a setting on `/settings` stores it in the admin D1 and pushes it live to the app Worker (`PUT /api/admin/kru-settings`), which serves all 6 keys from D1 (cached per isolate for 30 s):

| Key | Purpose |
|---|---|
| `official-dates` | Official exam dates shown on the study calendar |
| `full-sets` | Full mock-exam time limits |
| `pricing` | Flat one-time pass prices (month / year, cut-from list price; minimum 10 THB) |
| `promo` | Trial days, launch-promo spots and promo duration |
| `sessions` | Max concurrent signed-in devices per user (`maxDevices`, 1–20; default `2`) |
| `learning` | Daily plan question target (`dailyPlanSize`, 1–50; default `10`) and per-subject pass percentages (`subjectPassPct`) |

Configure the push with a dedicated `SETTINGS_WRITE_TOKEN` secret (separate from `REPORTS_READ_TOKEN`) on both the app Worker and this admin Worker, and `SETTINGS_PUSH_URL` (the full `https://<host>/api/admin/kru-settings` URL) on the admin Worker. Without `SETTINGS_WRITE_TOKEN`, the Worker route returns 404.

The reports inbox reads the app Worker's `GET /api/admin/reports` (bearer token, no learner identity, 180 days). Turn it on by setting the same random `REPORTS_READ_TOKEN` secret on the app Worker and this admin Worker, and `REPORTS_FEED_URL` (the app's full feed URL) as an admin var. Without them the app route answers 404 and the inbox says it is not connected.

### Wave 2 R2 question bank and Drive importer

The app Worker can serve an expanded ครูผู้ช่วย question bank directly from a private R2 bucket (`KRU_CONTENT_R2`: `beeready-kru-content-{dev,staging,prod}`) while keeping the 4 bundled sets as a fallback:

- **Object layout:** `kru/live/manifest.json`, `kru/live/tracks/<id>.json`, `kru/live/lessons/<lessonId>.json`, and `kru/live/flashcards.json`. Zero PDFs are stored or served. Never upload track shards to public/static hosting: they contain `answerIndex`, `explanation`, `refRule`, and `trapNote`.
- **Field separation:** `difficulty` (1–5) is in `PUBLIC_QUESTION_FIELDS` (sent to the browser); `refRule` and `trapNote` are in `ANSWER_FIELDS` (returned only in post-submit review items).
- **Syllabus & majors:** 15 teaching majors (`major-01`–`major-15` / `MAJOR_01`–`MAJOR_15`) via `profile.majorId`; expanded `CAT01`, `CAT03` (keeping legacy `a-teacher-*` IDs), `CAT04`, `CAT05`, and Part C `c-sjt` topics; endpoints `GET /api/kru/catalog`, `GET /api/kru/lessons`, `GET /api/kru/lessons/:id`, and `GET /api/kru/flashcards` (`/kru/flashcards`).
- **Importer CLI (`scripts/import-drive-qbank.ts`):** validate and build shards + structured lessons locally with `bun run qbank:fixture` or `--source <golden.jsonl> --lessons <rag_curriculum_chunks.jsonl> --engine <engine_600m.py> --major-count 100 --verify` (outputs to gitignored `.cache/kru-r2`; `--seed-local` handles local R2 seeding). Remote upload is always explicit and manual:
  ```sh
  bunx cf r2 buckets create --name beeready-kru-content-dev --location-hint apac --mode dev
  bun run scripts/import-drive-qbank.ts --source <golden.jsonl> --flashcards <flashcards.jsonl> --lessons <rag_curriculum_chunks.jsonl> --engine <engine_600m.py> --major-count 100 --verify --upload --bucket beeready-kru-content-dev --confirm-remote-upload
  ```
- **Admin CMS lesson import:** Run `KRU_LESSONS_DIR=../../.cache/kru-r2/lessons bun run import:kru` from `apps/admin` (accepts both raw `LessonDoc` and `KruR2LessonFile` JSONs, validates each with `validateLesson()`, and inserts idempotently as `published`). Pass `--export-admin-lessons <dir>` to the importer CLI if you want standalone `LessonDoc` files.
- **Admin CMS note:** `apps/admin` continues to manage D1/R2 editorial workflows and `content/packs` exports. Live R2 shards are produced by the importer CLI rather than auto-pushed by the admin UI.

## Cloudflare Access

The deployed admin is behind Cloudflare Access, application "BeeReady Admin (dev)" (team `gogocash.cloudflareaccess.com`). Its policy allows the `gogocash.co` and `formulal.cc` email domains (Google Workspace for gogocash.co, a passkey, or a one-time PIN by email) and the smoke-test service token. As a second lock, the Worker entry `apps/admin/worker.mjs` (which wraps the OpenNext Worker; `assets.run_worker_first` sends every request to it, static files included) and again `src/middleware.ts` refuse (403, `src/lib/access-gate.ts`) any request without a valid Access JWT (the `Cf-Access-Jwt-Assertion` header or the `CF_Authorization` cookie) for that team and the application's AUD tag (`CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` in the `wrangler.jsonc` vars; neither is secret). Without those vars (`next dev`) or on a loopback host (a local preview), nothing is checked. A new admin hostname needs an Access application, and its AUD tag in the vars.

## Publish to the app

An editor sends a question for review; a reviewer (or an admin) other than its author publishes it (see "Roles"). The answer key never goes to `apps/app/public/packs`: the browser downloads those files, and since main's hardening (REPORT.md, "Hardening") they carry no answers. The admin writes the source packs in `content/packs`, and `bun run packs` builds the public copies from them.

1. Run `bun run --filter @beeready/admin export:packs`. It reads the published questions from the D1 that `payload.config.ts` connects to (the local Wrangler D1 unless `NODE_ENV=production`). A question goes to its mock exam's pack when its **Mock exam** field is set, otherwise to its subject's practice pack. For every pack whose published questions differ from its current source pack, it:
   - writes the next version, `content/packs/<exam>/<name>.v<N+1>.json`, as a `KeyedPack` with the same pack `id`, `examId`, `title`, time limit and question order (new questions last), and removes `.v<N>.json`;
   - points the subject's or mock's `pack` in `catalog.v1.json` at the new file and bumps the catalog `version`;
   - replaces the old file name in the files that import source packs by name: `apps/worker/src/content.ts`, `apps/worker/test/helpers.ts` and `apps/admin/src/lib/source-packs.ts`;
   - runs `bun run packs`, which rewrites `apps/app/public/packs` from `content/packs` without answers and removes the old public version.

   A pack whose questions did not change keeps its version. The export writes nothing if a published question fails validation (stem, at least two choices, exactly one correct, an explanation), uses a topic of another subject, if a question that the catalog's units or placement quiz use is not published, or if a mock exam would get a different number of questions than its `questionCount` in the catalog.
2. Review the diff, then run `bun run packs:check`, `bun run typecheck` and the tests (`packages/shared`, `apps/worker`, `apps/admin`). If you edit `content/packs` by hand instead, run `bun run packs` yourself afterwards.
3. Commit through a pull request. Once it is on `main`, CI deploys the app Worker to dev, and staging deploys on demand ([CONTRIBUTING.md](CONTRIBUTING.md), "CD"). It bundles the new answer key and serves the rebuilt public packs. Users get the new questions after that deploy.

`apps/admin/test/export.test.ts` runs the export and the real `scripts/build-packs.ts` on a copy of the pack folders. It checks that the export writes nothing under `apps/app/public/packs` except the catalog, and that after `bun run packs` no public pack has an answer field or the explanation text. `bun run packs:check` and the answer-key tests in `packages/shared` and `apps/worker` guard the committed packs.

## Dev deployment

GitHub Actions runs these steps on `main` whenever `apps/admin/`, `packages/shared/` or `content/` change, and again after a release that was not verified ([CONTRIBUTING.md](CONTRIBUTING.md), "CD"). Use the manual steps below only when Actions cannot deploy, and not while a CI deploy is running. Afterwards, run CI on `main` by hand (Actions > CI > Run workflow), so that the dev release record matches what is live.

The admin is the exception to BeeReady's `cf` deployment flow. `cf` 1.1 reports that OpenNext builds are unsupported and directs users to migrate to vinext; this project keeps Payload's official OpenNext Cloudflare path, so deploy this Worker with OpenNext's Wrangler adapter (the stale `apps/admin/cloudflare.config.ts` is removed and type generation uses `bunx wrangler types --config wrangler.jsonc`). The rest of BeeReady continues to use `cf`.

The dedicated D1 database and R2 bucket are `beeready-admin-dev`; the Wrangler config includes the GoGoCash account ID and D1 ID. In CI (`deploy-admin-dev`), the build runs **before** migrations so a broken build never mutates remote D1:

```sh
bun install
cd apps/admin
bunx wrangler types --config wrangler.jsonc
bunx opennextjs-cloudflare build
bun run migrate:dev
bunx wrangler deploy --config wrangler.jsonc
```

For manual deploys, `bun run --filter @beeready/admin deploy:dev` is also available (run `migrate:dev` only once — `deploy:dev` already runs migrations before building and deploying; do not run `migrate:dev` separately right before `deploy:dev`). OpenNext's deploy wrapper tries to open a remote runtime proxy, which cannot authenticate when the Worker is protected by Cloudflare Access; direct Wrangler deployment avoids that proxy and uses the same generated Worker/config. The Worker needs a `PAYLOAD_SECRET`; set it once if provisioning a fresh environment without exposing its value:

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

On 2026-12-12 the owner created the first admin. Version `4d0b1b84` (branch `fix/admin-import-and-avatar`) added the **Mock exam** field (migration `20261212_024414_question_mock`) and the built-in avatar. `import:packs:dev` then filled the deployed D1: 4 exams, 3 subjects, 15 topics and 100 questions (70 practice and mock-1's 30, all published), with media still 0 and users still 1. A second run created nothing, and `export:packs:preview:dev` reported every pack identical to `content/packs` and no answer field in the public packs. The import warns about three repeated question stems (ana-029 after ana-028, m1-09 after ana-016, m1-15 after ana-027): generic prompts such as "ข้อใดสะกดถูกต้องทุกคำ" with different choices, as the app ships them.

`import:packs:dev` and `export:packs:preview:dev` run their script with `payload run`, as `migrate:dev` runs Payload's CLI. `payload.config.ts` connects to the remote D1 through Wrangler's proxy only under that CLI; a plain `bun run` in production mode expects to run inside the Worker.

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
