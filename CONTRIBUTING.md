# Contributing

## How code lands

**Branch → PR → CI → CodeRabbit approval → merge.**

1. **Branch** from `main`. Nobody pushes to `main` directly; the ruleset blocks it.
2. **Open a pull request** to `main`. CI runs on every push to it, and a newer push cancels the older run.
3. **CI must pass.** The required checks are `typecheck`, `test`, `build` and `e2e smoke`.
4. **CodeRabbit approves.** It reviews every pull request to `main` that is not a draft, and reviews again after each push ([`.coderabbit.yaml`](.coderabbit.yaml)):
   - it requests changes for blocking findings, and approves once the latest commit is reviewed and its blocking threads are resolved;
   - its approval is the one approval the ruleset requires;
   - a push after an approval dismisses it, so CodeRabbit must approve the last push;
   - a PR author's own `@coderabbitai approve` does not count;
   - a draft is not reviewed until it is marked ready;
   - its path instructions cover the risky areas: answers in browser code or public packs, secrets, Payload access rules, and D1 and Payload migrations.
5. **Squash merge.** It is the only merge method, and the branch is deleted after the merge.
6. **Dev deploys itself.** On `main`, CI runs again, then deploys to dev what changed (see "CD").
7. **Staging deploys on demand only.** See "Staging".

The ruleset on `main` has no bypass, admins included. It also blocks force-pushes and deleting `main`.

## CI (`.github/workflows/ci.yml`)

CI uses no Cloudflare credential.

| Job | What it runs |
|---|---|
| `typecheck` | `bun run typecheck`, which covers every workspace |
| `test` | the shared unit tests, the Worker API tests (Vitest pool on workerd) and the admin tests |
| `build` | `bun run packs:check`, then the Expo web build (`bun run build`), and checks that the build changed no tracked file |
| `e2e smoke` | runs `cf dev` on localhost:8787 with the build and a local D1, then the Playwright smoke at 360x800 and 820x1180 |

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

**Dev:** after a push to `main`, and once every CI job has passed, the same workflow deploys to dev. It compares the commit with the last successful run on `main`, so a failed deploy is retried by the next push. It deploys only the parts that changed:

| Changed | Deployed |
|---|---|
| `apps/app/`, `apps/worker/`, `packages/shared/`, `content/`, `scripts/build-packs.ts`, `package.json`, `bun.lock`, `bunfig.toml`, `.nvmrc` | **App Worker** `beeready-dev` (`deploy-app.yml`): remote D1 migrations, then `cf deploy --mode dev` with the web export CI built, then an HTTP smoke check and the Playwright smoke on the live URL. |
| `apps/admin/`, `packages/shared/`, `content/`, and the same root files | **Admin** `beeready-admin-dev`, the way ADMIN.md describes: `bun run deploy:dev` (Payload migrations, OpenNext build, `wrangler deploy`), then `bun run smoke:admin`. |
| Markdown files (`*.md`) only, or nothing in the table | Nothing. |

To redeploy both to dev without a change, open Actions > CI > Run workflow on `main`.

**Staging:** open Actions > **Deploy staging** > Run workflow on `main`, or run `gh workflow run deploy-staging.yml --ref main`. It deploys only a commit whose CI passed. The `staging` environment accepts `main` only. There is no automatic staging deploy and no staging admin.

**Runtime secrets stay on Cloudflare.** These are `BETTER_AUTH_SECRET`, `LINE_CHANNEL_SECRET` and `GOOGLE_CLIENT_SECRET` (app), and `PAYLOAD_SECRET` (admin). `cf deploy` and `wrangler deploy` keep a Worker's existing secrets. `cf deploy` also refuses to deploy while a secret declared in `cloudflare.config.ts` is unset, so CI never uploads them. To change one, run `cf workers secrets update` (see the README) or `wrangler secret put PAYLOAD_SECRET`, from a machine signed in to Cloudflare.

## Secrets and variables in GitHub

| Name | Kind | Where | Used for | Managed by |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | environments `dev` and `staging` | cf deploy, D1 migrations, the admin deploy | the project owner: an account-owned token for GoGoCash only, with Workers Scripts: Edit, D1: Edit and, optionally, Workers R2 Storage: Read |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | secret | environment `dev` | the Cloudflare Access service token: Wrangler's remote D1 proxy for the admin and `smoke:admin` | the project owner (Cloudflare Zero Trust > Service credentials) |
| `CLOUDFLARE_ACCOUNT_ID` | variable | repository | the GoGoCash account ID; cf and Wrangler refuse to deploy to any other account | repository admins |

The `dev` and `staging` environments accept deployments from `main` only, so a pull request cannot read their secrets.

Set or rotate a secret without it appearing in your shell history or in logs: `gh secret set NAME --env dev -R mygogocash/beeready` prompts for the value and hides it. Never pass a value with `--body` or put it in a file in the repository.

## Rules

- Bun only, never npm. Versions are pinned and are LTS or the latest stable release, never a beta, rc or canary. Bun comes from `packageManager` in `package.json`, Node from `.nvmrc`.
- Each third-party GitHub Action is pinned to a full commit SHA, with its version in a comment.
- Do not upgrade a paid plan (GitHub or Cloudflare), and do not change account-wide Cloudflare settings or Cloudflare Access.
