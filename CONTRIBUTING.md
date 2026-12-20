# Contributing

BeeReady is proprietary software owned by Formula L ([LICENSE](LICENSE)). Only people Formula L has invited may contribute. By opening a pull request, you agree that your contribution becomes part of BeeReady under the same terms and that Formula L may use it without restriction. Outside contributions are not accepted; to ask about using BeeReady, email info@formulal.cc.

Keep the repository public-safe: no secrets, personal data or private planning notes in commits, issues or pull requests. Question content follows the publish procedure in [ADMIN.md](ADMIN.md).

## How code lands

**Branch → PR → CI → CodeRabbit approval → merge.**

1. **Branch** from `main`. Nobody pushes to `main` directly; the ruleset blocks it.
2. **Open a pull request** to `main`. CI runs on every push to it, and a newer push cancels the older run.
3. **CI must pass.** The required checks are `typecheck`, `test`, `build` and `e2e smoke`.
4. **CodeRabbit approves.** It reviews every pull request to `main` that is not a draft, and reviews again after each push ([`.coderabbit.yaml`](.coderabbit.yaml)):
   - it requests changes for blocking findings, and approves once the latest commit is reviewed and its blocking threads are resolved; only Major and Critical findings (and actionable findings with no severity) block, while lower-severity findings stay visible as advisory;
   - its approval is the one approval the ruleset requires;
   - a push after an approval dismisses it, so CodeRabbit must approve the last push;
   - a PR author's own `@coderabbitai approve` does not count;
   - a draft is not reviewed until it is marked ready;
   - its path instructions cover the risky areas: answers in browser code or public packs, secrets, Payload access rules, and D1 and Payload migrations.
5. **Squash merge, automatically.** Turn on auto-merge for the pull request: it squash-merges by itself once CI passes and CodeRabbit approves. No human approval is required (the owner's decision, 2026-12-13). Squash is the only merge method, and the branch is deleted after the merge.
6. **Dev deploys itself.** On `main`, CI runs again, then deploys to dev what changed (see "CD").
7. **Staging deploys on demand only.** See "Staging".

The ruleset on `main` has no bypass, admins included. It also blocks force-pushes and deleting `main`.

## CI (`.github/workflows/ci.yml`)

CI uses no Cloudflare credential.

| Job | What it runs |
|---|---|
| `typecheck` | `bun run typecheck`, which covers every workspace |
| `test` | fan-in over parallel jobs `test-shared`, `test-worker` (Vitest pool on workerd), and `test-admin` |
| `build` | fan-in over parallel jobs `web-build` (`bun run packs:check`, D1 migration dry-runs for `dev`/`staging`/`prod`, Expo web build, built-bundle answer-key scan, `git diff --exit-code`, uploads `web-dist`) and `admin-build` (restores `apps/admin/.next/cache`, runs `wrangler types` + `bun run --filter @beeready/admin build`) |
| `e2e smoke` | fan-in over 4 parallel Playwright shards (`--shard=N/4`), starting right after `web-build` without waiting on `admin-build`; runs `cf dev` on localhost:8787 with a local D1 at 360x800 and 820x1180 |

`e2e smoke` uses Playwright's own Chromium, pinned by the Playwright version (`PLAYWRIGHT_BROWSER=chromium`). Local runs keep using the installed Google Chrome. Bun's install cache and the Playwright browsers are cached.

Run the same checks locally:

```sh
bun install --frozen-lockfile
bun run typecheck
(cd packages/shared && bun run test); (cd apps/worker && bun run test); (cd apps/admin && bun run test)
bun run packs:check && bun run build
bun run worker:dev &            # needs apps/worker/.dev.vars, see the README
bunx playwright test
```

## CD

**Dev:** after a push to `main`, and once every CI job has passed, the same workflow delivers to dev. The app and the admin are separate targets. Each one's deploy job takes the target's lock (its concurrency group, `deploy-app-dev` or `deploy-admin-dev`), then its first step, the dev release gate (`.github/actions/dev-gate`), decides whether this commit deploys. It reads the target's release record: the artifacts `dev-<target>-deploying`, written just before the deploy changes anything, and `dev-<target>-verified`, written once the target's smoke has passed. In order:

1. **A stale commit never deploys.** If the target already runs a newer commit, the job leaves it live and logs a "Stale commit not deployed" notice. CI runs on `main` can finish out of order; this keeps an older run from replacing a newer release. The locks keep every waiting job, in arrival order (`queue: max`; GitHub's default would cancel a waiting job whenever another arrives). A waiting job can still be cancelled, by hand or past GitHub's limit of 100 waiting jobs. When the stale job sees that `main`'s head is not released, a second notice says so. Run CI on `main` by hand to deliver it, or let the next push do it.
2. **A manual run deploys.** To redeploy both to dev without a change, open Actions > CI > Run workflow on `main`.
3. **A pending target deploys.** If the target's last release was not verified (its deploy or its smoke failed, or was cancelled), the next push deploys it, even a push that changes nothing for it.
4. **Otherwise, only what changed deploys,** compared with the commit of the target's last verified release:

| Changed | Deployed |
|---|---|
| `apps/app/`, `apps/worker/`, `packages/shared/`, `content/`, `scripts/build-packs.ts`, `package.json`, `bun.lock`, `bunfig.toml`, `.nvmrc` | **App Worker** `beeready-dev` (`deploy-app.yml`): remote D1 migrations, then `cf deploy --mode dev` with the web export CI built, then an HTTP smoke check and the `core` Playwright smoke (`e2e/smoke.spec.ts` + `e2e/kru.spec.ts`) on the live URL. |
| `apps/admin/`, `apps/app/public/packs/catalog.v1.json`, `packages/shared/`, `content/`, and the same root files | **Admin** `beeready-admin-dev`, the way ADMIN.md describes: `wrangler types --config wrangler.jsonc`, restore `apps/admin/.next/cache`, `opennextjs-cloudflare build` (before migrating remote D1), `migrate:dev`, `wrangler deploy --config wrangler.jsonc`, then `bun run smoke:admin`. |
| Markdown files (`*.md`) only, or nothing in the table | Nothing. The commit is recorded as verified for that target, so an older commit cannot replace it. |

With no record (the first run, or after the records expired), the target deploys. A redeploy restores the code, not an earlier D1 schema: migrations only move forward. Only runs of `main` in this repository count as records, never a fork's.

**Deploy dev through Actions only.** A deploy by hand (`provision.sh dev`, `deploy:dev`) takes neither the lock nor the release record, so the gate cannot see it. A later run with no change for that target would then leave it live and record its own commit as verified. If dev must be deployed by hand, do it while no CI deploy is running. Afterwards, run CI on `main` by hand (Actions > CI > Run workflow): that run redeploys both targets under their locks and records them.

`smoke:admin` sends the Access service token only to the admin's own origin, from the script and never to a redirect; the browser never holds it. It blocks any request to another origin.

**Staging:** open Actions > **Deploy staging** > Run workflow on `main`, or run `gh workflow run deploy-staging.yml --ref main`. It deploys only a commit on which the four required checks (`typecheck`, `test`, `build`, `e2e smoke`) passed. Dev delivery is not a prerequisite: a failed dev deploy of the same commit does not block staging. Live deploys run the fast `core` Playwright smoke (`e2e/smoke.spec.ts` + `e2e/kru.spec.ts`) by default; check `full_e2e` (or pass `-f full_e2e=true`) to run all shards against staging. The `staging` environment accepts `main` only. There is no automatic staging deploy and no staging admin.

**Production:** see [PRODUCTION.md](PRODUCTION.md). Use Actions > **Promote (staging -> production)** (`promote.yml`, optional `full_e2e` input) to deploy staging and then pause at the `production` environment owner-approval gate on the same commit—or run **Deploy production** (`deploy-production.yml`) directly for a commit that already has a successful **Deploy staging** run. Mode key is `prod` (not `production`, so a bare `cf deploy` can never reach the live site). Production runs HTTP smoke only.

**Runtime secrets stay on Cloudflare.** These are `BETTER_AUTH_SECRET`, `LINE_CHANNEL_SECRET` and `GOOGLE_CLIENT_SECRET` (app), and `PAYLOAD_SECRET` (admin). `cf deploy` and `wrangler deploy` keep a Worker's existing secrets. `cf deploy` also refuses to deploy while a secret declared in `cloudflare.config.ts` is unset, so CI never uploads them. To change one, run `cf workers secrets update` (see the README) or `wrangler secret put PAYLOAD_SECRET`, from a machine signed in to Cloudflare.

## Secrets and variables in GitHub

| Name | Kind | Where | Used for | Managed by |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | environments `dev`, `staging`, and `production` | cf deploy, D1 migrations, the admin deploy (`production` also requires Workers Routes/Custom Domains edit for `beeready.ing` and Zone: Read; see [PRODUCTION.md](PRODUCTION.md)) | the project owner: an account-owned token for GoGoCash only, with Workers Scripts: Edit, D1: Edit and, optionally, Workers R2 Storage: Read |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | secret | environment `dev` | the Cloudflare Access service token: Wrangler's remote D1 proxy for the admin and `smoke:admin` | the project owner (Cloudflare Zero Trust > Service credentials) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | repository (and `production` environment) | the GoGoCash account ID; cf and Wrangler refuse to deploy to any other account | repository admins |

The `dev`, `staging`, and `production` environments accept deployments from `main` only (and `production` requires owner review), so a pull request cannot read their secrets.

Cloudflare grants the token's Workers Scripts and D1 permissions per account, not per Worker or per database. So a job that holds the token for dev could also change the staging Worker or the staging D1. What keeps dev jobs off staging is the workflow code on `main`, which only reaches `main` through a reviewed pull request, not the token. A separate token per environment would not change this; only a separate Cloudflare account would.

Set or rotate a secret without it appearing in your shell history or in logs: `gh secret set NAME --env dev -R mygogocash/beeready` prompts for the value and hides it. Never pass a value with `--body` or put it in a file in the repository.

## Rules

- Bun only, never npm. Versions are pinned and are LTS or the latest stable release, never a beta, rc or canary. Bun comes from `packageManager` in `package.json`, Node from `.nvmrc`.
- Each third-party GitHub Action is pinned to a full commit SHA, with its version in a comment.
- Do not upgrade a paid plan (GitHub or Cloudflare), and do not change account-wide Cloudflare settings or Cloudflare Access.
