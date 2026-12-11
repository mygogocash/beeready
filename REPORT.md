# BeeReady spike: Expo Router web as a LINE MINI App, on Cloudflare

Date: 2026-12-11. Everything is committed locally in this repository; nothing has been pushed.

## Verdict: GO for Expo, with two checks still to pass

Expo Router's web build is a workable fit for the MINI App. No functional problems turned up:

- LIFF runs on web only; native iOS and Android builds still compile.
- `liff.init()` gets an untouched URL.
- The static export runs on Workers static assets.
- Better Auth's LINE provider works on D1.

The cost is speed on low-end phones. Expo Router, react-native-web and React add about 300 KB gzip before any app code. In a local low-end Android emulation (Slow 4G, 6x CPU), the app shows content at 1.4 s, but taps only work from 3.9 s. The same screens and logic in plain React + Vite are interactive at 2.1 s with 3.5x less JavaScript.

LINE's only published speed target for MINI Apps is a Lighthouse Performance score of 50 or more, measured in production. Locally the Expo build scores 90–100 on Lighthouse mobile, so it is comfortably inside that target.

**The decision flips to React + Vite for the MINI App if either check below fails.** Neither could run yet, because no Cloudflare login or LINE channel was available (see "What is still open").

1. **Speed on the live site.** Measured on the deployed URL with Lighthouse mobile and the low-end Android profile:
   - Lighthouse Performance must stay at 80 or above (well over LINE's 50).
   - Interactive must stay at or below about 4.5 s.
2. **Sign-in inside LINE.** It must work on a real iPhone and a real Android phone.

Switching later is cheap. The LIFF, auth and session code in `apps/app/src/lib` already runs unchanged in the Vite build (`experiments/vite-baseline`), so only the screens would need rewriting.

Reasons for GO despite the cost:

- **Owner's direction.** The owner wants Expo for all frontend. Expo here means one codebase and one styling system (NativeWind) for the MINI App and the future iOS/Android apps.
- **First paint.** Static rendering gives a faster first paint than the SPA (1.4 s against 2.1 s on low-end). For an exam app that users open again and again, repeat visits use cached, immutable bundles.
- **No technical blockers.** Every problem found had a small fix (listed below).

Reasons it could still be NO-GO:

- **Low-end Android.** A large share of Thai LINE users are on low-end Android phones, where the gap to Vite is about 1.8 s before the first tap works. Real devices on mobile networks will be slower than this emulation.

## What is still open

| Item | Status | What unblocks it |
|---|---|---|
| Deploy `beeready-dev` and `beeready-staging` with their D1 databases | **Not done.** Wrangler on this Mac is not logged in. I asked twice; the coordinator stopped both times without an answer. | Owner runs `cd apps/worker && bunx wrangler login` (GoGoCash account `187ab61ed9dbc6e616cb23e6b95aa8f1`), then `./scripts/provision.sh dev` and `./scripts/provision.sh staging`. |
| Live Lighthouse and low-end Android TTI on the deployed URL | **Not done** (depends on deploy). Local numbers below. | `node tools/measure.mjs https://beeready-dev.myinternal.workers.dev/ 3 measurements/live-expo.json` plus the Lighthouse command in "How to measure". |
| LINE sign-in, inside LINE and in Safari/Chrome | **Code ready, not tested against a real channel.** The owner will create the LINE Login channel and LIFF apps last. | Steps in "Turning on LINE sign-in". |
| Owner's device tests (iPhone, Android, iPad; inside LINE and in Safari/Chrome) | **Not done** (depends on deploy and LINE). | URLs and checklist in "Device test checklist". |

Decisions I made on my own while blocked:

- **Temporary Cloudflare account.** Wrangler 4.173 offers `wrangler deploy --temporary`, which deploys to a temporary account without logging in. I did not use it: it requires accepting Cloudflare's Terms of Service and Privacy Policy on the owner's behalf.
- **Vite comparison.** I built a minimal React + Vite version of the same screens so the go/no-go rests on a measured comparison rather than an estimate.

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
apps/worker             Cloudflare Worker: Hono 5 + Better Auth 1.7 (Drizzle adapter on D1)
  wrangler.jsonc        static assets from ../app/dist, run_worker_first ["/api/*"], envs dev + staging
  src/index.ts          /api/auth/* -> Better Auth, /api/me, /api/health, same-origin check on POST
  src/auth.ts           Better Auth: LINE provider, cookie cache, D1 via drizzle-orm/d1
  migrations/           SQL generated by drizzle-kit, applied by `wrangler d1 migrations apply`
  scripts/provision.sh  idempotent: build, find/create D1, migrate, deploy, set secrets
packages/shared         QuestionPack and /api/me types
experiments/vite-baseline  comparison only: same lib code in React + Vite (not for production)
tools/                  probe-url.mjs (LIFF URL handoff), screens.mjs (screenshots), measure.mjs (throttled loads)
measurements/           raw JSON from the local measurement runs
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
| Hono | 5.0.1 | |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | the 1.0 betas are not used |
| Wrangler / workerd | 4.173.1 / 1.20261208.1 | compatibility_date 2026-12-01, `nodejs_compat` |
| TypeScript | 7.0.2 | |
| Vite baseline | Vite 8.4.2, @vitejs/plugin-react 6.3.1, wouter 3.13.0, Tailwind 4.3.5 | comparison only |

## What works (with evidence)

- **Static web export.** `bun run --filter @beeready/app export:web` takes about 7 s and writes `index.html` and `practice.html`. The Worker serves them through Workers static assets with `html_handling: auto-trailing-slash`, so `/practice` maps to `practice.html`. Unknown paths get Expo's not-found page, copied to `404.html` (HTTP 404). `/api/*` reaches Hono. Bundles get `Cache-Control: immutable` and packs get 1 h / edge 24 h. All verified with `wrangler dev` (local workerd).
- **LIFF in web-only files.** `bunx expo export --platform ios --platform android` bundles fine, and the native bundles contain no `@liff` code.
- **LIFF URL handoff with Expo Router.** Measured with `tools/probe-url.mjs` in headless Chrome:
  - The LIFF module is evaluated before Expo Router's first `history.replaceState` (about 86 ms against about 91 ms).
  - Expo Router's write keeps the query and hash **byte for byte**. This holds for `?liff.state=…#access_token=…&context_token=…`, `?code=…&state=…&liffClientId=…` and `/practice?liff.state=%2F`.
  - No hydration errors or warnings appeared.
- **Better Auth, redirect flow (outside LINE).** `POST /api/auth/sign-in/social {provider:"line"}` returns an `access.line.me` authorize URL with `scope=openid+profile`, PKCE (S256) and a `better-auth.state` cookie (HttpOnly, SameSite=Lax). Callback path: `/api/auth/callback/line`.
- **Better Auth, ID token flow (inside LINE).** `POST /api/auth/sign-in/social {provider:"line", idToken:{token, accessToken}}` reaches LINE's `POST https://api.line.me/oauth2/v2.1/verify` from workerd. A fake token is rejected with `401 INVALID_TOKEN` in about 280 ms. A real LIFF token has **not** been tried yet.
- **D1 via Drizzle.** The schema is generated by the Better Auth CLI, the SQL by drizzle-kit, and `wrangler d1 migrations apply DB --local --env dev` applied it (4 tables). `/api/me` counts D1 statements through a proxy on the binding. It returns `sessionSource: "cookie-cache"` when the 5-minute signed cookie cache answered without touching D1.
- **Screens.**
  - The home screen shows the sign-in state: the LINE avatar and "สวัสดี, <display name>" once signed in, otherwise a LINE button.
  - The practice screen has 5 Thai questions, a 5-minute countdown that auto-submits, an answer key and a score.
  - Noto Sans Thai 400/700 loads (checked with `document.fonts`).
  - At 1024 px wide the question list sits in a sidebar next to the question; at 390 px it becomes a row of number chips. Screenshots come from `tools/screens.mjs`.
- **Environments.** `wrangler.jsonc` has `env.dev` and `env.staging`, each with its own Worker name, D1 database and `BETTER_AUTH_URL`. Secrets go only into gitignored `.dev.vars` or `wrangler secret put`; `.dev.vars.example` is the committed template.

## What broke and how I fixed it

1. **Font files took a redirect from Workers static assets.** Expo exported fonts to `/assets/__node_modules/@expo-google-fonts/…`, and Workers static assets answered every path containing `@` with `307` to the `%40` form. That is an extra round trip per font, both preloaded. Fix: vendor the two `.ttf` files (OFL) into `apps/app/assets/fonts`, so the paths have no `@`. Other assets under `@`-paths are worth checking whenever a package ships assets.
2. **Better Auth needs an email; LINE gives one only with a separate permission.** Sign-in fails with `USER_EMAIL_NOT_FOUND` otherwise. Fix: `mapProfileToUser` falls back to `<LINE sub>@line.beeready.invalid`. Account linking by email is turned off.
3. **The default LINE scopes include `email`.** That would ask LINE for the email permission. Fix: `disableDefaultScope: true, scope: ["openid","profile"]`.
4. **Better Auth CLI crashed under Bun (`createJiti is not a function`).** Bun's hoisted layout put jiti 1.x (from Tailwind 3) at the root, but the CLI's config loader (c12) expects jiti 2 as a peer. Fix: `jiti ^2.7.0` as a root devDependency.
5. **Login CSRF gap.** Better Auth checks `Origin` only when the request carries cookies. A cookie-less cross-site POST of someone else's ID token was accepted (`200`). Fix: a Hono middleware rejects non-GET `/api/*` requests whose `Origin` differs from `BETTER_AUTH_URL` (now `403`).
6. **Diagnostics became the LCP element.** The client-only diagnostics text was the largest element and pushed LCP to 3.7 s in local Lighthouse. Fix: show one status line, with details behind a tap.
7. **Hydration mismatch risk.** In Node 21+ `navigator` exists during static rendering, so rendering `navigator.userAgent` would render "Node.js" on the server. Fix: client-only values go through `useEffect` state.
8. **The TypeScript stub type collapsed to `never`.** TypeScript resolves `@/lib/liff` to the native stub, whose `const bootUrl = ''` narrowed to `never`. Fix: explicit wide types in the stub.

## Measurements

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

**Requests: 12** (HTML, CSS, 5 JS, 2 fonts, favicon, `/api/auth/get-session`, `/api/me`).

What makes up `entry` (source-map attribution):

| Package | Share |
|---|---|
| expo-router | 39% (450 KB raw; includes bottom-tabs, stack and react-navigation even though only a Stack is used) |
| react-native-web | 25% |
| react-dom | 18% |
| everything else | under 2% each |

Expo's experimental tree shaking (`EXPO_UNSTABLE_TREE_SHAKING=1`) saves only 6 KB gzip.

The Vite baseline ships **106.5 KB gzip** JS in 1 file (92 KB Brotli), with 6 requests.

### Load timing: LOCAL ONLY (`wrangler dev` on localhost, not the edge)

Method: `tools/measure.mjs`, headless Chrome 159.0.8154.59, Moto G Power user agent and viewport, cold cache and fresh cookies, DevTools network presets plus CPU throttling, median of 3. "Interactive" is the `bee:hydrated` mark: the root layout's first effect after hydration, after which taps work. TTFB is mostly the emulated network latency.

| Profile | Build | FCP | LCP | Interactive | TBT | JS on the wire | Requests |
|---|---|---|---|---|---|---|---|
| Low-end Android: Slow 4G + 6x CPU | **Expo** | 1.41 s | 1.41 s | **3.91 s** | 132 ms | 380 KB | 12 |
| | Vite | 2.08 s | 2.08 s | **2.07 s** | 4 ms | 107 KB | 6 |
| Mid-range Android: Fast 4G + 4x CPU | **Expo** | 0.52 s | 0.63 s | **0.97 s** | 67 ms | 380 KB | 12 |
| | Vite | 0.59 s | 0.59 s | **0.58 s** | 0 ms | 107 KB | 6 |

Lighthouse 13.8.0, mobile, simulated throttling (Slow 4G, 4x CPU), local:

| Build | Score | FCP | LCP | TBT | CLS | TTI |
|---|---|---|---|---|---|---|
| Expo | **100** | 0.6 s | 0.6 s | 60 ms | 0.013 | 3.6 s |
| Vite | 100 | 0.8 s | 0.8 s | 0 ms | 0.018 | 0.8 s |

(The first Lighthouse run, before the diagnostics fix, scored 90 with LCP 3.7 s.) **Local Lighthouse is optimistic** because TTFB is about 0. The deployed numbers will be lower; that is what check 1 of the verdict is for. Raw JSON: `measurements/local-expo.json` and `measurements/local-vite.json`.

### How to measure the deployed URL

```sh
# tools need puppeteer-core + lighthouse; install them outside the repo, e.g. in a scratch dir:
#   bun add puppeteer-core lighthouse   (then run the copies of tools/*.mjs from there)
node measure.mjs https://beeready-dev.myinternal.workers.dev/ 3 live-expo.json
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  lighthouse https://beeready-dev.myinternal.workers.dev/ --only-categories=performance \
  --form-factor=mobile --throttling-method=simulate --output=json --output-path=lh-live.json
# gzip size as served by the edge:
curl -s -H 'Accept-Encoding: gzip' -o /dev/null -w '%{size_download}\n' https://beeready-dev.myinternal.workers.dev/_expo/static/js/web/entry-<hash>.js
```

LINE's guideline: Lighthouse Performance 50 or above, measured in production and without running LINE Login (https://developers.line.biz/en/docs/line-mini-app/develop/performance-guidelines/).

## Gotchas

### LIFF init and Expo Router

- **SDK 58 splits routes into async chunks on web by default** (async routes are stable and on by default). The root layout is its own chunk, so "call `liff.init()` from the root layout" does *not* automatically mean "before the router starts". It works because:
  - the layout chunk and the LIFF code in `__common` are preloaded and evaluated before Expo Router's first history write;
  - that write keeps the URL unchanged.
  
  Both facts are measured, not assumed (`tools/probe-url.mjs`). If a future SDK changes either, move `startLiff()` into a custom entry file that runs before `expo-router/entry`.
- **LIFF reads the URL asynchronously.** Inside LINE, `liff.init()` waits for the native bridge's `ready` event, then reads `location.hash` (`access_token`, `context_token`, `feature_token`, `id_token`). It reads `location.search` for `liff.state` even later. Anything that rewrites the URL during that window (a router redirect, `router.replace`, a `<Redirect>` in a layout) breaks login with "Failed to parse feature_token or access_token". Rule: **no redirects or URL cleanup until LIFF status is `ready`.**
- **The `liff.state` deep link causes a full page load.** LIFF handles `liff.state` with `location.replace(<endpoint>/<path>)` and never resolves `init()`, so the page loads twice. A pre-paint inline script in `+html.tsx` hides `#root` and shows a spinner while `liff.state` is in the URL, so users do not see the home screen flash. It uses no React state, so hydration is unaffected. Deep links into the MINI App therefore cost one extra HTML round trip. JS is cached, so it is small.
- **Use the pluggable SDK** (`@line/liff/core` plus only the plugins you call). Even so, LIFF is about 110 KB raw, roughly 30 KB gzip, because init pulls in sub-window and message-bus.
- **In a normal browser,** `liff.init()` resolves with `isInClient() === false`, and sign-in uses Better Auth's redirect instead of `liff.login()`. One login code path outside LINE, one inside.

### Better Auth and the LINE ID token

- **Audience.** Better Auth's LINE provider verifies ID tokens by `POST https://api.line.me/oauth2/v2.1/verify` with `client_id = LINE_CHANNEL_ID`, then checks `aud === clientId`. The LIFF app must therefore belong to the same LINE Login channel whose ID is in `LINE_CHANNEL_ID`.
- **The MINI App will have a different channel ID.** When the real LINE MINI App channel is approved, its ID tokens will have `aud = <MINI App channel ID>`, while web login outside LINE keeps using the LINE Login channel. Better Auth's `line` provider takes one `clientId`. Expect to register a second provider (Better Auth's generic OAuth, or a custom provider with id `line-miniapp`) or a small custom `verifyIdToken` that accepts both audiences.
- **Nonce.** The provider rejects tokens whose `nonce` claim does not match the `nonce` sent in the request. The client sends the token's own nonce (`liff.getDecodedIDToken().nonce`) if there is one. It is not yet confirmed whether LIFF tokens carry a nonce; the first real sign-in will show it.
- **Latency.** Each in-LINE sign-in costs one round trip from the Worker to `api.line.me` (about 280 ms from local `wrangler dev` on this Mac; to be re-measured from the edge). It happens only at sign-in. Later requests use the session cookie, and the 5-minute cookie cache keeps most of them off D1.
- **Expiry (not yet tested).** LIFF ID tokens expire. If `/verify` rejects an expired token, the home screen shows the error text. How to recover inside LINE, where `liff.login()` is not used, is still to be decided once it happens on a real device.

### D1 migrations

- **No native D1 adapter in Better Auth.** It runs through `drizzleAdapter(drizzle(env.DB), {provider: "sqlite", transaction: false})`. D1 has no interactive transactions.
- **Pipeline:**
  1. `bun run auth:schema` (Better Auth CLI writes `src/db/auth-schema.ts`).
  2. `bun run db:generate` (drizzle-kit writes `migrations/NNNN_*.sql`).
  3. `bun run db:migrate:local|dev|staging` (`wrangler d1 migrations apply`, tracked in the `d1_migrations` table).
  
  Wrangler ignores drizzle-kit's `migrations/meta/` folder.
- **One auth instance per request.** Bindings only exist per request, so `createAuth(env)` runs per request. If profiling shows that initialisation cost matters, cache the instance per isolate.
- **Local state.** `wrangler dev` keeps local D1 state in `.wrangler/state`. Two `wrangler dev` processes on the same state directory crash with `SQLITE_BUSY`; use `--persist-to` to separate them.

### Cloudflare Workers static assets

- Use `run_worker_first: ["/api/*"]`, so only API calls invoke the Worker and the HTML/JS/fonts are served straight from the asset store.
- Paths containing `@` are 307-redirected (see "What broke", item 1).
- `not_found_handling: "404-page"` needs a `404.html`. Expo writes `+not-found.html`, so the export script copies it and removes `_sitemap.html`.
- The Worker bundle (Better Auth, Hono, Drizzle) is 2.0 MB raw / 380 KB gzip, under the limits.

### Bun (owner switched from pnpm mid-spike)

- Bun workspaces work with Expo SDK 58 and Metro. I used `linker = "hoisted"` (`bunfig.toml`) for the same reason Expo's docs give for pnpm's `nodeLinker: hoisted`. Isolated installs were not tried.
- `trustedDependencies` must list `esbuild` and `workerd`, or their postinstall scripts do not run.
- Hoisting picks one copy of shared tooling packages. That is how jiti 1 shadowed jiti 2 (item 4 above); watch for the same with other peer-dependency tools.
- Wrangler and the Expo CLI run on Node through `bunx`. No Bun-only APIs are used in Worker code.

## Turning on LINE sign-in (the owner's last step)

1. **LINE Developers Console.**
   - Create a provider, then a **LINE Login** channel (region Thailand, app type Web app). Developing status is fine; add other testers under Roles.
   - Under LINE Login, set the callback URLs:
     - `https://beeready-dev.myinternal.workers.dev/api/auth/callback/line`
     - `https://beeready-staging.myinternal.workers.dev/api/auth/callback/line`
   - Under LIFF, add two apps (dev and staging). For each: Size Full, Endpoint URL `https://beeready-<env>.myinternal.workers.dev/`, scopes `openid` and `profile` only, Add friend option Off.
2. **Put the values in the repo:**
   - `apps/worker/wrangler.jsonc`: set `LINE_CHANNEL_ID` in both envs.
   - `apps/app/src/lib/config.ts`: add the two hostname → LIFF ID entries to `LIFF_ID_BY_HOST`. LIFF IDs are public.
   - `apps/worker/.dev.vars`: set `LINE_CHANNEL_SECRET=` (gitignored; never commit it).
3. **Redeploy:** `cd apps/worker && ./scripts/provision.sh dev && ./scripts/provision.sh staging`. The script uploads the secret with `wrangler secret put` without printing it.

## Device test checklist (for the owner, once deployed and LINE is set up)

- **LIFF URL (inside LINE):** `https://liff.line.me/<dev LIFF ID>`. Send it to yourself in a LINE chat and tap it.
- **Deep link:** `https://liff.line.me/<dev LIFF ID>/practice` should open the practice screen, with no flash of the home screen.
- **Plain web URL (Safari/Chrome, including iPad):** `https://beeready-dev.myinternal.workers.dev/`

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
cp .dev.vars.example .dev.vars                       # fill BETTER_AUTH_SECRET (openssl rand -base64 32)
bun run db:migrate:local
bun run dev                                          # http://localhost:8787 (Worker + assets + API)
```
