# BeeReady spike: Expo Router web as a LINE MINI App, on Cloudflare

Date: 2026-12-11. Everything is committed locally in this repository; nothing has been pushed.

## Verdict: GO for Expo, with one check still to pass

Expo Router's web build is a workable fit for the MINI App. No functional problems turned up:

- LIFF runs on web only; native iOS and Android builds still compile.
- `liff.init()` gets an untouched URL.
- The static export runs on Workers static assets.
- Better Auth's LINE provider works on D1.

The cost is speed on low-end phones. Expo Router, react-native-web and React add about 300 KB gzip before any app code.

**On the deployed site** (`beeready-dev`), with a low-end Android profile (Slow 4G, 6x CPU), the app shows content at 1.6 s but taps only work from 4.0 s. The same screens and logic in plain React + Vite, measured locally only, are interactive at 2.1 s with 3.5x less JavaScript.

LINE's only published speed target for MINI Apps is a Lighthouse Performance score of 50 or more, measured in production. The deployed Expo build scores **100** on Lighthouse mobile, and **98** with the CPU slowed 6x.

**The decision flips to React + Vite for the MINI App if either check below fails.**

1. **Speed on the live site: PASSED.** Measured on `https://beeready-dev.myinternal.workers.dev/`:

   | Target | Result |
   |---|---|
   | Lighthouse Performance 80 or above | 100 (default mobile), 98 (6x CPU) |
   | Interactive at or below about 4.5 s on low-end Android | 3.98 s (median of 5); Lighthouse TTI 3.8 s |

2. **Sign-in inside LINE: OPEN.** It must work on a real iPhone and a real Android phone. This needs the LINE channel, which the owner sets up last.

Switching later is cheap. The LIFF, auth and session code in `apps/app/src/lib` already runs unchanged in the Vite build (`experiments/vite-baseline`), so only the screens would need rewriting.

Reasons for GO despite the cost:

- **Owner's direction.** The owner wants Expo for all frontend. Expo here means one codebase and one styling system (NativeWind) for the MINI App and the future iOS/Android apps.
- **First paint.** Static rendering gives a faster first paint than the SPA (1.4 s against 2.1 s on low-end, both local). For an exam app that users open again and again, repeat visits use cached, immutable bundles.
- **No technical blockers.** Every problem found had a small fix (listed below).

Reasons it could still be NO-GO:

- **Low-end Android.** A large share of Thai LINE users are on low-end Android phones, where the gap to Vite is about 1.8 s before the first tap works. Real devices on mobile networks will be slower than this emulation.

## URLs (live now)

| | dev | staging |
|---|---|---|
| Web (Safari/Chrome/iPad) | https://beeready-dev.myinternal.workers.dev/ | https://beeready-staging.myinternal.workers.dev/ |
| Practice screen | https://beeready-dev.myinternal.workers.dev/practice | https://beeready-staging.myinternal.workers.dev/practice |
| LIFF (inside LINE) | `https://liff.line.me/<dev LIFF ID>`, once the LIFF app exists | `https://liff.line.me/<staging LIFF ID>` |
| Worker / D1 | `beeready-dev` / `beeready-dev` (`e64fae69-196a-4beb-86d1-6989512ccbab`) | `beeready-staging` / `beeready-staging` (`1ee1a693-c37e-461d-b448-b0e43fd29dc0`) |

Both are on the GoGoCash account (`187ab61ed9dbc6e616cb23e6b95aa8f1`). Each D1 has the `0000_init` migration applied, and each Worker has its own generated `BETTER_AUTH_SECRET`. Until LINE is set up, the LINE button reaches LINE's login page with a placeholder channel ID, so LINE shows an error there.

Both Workers are now deployed through the cf CLI (2026-12-11, active versions `21e3900e` for dev and `dec19d37` for staging, deployment source `cf_cli`). They keep the same names, D1 databases, bindings and `BETTER_AUTH_SECRET`s as the earlier Wrangler deploys. See "Redeploy through cf".

## What is still open

| Item | Status | What unblocks it |
|---|---|---|
| LINE sign-in, inside LINE and in Safari/Chrome | **Code ready and deployed, not tested against a real channel.** The owner creates the LINE Login channel and LIFF apps last. | Steps in "Turning on LINE sign-in". |
| Redeploy both Workers through the cf CLI | **Done (2026-12-11).** The owner signed in to cf; `./scripts/provision.sh dev` and `staging` deployed both Workers. All live checks pass on both. | Nothing. |
| Owner's device tests (iPhone, Android, iPad; inside LINE and in Safari/Chrome) | **Web URLs are live; LINE parts wait for the channel.** | URLs and checklist in "Device test checklist". |

Decisions I made on my own (the coordinator stopped without answering, with the instruction to decide myself):

- **Temporary Cloudflare accounts.** I did not use them. Wrangler 4.173 offers `wrangler deploy --temporary`, and cf offers `cf deploy --temporary-account`, which it suggests whenever it is not signed in. Both deploy without a login, but they accept Cloudflare's Terms of Service and Privacy Policy on the owner's behalf, and they deploy to a different account.
- **cf sign-in did not come (at first).** I did not wait any longer, and I did not hand cf the Wrangler OAuth token. The owner said cf must be signed in separately. I kept the Wrangler-deployed Workers (the owner said they can stay), ran every cf command that needs no login, and left the cf redeploy as one command per mode. The owner later signed in, and both Workers were redeployed through cf (see "Redeploy through cf").
- **LINE secret declared only once the channel exists.** cf refused the first redeploy because `LINE_CHANNEL_SECRET` was declared but not set. I made the declaration conditional rather than uploading a placeholder secret, so the deployed bindings stay identical to the Wrangler deploys (details in "Redeploy through cf").
- **Bundler.** I kept the Vite bundler that `cf migrate` chose (it has no option to keep Wrangler's). I removed `wrangler.jsonc`, so `cloudflare.config.ts` is the only configuration. The old file is in git history (`git show d90a15f:apps/worker/wrangler.jsonc`).
- **Vite comparison.** I built a minimal React + Vite version of the same screens, so the go/no-go rests on a measured comparison rather than an estimate.

## What was built

```
apps/app                Expo SDK 58 + Expo Router + NativeWind 4 (TypeScript), web output "static"
  src/app/_layout.tsx   root layout: starts liff.init() at module load, loads Noto Sans Thai
  src/app/+html.tsx     root HTML: lang=th, pre-paint script that hides the page during a liff.state redirect
  src/app/index.tsx     sign-in state with LINE display name, start button, diagnostics line
  src/app/practice.tsx  5-question timed practice (Thai), question list beside the question on >= 768 px
  src/lib/liff.web.ts   LIFF (pluggable @line/liff/core SDK); liff.ts is the native stub
  src/lib/sign-in.web.ts  in LINE: ID token sign-in; outside LINE: OAuth redirect; sign-in.ts native stub
  src/lib/use-line-session.ts  glue: silent sign-in inside LINE, button outside
  public/packs/sample-5.json   question pack served as cached static JSON
  public/_headers       cache headers for Workers static assets
apps/worker             Cloudflare Worker: Hono 5 + Better Auth 1.7 (Drizzle adapter on D1), built and deployed with cf
  cloudflare.config.ts  modes dev + staging (+ local): Worker name, URL, D1, assets routing, secrets declared
  vite.config.mts       @cloudflare/vite-plugin; publicDir = ../app/dist (the Expo export becomes the assets)
  src/index.ts          /api/auth/* -> Better Auth, /api/me, /api/health, same-origin check on POST
  src/auth.ts           Better Auth: LINE provider, cookie cache, D1 via drizzle-orm/d1
  migrations/           SQL generated by drizzle-kit, applied by `cf d1 migrations apply <id> --dir migrations`
  scripts/provision.sh  idempotent: build, find/create D1, migrate, deploy with secrets (cf)
packages/shared         QuestionPack and /api/me types
experiments/vite-baseline  comparison only: same lib code in React + Vite (not for production)
tools/                  probe-url.mjs (LIFF URL handoff), screens.mjs (screenshots), measure.mjs (throttled loads), browser-path.mjs (sign-in redirect)
measurements/           raw results: local-*.json (local), live-dev-*.json/.log (deployed dev Worker)
```

One Worker per environment serves both the static Expo export (Workers static assets) and `/api/*` (Hono), on one origin. That makes the Better Auth session cookie first-party everywhere, including inside LINE's in-app browser, with no CORS.

### Versions (all latest stable on 2026-12-11; lockfile `bun.lock` is committed)

| Tool | Version | Note |
|---|---|---|
| Node.js | 26.14.0 (Active LTS) | pinned in `.nvmrc` and `engines` |
| Bun | 1.4.5 | `packageManager`; package manager and script runner |
| Expo SDK / expo-router | 58.1.2 / 58.0.35 | React 19.3.0 and React Native 0.88.2 as Expo pins them (`bunx expo install --check` is clean) |
| NativeWind / Tailwind | 4.2.7 / 3.4.19 | NativeWind 5 (Tailwind 4) is only a release candidate, so Tailwind stays on the `v3-lts` line |
| @line/liff | 2.32.1 | pluggable SDK: `@line/liff/core` plus 6 plugins |
| better-auth / auth (CLI) | 1.7.30 / 1.7.30 | the 1.8 beta line is not used |
| Hono | 5.0.1 | `cf migrate` warns that Hono 5 is "not officially supported" by its Hono detection; no effect seen |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | the 1.0 betas are not used |
| cf CLI | 1.1.0 | devDependency, run with `bunx cf` (on Node) |
| @cloudflare/vite-plugin / Vite | 2.0.3 / 8.4.2 | added by `cf migrate`. The plugin pins `unenv 2.0.0-rc.24`, a release candidate pulled in transitively that cannot be avoided |
| Wrangler / workerd | 4.173.1 / 1.20261208.1 | Wrangler kept as a devDependency (owner's instruction) but no script uses it; compatibility date 2026-12-01, `nodejs_compat` |
| TypeScript | 7.0.2 | |
| Vite baseline | Vite 8.4.2, @vitejs/plugin-react 6.3.1, wouter 3.13.0, Tailwind 4.3.5 | comparison only |

## What works (with evidence)

- **Deployed site.** The following were checked on both Workers.
  - `/` and `/practice` return 200, an unknown path returns 404 with Expo's not-found page, and `/packs/sample-5.json` returns 200.
  - `/api/health`, `/api/me` and `/api/auth/get-session` return 200.
  - Bundles are served with `Cache-Control: public, max-age=31536000, immutable`, HTML with `max-age=0, must-revalidate`, and packs with `max-age=3600, s-maxage=86400, stale-while-revalidate=86400`.
  - `/api/health` answers in about 50 ms from the Bangkok edge (`cf-ray …-BKK`).
- **Plain browser path (live, headless Chrome, phone viewport).**
  - The home page hydrates with no console errors. The status line reads `LIFF: disabled (no LIFF ID for this host) · /api/me: no session`.
  - Tapping "เข้าสู่ระบบด้วย LINE" goes to `https://access.line.me/oauth2/v2.1/authorize` in about 210 ms, with `scope=openid profile`, PKCE S256, a `state`, and `redirect_uri=https://beeready-dev.myinternal.workers.dev/api/auth/callback/line`.
  - It sets a `__Secure-better-auth.state` cookie (HttpOnly, Secure, SameSite=Lax).
  - The `client_id` is still the placeholder, so LINE's own page is the end of the path until the channel exists.
- **Static web export.** `bun run --filter @beeready/app export:web` takes about 7 s and writes `index.html` and `practice.html`.
  - The Worker serves them through Workers static assets with `htmlHandling: auto-trailing-slash`, so `/practice` maps to `practice.html`.
  - Unknown paths get Expo's not-found page, copied to `404.html` (HTTP 404).
  - With `runWorkerFirst: ["/api/*"]`, only `/api/*` reaches Hono.
- **LIFF in web-only files.** `bunx expo export --platform ios --platform android` bundles fine, and the native bundles contain no `@liff` code.
- **LIFF URL handoff with Expo Router.** Measured with `tools/probe-url.mjs` in headless Chrome:
  - The LIFF module is evaluated before Expo Router's first `history.replaceState` (about 86 ms against about 91 ms).
  - Expo Router's write keeps the query and hash **byte for byte**. This holds for `?liff.state=…#access_token=…&context_token=…`, `?code=…&state=…&liffClientId=…` and `/practice?liff.state=%2F`.
  - No hydration errors or warnings appeared.
- **Better Auth, redirect flow (outside LINE).** `POST /api/auth/sign-in/social {provider:"line"}` returns the `access.line.me` authorize URL described above. The callback path is `/api/auth/callback/line`.
- **Better Auth, ID token flow (inside LINE).** `POST /api/auth/sign-in/social {provider:"line", idToken:{token, accessToken}}` calls LINE's `POST https://api.line.me/oauth2/v2.1/verify` from the Worker.
  - A fake token is rejected with `401 INVALID_TOKEN`, in 0.21–0.50 s from the edge (median about 0.24 s, against about 0.05 s for `/api/health`).
  - A real LIFF token has **not** been tried yet.
- **Login CSRF guard (live).** A POST with a foreign `Origin` gets `403 invalid_origin` on both Workers.
- **D1 via Drizzle.** The schema is generated by the Better Auth CLI and the SQL by drizzle-kit. The migration is applied locally and to both remote databases (4 tables).
  - `/api/me` counts D1 statements through a proxy on the binding.
  - It returns `sessionSource: "cookie-cache"` when the 5-minute signed cookie cache answered without touching D1.
- **Screens.**
  - The home screen shows the sign-in state: the LINE avatar and "สวัสดี, <display name>" once signed in, otherwise a LINE button.
  - The practice screen has 5 Thai questions, a 5-minute countdown that auto-submits, an answer key and a score.
  - Noto Sans Thai 400/700 loads (checked with `document.fonts`).
  - At 1024 px wide the question list sits in a sidebar next to the question; at 390 px it becomes a row of number chips. Screenshots come from `tools/screens.mjs`.
- **Environments.** cf modes `dev` and `staging` in `cloudflare.config.ts`, each with its own Worker name, D1 database and `BETTER_AUTH_URL`.
  - Secrets go only into gitignored `.dev.vars` or to Cloudflare (`cf workers secrets update` or `cf deploy --secrets-file`); `.dev.vars.example` is the committed template.
  - `cf build` and `cf deploy` without `--mode` stop with an error, so no stray Worker can be created.
- **cf CLI, without a login.**
  - `cf build --mode dev|staging` and `cf deploy --dry-run --mode dev|staging` pass. The dry runs show the right D1 binding and 50 asset files.
  - `cf dev` serves the app and API locally. The same checks pass there: routes, 404, redirect URL, 401 on a fake token, 403 on a foreign origin.
  - `cf d1 migrations apply <id> --dir migrations --local`, and `cf workers types` + `tsc`, also work.
- **cf CLI, signed in (2026-12-11).** `./scripts/provision.sh dev|staging` deployed both Workers through cf. The live checks under "Deployed site" were repeated on the cf deploys and all pass on both (details in "Redeploy through cf").

## What broke and how I fixed it

1. **Font files took a redirect from Workers static assets.** Expo exported fonts to `/assets/__node_modules/@expo-google-fonts/…`, and Workers static assets answered every path containing `@` with `307` to the `%40` form. That is an extra round trip per font, and both fonts are preloaded.
   - Fix: vendor the two `.ttf` files (OFL) into `apps/app/assets/fonts`, so the paths have no `@`.
   - Check other assets under `@`-paths whenever a package ships assets.
2. **Better Auth needs an email; LINE gives one only with a separate permission.** Sign-in fails with `USER_EMAIL_NOT_FOUND` otherwise. Fix: `mapProfileToUser` falls back to `<LINE sub>@line.beeready.invalid`. Account linking by email is turned off.
3. **The default LINE scopes include `email`.** That would ask LINE for the email permission. Fix: `disableDefaultScope: true, scope: ["openid","profile"]`.
4. **Better Auth CLI crashed under Bun (`createJiti is not a function`).** Bun's hoisted layout put jiti 1.x (from Tailwind 3) at the root, but the CLI's config loader (c12) expects jiti 2 as a peer. Fix: `jiti ^2.7.0` as a root devDependency.
5. **Login CSRF gap.** Better Auth checks `Origin` only when the request carries cookies, so a cookie-less cross-site POST of someone else's ID token was accepted (`200`). Fix: a Hono middleware rejects non-GET `/api/*` requests whose `Origin` differs from `BETTER_AUTH_URL` (now `403`).
6. **Diagnostics became the LCP element.** The client-only diagnostics text was the largest element and pushed LCP to 3.7 s in local Lighthouse. Fix: show one status line, with details behind a tap.
7. **Hydration mismatch risk.** In Node 21+ `navigator` exists during static rendering, so rendering `navigator.userAgent` would render "Node.js" on the server. Fix: client-only values go through `useEffect` state.
8. **The TypeScript stub type collapsed to `never`.** TypeScript resolves `@/lib/liff` to the native stub, whose `const bootUrl = ''` narrowed to `never`. Fix: explicit wide types in the stub.
9. **First smoke test after the first deploy got 404.** A new `workers.dev` route takes a few seconds to appear. Fix: `provision.sh` retries `/api/health` for up to 30 s.
10. **cf migration items.** Listed in "Switch from Wrangler to the cf CLI" below: `.dev.vars` no longer overriding vars, the unsafe default mode, resource commands loading the config with no mode, and assets and migrations moving out of the config.

## Measurements

### Live: deployed `beeready-dev` Worker (the numbers the verdict uses)

These were measured on the Wrangler deploy, before the cf redeploy, and were not re-run. The page itself is unchanged: cf found every static asset already uploaded ("No updated asset files to upload"), so HTML, JS, CSS and fonts are byte for byte the same. Only the Worker bundle behind `/api/*` changed (Vite instead of Wrangler's bundler). `/api/health` still answers in about 45–55 ms warm from the Bangkok edge.

Method: `tools/measure.mjs`, headless Chrome 159.0.8154.59 on this Mac (in Thailand, served from the Bangkok edge), Moto G Power user agent and viewport, cold cache and fresh cookies, DevTools network presets plus CPU throttling, median of 5. "Interactive" is the `bee:hydrated` mark: the root layout's first effect after hydration, after which taps work.

| Profile | TTFB | FCP | LCP | Interactive | TBT | JS on the wire | All bytes | Requests |
|---|---|---|---|---|---|---|---|---|
| Low-end Android: Slow 4G + 6x CPU | 0.60 s | 1.58 s | 1.58 s | **3.98 s** | 127 ms | 380 KB | 452 KB | 12 |
| Mid-range Android: Fast 4G + 4x CPU | 0.20 s | 0.59 s | 0.61 s | **1.01 s** | 64 ms | 380 KB | 452 KB | 12 |

Lighthouse 13.8.0, mobile (Moto G Power), 3 runs each, every run gave the same score:

| Mode | Score | FCP | LCP | TBT | Speed Index | CLS | TTI |
|---|---|---|---|---|---|---|---|
| Default: simulated Slow 4G, 4x CPU | **100** | 0.8 s | 0.8 s | 30–80 ms | 0.8–1.4 s | 0.014 | 2.8 s |
| Low-end: applied (DevTools) throttling, Slow 4G, 6x CPU | **98** | 1.6 s | 1.6 s | 130–140 ms | 1.8–1.9 s | 0.013 | 3.8 s |

Requests (12): HTML, CSS, 5 JS, 2 fonts, favicon, `/api/auth/get-session`, `/api/me`. There are no redirects. Raw data: `measurements/live-dev-expo.json`, `measurements/live-dev-expo.log`, `measurements/live-dev-lighthouse.json`.

**JS as served by the edge** (the five first-load files, measured with `curl` per `Accept-Encoding`):

| Encoding | Bytes |
|---|---|
| none | 1,414,024 |
| gzip | 376,268 |
| br | 377,544 |
| zstd | 377,468 |

When offered `br, gzip, zstd`, the edge picks zstd. Chrome offers all three, and its 380 KB on the wire (bodies plus headers) matches that. Workers static assets compress on the fly at a low level, so Brotli is no smaller than gzip here. Brotli at level 11 would be 302 KB, 20% less. Serving precompressed files was not tried.

### Bundle and requests (first load of `/`, Expo build)

| File | Raw | gzip -9 | Brotli 11 |
|---|---|---|---|
| `entry-*.js` (React DOM, react-native-web, Expo Router) | 1,150 KB | 302.9 KB | 239.7 KB |
| `__common-*.js` (LIFF SDK and shared code) | 151 KB | 39.0 KB | 32.5 KB |
| `index-*.js` (home route, Better Auth client, nanostores) | 80 KB | 23.8 KB | 21.1 KB |
| `_layout-*.js` (expo-font, expo-asset) | 29 KB | 8.7 KB | 7.7 KB |
| `__expo-metro-runtime-*.js` | 4 KB | 1.6 KB | 1.4 KB |
| **Total JS** | **1,414 KB** | **376.0 KB** | **302.3 KB** |
| CSS / HTML | 11 KB / 22 KB | 2.6 KB / 7.2 KB | 2.2 KB / 6.3 KB |
| Fonts (2 × TTF) | 95 KB | about 56 KB as served | |

What makes up `entry` (source-map attribution):

| Package | Share |
|---|---|
| expo-router | 39% (450 KB raw; includes bottom-tabs, stack and react-navigation even though only a Stack is used) |
| react-native-web | 25% |
| react-dom | 18% |
| everything else | under 2% each |

Expo's experimental tree shaking (`EXPO_UNSTABLE_TREE_SHAKING=1`) saves only 6 KB gzip.

The Vite baseline ships **106.5 KB gzip** JS in 1 file (92 KB Brotli), with 6 requests.

### Expo against Vite: LOCAL (`wrangler dev` on localhost, before the cf switch)

The Vite baseline was not deployed (it is comparison only), so this comparison is local. Same method as above, median of 3. Local Expo numbers are within 0.2 s of the live ones (live: FCP 1.58 s, interactive 3.98 s), so the comparison carries over.

| Profile | Build | FCP | LCP | Interactive | TBT | JS on the wire | Requests |
|---|---|---|---|---|---|---|---|
| Low-end Android: Slow 4G + 6x CPU | **Expo** | 1.41 s | 1.41 s | **3.91 s** | 132 ms | 380 KB | 12 |
| | Vite | 2.08 s | 2.08 s | **2.07 s** | 4 ms | 107 KB | 6 |
| Mid-range Android: Fast 4G + 4x CPU | **Expo** | 0.52 s | 0.63 s | **0.97 s** | 67 ms | 380 KB | 12 |
| | Vite | 0.59 s | 0.59 s | **0.58 s** | 0 ms | 107 KB | 6 |

Lighthouse 13.8.0 mobile, local: Expo 100 (FCP 0.6 s, TBT 60 ms, TTI 3.6 s), Vite 100 (FCP 0.8 s, TTI 0.8 s). The first local run, before the diagnostics fix, scored 90 with LCP 3.7 s. Raw JSON: `measurements/local-expo.json` and `measurements/local-vite.json`.

### How to measure again

```sh
# tools need puppeteer-core + lighthouse; install them outside the repo, e.g. in a scratch dir:
#   bun add puppeteer-core lighthouse   (then run the copies of tools/*.mjs from there)
node measure.mjs https://beeready-dev.myinternal.workers.dev/ 5 live-expo.json
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  lighthouse https://beeready-dev.myinternal.workers.dev/ --only-categories=performance \
  --form-factor=mobile --throttling-method=simulate --output=json --output-path=lh-live.json
# low-end variant: --throttling-method=devtools --throttling.cpuSlowdownMultiplier=6
```

LINE's guideline: Lighthouse Performance 50 or above, measured in production and without running LINE Login (https://developers.line.biz/en/docs/line-mini-app/develop/performance-guidelines/).

## Switch from Wrangler to the cf CLI

The owner switched the Worker from Wrangler to the cf CLI (1.0 GA on 2026-12-08) after both Workers were already deployed with Wrangler.

**What I ran.** `bunx cf migrate --dry-run`, then `bunx cf migrate`, in `apps/worker`. It:
- converted `wrangler.jsonc`'s `env.dev`/`env.staging` into a `switch (ctx.mode)` in `cloudflare.config.ts`;
- installed `cf` and `@cloudflare/vite-plugin`, and added `build`/`deploy` scripts;
- added `.cloudflare/types` to `tsconfig.json` and wrote a `.gitignore`.

The generated config starts with `throw new Error("Migration incomplete")` until its TODOs are resolved.

**What I changed by hand:**

1. **Assets directory.** With the Vite bundler there is no `assets.directory`. `vite.config.mts` sets `publicDir: "../app/dist"`, and Vite copies the Expo export into `.cloudflare/output/v1/workers/default/assets`. `_headers`, `404.html` and `practice.html` arrive intact, and Vite's placeholder client entry is not deployed. `cf build` does not run the Expo export, so the `build:*`/`deploy:*` scripts run it first.
2. **D1 `migrations_dir`.** It is not part of the config any more. `cf d1 migrations apply <DATABASE_ID> --dir migrations` takes the database ID, not the binding name. **It applies to the remote database unless you add `--local`** (Wrangler was the other way round).
3. **Default mode.** The generated `default` case would have deployed a third Worker named `beeready` with no D1. `cf build`/`cf deploy` without `--mode` run as `production`, which now throws "Pass --mode dev or --mode staging".
4. **Resource commands load the config with no mode.** `cf d1 migrations apply --local` failed on my first strict version. No mode (and `development`, the `cf dev` default) now means the local configuration.
5. **`.dev.vars` no longer overrides vars.** In `cf dev`, the Vite plugin only fills **secret** bindings from `.dev.vars`; text bindings keep the config value. Wrangler did override vars. As a result, local sign-in used the deployed URL as `BETTER_AUTH_URL`, and every local POST got `403 invalid_origin`. In local mode, `BETTER_AUTH_URL` and `LINE_CHANNEL_ID` are therefore declared as secrets, read from `.dev.vars`; `cf dev` fails clearly if one is missing.
6. **Secrets.** `cf migrate` never touches secrets. `BETTER_AUTH_SECRET` and `LINE_CHANNEL_SECRET` are declared with `bindings.secret()` so they are typed. In `dev` and `staging`, `LINE_CHANNEL_SECRET` is declared only once that mode has a real `lineChannelId` (added during the cf redeploy; see "Redeploy through cf"). They are uploaded by `provision.sh` through a temporary `--secrets-file` (mode 600, deleted on exit), or one at a time with `cf workers secrets update NAME --worker beeready-dev --type secret_text` (value on stdin).
7. **Types.** `cf workers types` writes `.cloudflare/types/index.d.ts` (gitignored), so `typecheck` runs it before `tsc`. The old `wrangler types` file was removed.

**Commands now:**

| Task | Command (in `apps/worker`) |
|---|---|
| Local dev | `bun run dev` = `cf dev --port 8787` |
| Build / dry run | `bun run build:dev` = Expo export + `cf build --mode dev`; `bunx cf deploy --dry-run --mode staging` |
| Deploy | `bun run deploy:dev` / `deploy:staging` (Expo export + `cf deploy --mode …`), or `./scripts/provision.sh dev|staging` |
| D1 migrations | `bun run db:migrate:local|dev|staging` (`cf d1 migrations apply <id> --dir migrations [--local]`) |
| Secrets | `cf workers secrets update NAME --worker beeready-<mode> --type secret_text` |
| Logs | `bun run tail:dev` = `cf observability tail --worker beeready-dev` |

**Worked without a login:** `cf migrate`, `cf build`, `cf deploy --dry-run`, `cf dev`, `cf d1 migrations apply --local`, `cf workers types`, `cf auth whoami`.

**Run with cf once the owner signed in (2026-12-11):** a real `cf deploy`, `cf d1 list`, `cf d1 query`, `cf d1 migrations apply` (remote), `cf workers secrets list`, `cf workers versions get`, `cf workers deployments list`, `cf workers get` and `cf observability tail`. `cf d1 create` and an actual `--secrets-file` upload were not needed (both databases exist, and no secret had to be uploaded). See "Redeploy through cf".

**What still comes from Wrangler:** the D1 databases, the applied `0000_init` migration and the `BETTER_AUTH_SECRET`s were created with Wrangler before the switch and were kept as they are. The Workers themselves are now deployed by cf. No script in the repository calls Wrangler. It stays a devDependency (owner's instruction, for non-Vite Workers), and cf itself does not depend on it.

**cf issues and notes:**
- `cf migrate` chose the Vite bundler because it detected Hono, and there is no option to keep the Wrangler bundler. It also warned that Hono 5.0.1 is "not officially supported". Build, dev and dry-run work regardless. The Worker upload is 1,765 KiB / 383 KiB gzip (Wrangler: 2,065 KiB / 380 KiB).
- cf documents "Bun is not supported": commands that load `cloudflare.config.ts` fail if cf runs on Bun. `bunx cf` is fine, because cf's bin has a Node shebang. Do not use `bunx --bun cf`.
- When signed out, cf prompts agents to offer `cf deploy --temporary-account` (see "Decisions").
- cf reads `accountId` from the config, and a deploy fails before any API call if `CLOUDFLARE_ACCOUNT_ID` names a different account. That is a useful guard, since this login can also see another account.
- `cf dev` does not apply `_headers` (the Vite dev server serves `publicDir` directly; packs come back `no-cache`). Check cache headers on the deployed site, not locally.
- `cf dev` prints a long Local Explorer banner when it detects an AI agent. This is cosmetic.

### Redeploy through cf (2026-12-11)

The owner signed in with `bunx cf auth login`; `bunx cf auth whoami` showed the login with access to GoGoCash (`187ab61ed9dbc6e616cb23e6b95aa8f1`). From `apps/worker` I then ran `./scripts/provision.sh dev` and `./scripts/provision.sh staging`. No new account, no `--temporary-account`, no `--force`.

**Checked before deploying.** A wrong parse in `provision.sh` could have created a new D1 database or replaced the auth secret, so I ran the read-only commands it relies on first:
- `cf d1 list` prints the JSON array on stdout and a `result_info:` line on stderr. The script's lookup found both existing IDs, so no database was created and the IDs in `cloudflare.config.ts` did not change.
- `cf workers secrets list` returns `[{"name": "BETTER_AUTH_SECRET", "type": "secret_text"}]` for both Workers, so the script kept the existing secret ("BETTER_AUTH_SECRET: kept").

**Result.**

| | dev | staging |
|---|---|---|
| Active version | `21e3900e-3853-43a1-98b6-870498490e5c` (version 3) | `dec19d37-1ae1-4c1c-b1d8-7d2544a707b4` (version 3) |
| Deployment source | `cf_cli` (versions 1–2: `wrangler`) | `cf_cli` (versions 1–2: `wrangler`) |
| Bindings | `ASSETS`, `BETTER_AUTH_SECRET` (kept), `BETTER_AUTH_URL`, `DB` → `e64fae69…`, `LINE_CHANNEL_ID` (placeholder) | same, `DB` → `1ee1a693…` |
| Upload | 1,765 KiB / 383 KiB gzip; 50 asset files, none uploaded again | same |
| Startup time | 72 ms | 54 ms |
| Migrations | nothing pending; `0000_init.sql` (applied by Wrangler) | same |

Compared with the Wrangler versions (`cf workers versions get`, `cf workers get`), these are all unchanged:
- the bindings;
- the compatibility date and flags;
- the assets config (`auto-trailing-slash`, `404-page`, `run_worker_first: ["/api/*"]`);
- observability (logs and invocation logs on);
- workers.dev on, preview URLs off.

**Live checks on both Workers, all passing:**
- `/` and `/practice` return 200, an unknown path returns 404 with the not-found page, and `/packs/sample-5.json` returns 200.
- Cache-Control is unchanged:
  - HTML: `public, max-age=0, must-revalidate`;
  - bundles: `public, max-age=31536000, immutable`;
  - packs: `public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400`.
- These all return 200:
  - `/api/health` returns `{"ok":true,"env":"beeready-<mode>.myinternal.workers.dev"}`;
  - `/api/me` returns `{"user":null}`;
  - `/api/auth/get-session` returns `null`;
  - `/api/auth/ok` returns `{"ok":true}`.
- `POST /api/auth/sign-in/social {provider:"line"}` returns the `access.line.me` authorize URL. It has the right `redirect_uri`, `scope=openid profile`, PKCE S256 and a `state`, and it sets `__Secure-better-auth.state` (HttpOnly). The `client_id` is still the placeholder.
- A fake LINE ID token gets 401 `INVALID_TOKEN` (0.2–0.35 s), and a foreign `Origin` gets 403 `invalid_origin`.
- **D1 through the Worker.** Each sign-in POST wrote a short-lived state row to `verification` (dev 1 → 2, staging 0 → 1). `cf d1 query` shows the same tables as before the redeploy, one applied migration and no users. The tables are `account`, `session`, `user`, `verification` and `d1_migrations`, plus D1's own `_cf_KV` and `sqlite_sequence`.
- `cf observability tail --worker beeready-dev` connects and prints one JSON line per request.

**What cf did differently from Wrangler:**
1. **Unset secrets block the deploy.**
   - The first `provision.sh dev` stopped at `cf deploy` with "The following required secrets have not been set: LINE_CHANNEL_SECRET". Nothing was uploaded.
   - Wrangler deployed without it, and `bindings.secret()` has no "optional" setting.
   - The fix is in `cloudflare.config.ts`. In `dev` and `staging`, `LINE_CHANNEL_SECRET` is declared only once that mode's `lineChannelId` is no longer `REPLACE_WITH_LINE_CHANNEL_ID`. Local modes always declare it, so it is still read from `.dev.vars`.
   - Until the channel exists, the Worker sees `env.LINE_CHANNEL_SECRET` as undefined, as it did on the Wrangler deploys.
   - Once a real channel ID is set, every deploy of that mode fails until the secret is set too. That is a useful guard.
2. **`--secrets-file` uploads declared keys only** (per `cf deploy --help`).
   - A real `LINE_CHANNEL_SECRET` in `.dev.vars` is ignored until the channel ID is set in the config, even though `provision.sh` prints "uploaded from .dev.vars".
   - Set both together, as "Turning on LINE sign-in" already says.
3. **No conflict with the Wrangler versions.** cf did not report "remote Worker changes" and needed no `--force`. It ran with stdin closed and did not prompt.
4. **Assets reused.** cf's asset manifest matched the files Wrangler had uploaded ("No updated asset files to upload"), so the served page is byte for byte the one that was measured.
5. **Deployments record `source: cf_cli`.** `cf d1 migrations apply` prints `[]` when nothing is pending.

## Gotchas

### LIFF init and Expo Router

- **SDK 58 splits routes into async chunks on web by default** (async routes are stable and on by default). The root layout is its own chunk, so "call `liff.init()` from the root layout" does *not* automatically mean "before the router starts". It works because:
  - the layout chunk and the LIFF code in `__common` are preloaded and evaluated before Expo Router's first history write;
  - that write keeps the URL unchanged.

  Both facts are measured, not assumed (`tools/probe-url.mjs`). If a future SDK changes either, move `startLiff()` into a custom entry file that runs before `expo-router/entry`.
- **LIFF reads the URL asynchronously.** Inside LINE, `liff.init()` waits for the native bridge's `ready` event, then reads `location.hash` (`access_token`, `context_token`, `feature_token`, `id_token`). It reads `location.search` for `liff.state` even later.
  - Anything that rewrites the URL during that window breaks login with "Failed to parse feature_token or access_token". That includes a router redirect, `router.replace`, or a `<Redirect>` in a layout.
  - Rule: **no redirects or URL cleanup until LIFF status is `ready`.**
- **The `liff.state` deep link causes a full page load.** LIFF handles `liff.state` with `location.replace(<endpoint>/<path>)` and never resolves `init()`, so the page loads twice.
  - A pre-paint inline script in `+html.tsx` hides `#root` and shows a spinner while `liff.state` is in the URL, so users do not see the home screen flash. It uses no React state, so hydration is unaffected.
  - Deep links into the MINI App therefore cost one extra HTML round trip. JS is cached, so that cost is small.
- **Use the pluggable SDK** (`@line/liff/core` plus only the plugins you call). Even so, LIFF is about 110 KB raw, roughly 30 KB gzip, because init pulls in sub-window and message-bus.
- **In a normal browser,** `liff.init()` resolves with `isInClient() === false`, and sign-in uses Better Auth's redirect instead of `liff.login()`. One login code path outside LINE, one inside.

### Better Auth and the LINE ID token

- **Audience.** Better Auth's LINE provider verifies ID tokens by `POST https://api.line.me/oauth2/v2.1/verify` with `client_id = LINE_CHANNEL_ID`, then checks `aud === clientId`. The LIFF app must therefore belong to the same LINE Login channel whose ID is in `LINE_CHANNEL_ID`.
- **The MINI App will have a different channel ID.** Once the real LINE MINI App channel is approved, its ID tokens will have `aud = <MINI App channel ID>`, while web login outside LINE keeps using the LINE Login channel. Better Auth's `line` provider takes one `clientId`. Expect to add one of these:
  - a second provider: Better Auth's generic OAuth, or a custom provider with id `line-miniapp`;
  - a small custom `verifyIdToken` that accepts both audiences.
- **Nonce.** The provider rejects tokens whose `nonce` claim does not match the `nonce` sent in the request. The client sends the token's own nonce (`liff.getDecodedIDToken().nonce`) if there is one. Whether LIFF tokens carry a nonce is not confirmed yet; the first real sign-in will show it.
- **Latency.** Each in-LINE sign-in costs one round trip from the Worker to `api.line.me`: about 0.2 s extra, measured from the Bangkok edge with a rejected token. It happens only at sign-in. Later requests use the session cookie, and the 5-minute cookie cache keeps most of them off D1.
- **Expiry (not yet tested).** LIFF ID tokens expire. If `/verify` rejects an expired token, the home screen shows the error text. How to recover inside LINE, where `liff.login()` is not used, is still to be decided once it happens on a real device.

### D1 migrations

- **No native D1 adapter in Better Auth.** It runs through `drizzleAdapter(drizzle(env.DB), {provider: "sqlite", transaction: false})`. D1 has no interactive transactions.
- **Pipeline:**
  1. `bun run auth:schema` (Better Auth CLI writes `src/db/auth-schema.ts`).
  2. `bun run db:generate` (drizzle-kit writes `migrations/NNNN_*.sql`).
  3. `bun run db:migrate:local|dev|staging` (`cf d1 migrations apply <id> --dir migrations`, tracked in the `d1_migrations` table; drizzle-kit's `migrations/meta/` folder is ignored).
- **Remote by default.** `cf d1 migrations apply` without `--local` changes the real database. Wrangler defaulted to local.
- **One auth instance per request.** Bindings only exist per request, so `createAuth(env)` runs per request. If profiling shows that initialisation cost matters, cache the instance per isolate.
- **Local state.** `cf dev` and `cf … --local` keep local D1 data in `apps/worker/.cloudflare/state/v3` (gitignored). With Wrangler, two dev processes on one state directory crashed with `SQLITE_BUSY`; use `--persist-to` to separate them.

### Cloudflare Workers static assets

- Use `runWorkerFirst: ["/api/*"]`, so only API calls invoke the Worker and the HTML/JS/fonts are served straight from the asset store.
- Paths containing `@` are 307-redirected (see "What broke", item 1).
- `notFoundHandling: "404-page"` needs a `404.html`. Expo writes `+not-found.html`, so the export script copies it and removes `_sitemap.html`.
- Compression is on the fly and light: Brotli and zstd come out at gzip size (see "Live").
- The Worker bundle (Better Auth, Hono, Drizzle) is 1.8 MB raw / 383 KB gzip through Vite, under the limits.

### Bun (owner switched from pnpm mid-spike)

- Bun workspaces work with Expo SDK 58 and Metro. I used `linker = "hoisted"` (`bunfig.toml`) for the same reason Expo's docs give for pnpm's `nodeLinker: hoisted`. Isolated installs were not tried.
- `trustedDependencies` must list `esbuild` and `workerd`, or their postinstall scripts do not run.
- Hoisting picks one copy of shared tooling packages. That is how jiti 1 shadowed jiti 2 (item 4 above); watch for the same with other peer-dependency tools.
- cf, Wrangler and the Expo CLI run on Node through `bunx` (cf does not support running on Bun). No Bun-only APIs are used in Worker code.

## Turning on LINE sign-in (the owner's last step)

0. **If cf is not signed in yet:** `cd apps/worker && bunx cf auth login` as a user of the GoGoCash account.
1. **LINE Developers Console.**
   - Create a provider, then a **LINE Login** channel (region Thailand, app type Web app). Developing status is fine; add other testers under Roles.
   - Under LINE Login, set the callback URLs:
     - `https://beeready-dev.myinternal.workers.dev/api/auth/callback/line`
     - `https://beeready-staging.myinternal.workers.dev/api/auth/callback/line`
   - Under LIFF, add two apps (dev and staging). For each: Size Full, Endpoint URL `https://beeready-<mode>.myinternal.workers.dev/`, scopes `openid` and `profile` only, Add friend option Off.
2. **Put the values in the repo:**
   - `apps/worker/cloudflare.config.ts`: set `lineChannelId` for `dev` and `staging` in `MODES`. The channel ID is public. This also declares `LINE_CHANNEL_SECRET` for that mode, so from then on `cf deploy` refuses to deploy it until the secret is set (next two steps).
   - `apps/app/src/lib/config.ts`: add the two hostname → LIFF ID entries to `LIFF_ID_BY_HOST`. LIFF IDs are public.
   - `apps/worker/.dev.vars`: set `LINE_CHANNEL_SECRET=` (gitignored; never commit it). Set `LINE_CHANNEL_ID=` there too for local dev.
3. **Redeploy:** `cd apps/worker && ./scripts/provision.sh dev && ./scripts/provision.sh staging`. The script uploads the secret with the deploy (`--secrets-file`, a temporary file deleted on exit) without printing it. Without the script: `printf %s "$SECRET" | bunx cf workers secrets update LINE_CHANNEL_SECRET --worker beeready-dev --type secret_text`.

## Device test checklist (for the owner)

- **Plain web URL (Safari/Chrome, including iPad), live now:** `https://beeready-dev.myinternal.workers.dev/`. Before LINE is set up, the LINE button ends on LINE's error page; everything else can be tested already.
- **LIFF URL (inside LINE), after LINE setup:** `https://liff.line.me/<dev LIFF ID>`. Send it to yourself in a LINE chat and tap it.
- **Deep link:** `https://liff.line.me/<dev LIFF ID>/practice` should open the practice screen, with no flash of the home screen.

| Device | Where | Expected |
|---|---|---|
| iPhone | inside LINE | No button. Within a few seconds: avatar and "สวัสดี, <LINE name>". Diagnostics line: `LIFF: ready · in LINE`. |
| Android | inside LINE | Same as iPhone. |
| iPhone | Safari | Green "เข้าสู่ระบบด้วย LINE" button. Tapping it goes to LINE login and comes back signed in. |
| Android | Chrome | Same as Safari. |
| iPad | Safari | Same as Safari, and on the practice screen the question list shows **beside** the question. |
| All | practice screen | Thai renders in Noto Sans Thai; the timer counts down from 05:00; submitting shows the score and answers. |

Tapping the diagnostics line at the bottom of the home screen shows the user agent, load timings and `liff.init` duration. A screenshot of it is the most useful thing to send back.

## Local development

```sh
bun install
bun run --filter @beeready/app export:web           # build the static web export
cd apps/worker
cp .dev.vars.example .dev.vars                       # fill all four values (BETTER_AUTH_SECRET: openssl rand -hex 32)
bun run db:migrate:local                             # cf d1 migrations apply <id> --dir migrations --local
bun run dev                                          # cf dev: http://localhost:8787 (Worker + assets + API)
```
