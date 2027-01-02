# BeeReady: first free version (v1)

Date: 2026-12-11 (status updated 2027-01-02; baseline commit `e58d012` from 2026-12-30). This report covers the ก.พ. ภาค ก v1 as it was built then; later changes are listed under "Since v1", "Wave 0–3 hardening & performance audit", and in the pull requests.

**Since v1 (as of 2026-12-30, commit `e58d012`):**
- The code is on GitHub (`mygogocash/beeready`) and lands through pull requests with CI and CodeRabbit, then auto-merges ([CONTRIBUTING.md](CONTRIBUTING.md)). Dev deploys from `main` through GitHub Actions.
- Merged: CI/CD (#1), admin fixes and pack import (#2, #3), dependency patches (#4), delete my account, download my data, in-app browsers, home screen and maintenance mode (#10, below), private question batch import (#13), ครูผู้ช่วย product with Honey & Cocoa UI kit and legal pages (#16), security headers and admin media hardening (#17, #20), proprietary license (#19), domain and email plan (#21, #22; see README), Loopo admin studio behind Cloudflare Access (#23), bee illustration updates (#24/#43), one-time passes and daily free round (#28), production mode and runbook (#29), A4 lesson printing (#32), admin kru content & settings studio (#33–#40), login/register polish (#41), and social-poster scheduling/insights hardening (through #301, `e58d012`).
- Sprint 1 hardening & open tickets (`#44`–`#50`): mistake notebook (`#44`), per-subject pass lines (`#45`), daily plan & strict Bangkok streak (`#46`), email verification & password reset (`#47`), LINE login (`#48`), Stripe one-time pass checkout UI on `/kru/plans` (`#49`), 2-device session limit & active devices (`#50`), email-verification binding fix, streaming body caps, separate `SETTINGS_WRITE_TOKEN`, admin media/RBAC/CSRF/Access fail-closed hardening, Worker/admin observability traces, and CI built-bundle + admin build checks. See README for the current status.
- Wave 2 (private R2 question bank & syllabus expansion):
  - **Private R2 content (`KRU_CONTENT_R2`):** `beeready-kru-content-{dev,staging,prod}` holding `kru/live/manifest.json` (pointer) and immutable `kru/releases/<version>/...` shards (updated in Wave 3), with cached in-memory loading and safe fallback to the 4 bundled sets when missing or invalid. `apps/worker/scripts/provision.sh` performs a non-destructive bucket check and prints create/upload commands.
  - **Importer CLI (`scripts/import-drive-qbank.ts`):** converts Drive Golden Seed JSONL + `engine_600m.py` + `flashcards.jsonl` into verified R2 shards (`bun run qbank:fixture`, `--source`, `--engine`, `--engine-sha256`, `--major-count`, `--verify`, `--seed-local`, `--dry-run`, explicit `--upload --bucket --confirm-remote-upload`). Raw Drive files and `.cache/` output are never committed.
  - **14 teaching majors & syllabus:** `major-01`–`major-14` (`MAJOR_01`–`MAJOR_14`) stored in `profile.majorId`; expanded topics for `CAT01`, `CAT03` (keeping legacy `a-teacher-*`), `CAT04`, `CAT05`, and Part C `c-sjt`.
  - **Review field separation & flashcards:** `difficulty` (1–5) is public; `refRule` and `trapNote` are answer-only (`ANSWER_FIELDS`) and verified absent from public packs and built HTML payloads in `packages/shared/test/answer-key.test.ts` (along with `ref_rule` / `trap_note` aliases). New API routes `GET /api/kru/catalog`, `GET /api/kru/flashcards`, and UI route `/kru/flashcards`.
  - **External secrets & manual R2 upload:** `RESEND_API_KEY`, `EMAIL_VERIFY_SINCE`, `SETTINGS_WRITE_TOKEN`, `REPORTS_READ_TOKEN`, scoped admin tokens, `STRIPE_*`, `LINE_CHANNEL_SECRET`, and `GOOGLE_CLIENT_SECRET` stay outside git as Cloudflare Worker secrets; remote R2 bucket creation and shard uploads remain manual steps via `cf r2 buckets create` and `scripts/import-drive-qbank.ts --upload --bucket`.

**Wave 0–3 hardening & performance audit (local working tree on top of `e58d012`; not yet committed/deployed):**

Measured asset & bundle reductions (exact bytes measured in repo):
| Asset / Surface | Before | After | Delta |
| --- | ---: | ---: | ---: |
| `apps/app/public/landing-classic.html` (Brotli-11, Wave 0/1 prior to inline WOFF2 `@font-face`) | `105,342 B` (`272,555 B` raw) | `33,808 B` | **`-67.91%`** |
| `apps/app/public/landing-classic.html` (Brotli-11, current working tree with inline `/fonts/*.woff2` `@font-face`, zero Google Fonts) | `105,342 B` (`272,555 B` raw) | `33,914 B` (`175,372 B` raw) | **`-67.80%`** |
| App web fonts (`apps/app/public/fonts/*.woff2`, 8 subsetted Thai+Latin files vs `.ttf`) | `603,432 B` | `139,840 B` | **`-463,592 B` (`-76.8%`)** |
| Admin web fonts (`apps/admin/src/studio/fonts/*.woff2`, 3 subsetted Thai+Latin files vs `.ttf`) | `248,752 B` | `60,356 B` | **`-188,396 B` (`-75.7%`)** |
| Combined web fonts (11 WOFF2 files, valid `wOF2`) | `852,184 B` | `200,196 B` | **`-651,988 B` (`-76.5%`)** |
| Admin static brand SVGs (`apps/admin/public/brand/`) | base64 JS module | `logo-color.svg` (`6,479 B`) + `logo-square.svg` (`6,515 B`) | static cached SVG |

Key Wave 0–3 changes by area:
- **Worker security & auth:**
  - Migration `0028_security_hardening.sql` (29 SQL migrations total: `0000`–`0028`): `revoked_payment_intent` closes out-of-order Stripe refund/dispute races; `r2_purge` + `r2_purge_retry_at_idx` queues failed/overflow `SLIP_R2` deletions in `user-deletion.ts` and drains them in `finishPurges()`.
  - `auth.ts`: fast WebCrypto+D1 `verifySessionFast()` matching Better Auth 1.7.30 signed cookies (single `session JOIN user` query, cached `CryptoKey`, constant-time HMAC compare), 4-table `authSchema` in `createAuth()`, `push_token` purge on password reset/change, and strict `isValidCallbackURL()`.
  - `auth-options.ts` / `auth-extensions.ts` / `index.ts`: S256 PKCE required for native auth handoff (`/api/auth/native/{start,complete,exchange}` and optional `codeChallenge` on `/api/auth/phone/firebase`), `L9` cookie-clearing fix, `disabledPaths` (`/list-sessions`, `/get-access-token`, `/refresh-token`), `encryptOAuthTokens: true`, global `WSEC-23` CSRF origin/header check, LINE `iss` validation, Firebase JWKS refresh cooldown/single-flight, and `kru/mail.ts` `bee` slug + safe-URL enforcement.
  - `security-headers.ts` & `maintenance.ts`: enforced HTML CSP (`frame-ancestors 'none'; object-src 'none'; base-uri 'self'`), staged `HTML_CSP_REPORT_ONLY` (self-hosted fonts only, zero Google Fonts), and `MAINTENANCE_CSP`.
  - `apps/social-poster/src/security.ts`: `STATUS_TOKEN` Bearer gate (fails closed `404`), optional `MEDIA_SIGNING_SECRET` expiring URLs, and optional `META_APP_SECRET` `appsecret_proof`.
- **Worker performance & scale:**
  - Migration `0027_perf_indexes.sql`: composite/covering/partial indexes, redundant index cleanup, `notice_pref.nudge_on`, and `is_anonymous` backfill.
  - Wave 3: `KRU_R2_PREFIX_RE` + `releasePrefix` support (`packages/shared/src/kru/r2-schema.ts`, `content-r2.ts`); lazy initialization of bundled JSON maps (`apps/worker/src/content.ts`, `kru/content.ts`); `kru_question_blobs` content-deduplicated attempt snapshots (`kru/store.ts`, `KRU_SCHEMA_VERSION = 3`, no `PRAGMA user_version`); streaming `ReadableStream` output on `/api/kru/print/all`; optional `NOTICE_QUEUE` batching and `D1_READ_REPLICATION` (`d1Read` `withSession`); `provision.sh` `--confirm-remote-upload` guard and dedicated `beeready-slips-*` provisioning.
- **Admin security, strictness & bundle:**
  - `strictNullChecks: true` in `apps/admin/tsconfig.json`, `isAllowedWorkerUrl` host/origin pinning + credential/fragment rejection, `SLUG_RE` in `kru-import.ts`, `disableDuplicate: true` on all 9 collections, `20270102_000000_questions_composite_indexes.ts` migration, and `mkdtempSync` temp dir in `smoke-admin.ts`.
  - Wave 3: `APP_WORKER` service binding in `apps/admin/wrangler.jsonc` with transparent HTTPS fallback, scoped admin tokens (`ADMIN_READ_TOKEN`, `ADMIN_SLIPS_TOKEN`, `ADMIN_LEARNER_MUTATE_TOKEN`) + `X-Admin-Operator` audit logging, `NEXT_BUILD_CPUS` build parameterization (default `1`), `WeakMap` 60s TTL cache for `loadCatalog(staff)`, bounded concurrency (`maxConcurrency = 5`) in `chunkedFindByIds`, regenerated `importMap.js`, and `/brand/` cache header in `apps/admin/worker.mjs`.
- **App performance, code-splitting & security:**
  - Zero `fonts.googleapis.com` / `fonts.gstatic.com` / `Mali` references across app HTML/CSS/print/checkout; `/fonts/*` cached 30 days (`max-age=2592000, s-maxage=2592000`) with `nosniff`; WOFF2 `<link rel="preload">` in `+html.tsx`.
  - Reset-password token moved to `sessionStorage['br-reset-token']` and scrubbed from the URL before analytics/React boot (`+html.tsx`, `reset-password.tsx`).
  - Client S256 PKCE in `components/kru/auth.tsx` and `phone-auth.tsx` (with FIPS 180-4 fallback for Hermes).
  - Decoupled `kru-device-state.ts` and `liff-state.ts`, lazy `LegacyHome`, dynamic `kru-print` import, `native-storage.ts` `LAZY_PREFIXES` (`br:bee.kru-ink.`, `br:bee.kru-portfolio.`), `BrandMark` replacing 74 KB `logo.png`, shared `matchMedia` / `IntersectionObserver`, compositor-only CSS `@keyframes`, `ink.ts` cached AABB bounds, and narrowed `@beeready/shared` barrel exports.
  - Wave 3 follow-ups: `kru-portfolio.ts` async native storage hydration + `./kru-device-state` imports, dynamic `import('@/lib/liff')` in `components/kru/auth.tsx`, and `Platform.OS === 'web'` branch in `cookie-consent.tsx`.
- **Tooling, scripts & governance:**
  - `scripts/import-drive-qbank.ts`: uploads immutable shards under `kru/releases/<version>/...` first and swaps `kru/live/manifest.json` last, adds `--dry-run` and `--engine-sha256 <hex>`, and invokes local `node_modules/.bin/wrangler` directly.
  - `scripts/book-ocr-vision.swift` + `scripts/book-ocr.ts` + `scripts/book-ocr.test.ts`: `--batch-stdin` NDJSON mode with `autoreleasepool` and flushed stdout, single-process multi-page OCR with automatic per-page fallback.
  - `tsconfig.tooling.json` (`exclude: ["scripts/**/*.test.ts"]`) wired into root `package.json` `"typecheck"` (fixed `scripts/build-scenes.ts` TS2322 and `scripts/verify-lesson-guide.ts` TS2430; `bunx tsc --noEmit -p tsconfig.tooling.json` exits `0`).
  - `tools/{screens,probe-url,measure,browser-path}.mjs`: ported from uninstalled `puppeteer-core` to `@playwright/test` with `try/finally` browser/context cleanup (`node --check tools/*.mjs` exits `0`).
  - Governance: `.github/CODEOWNERS`, `.github/dependabot.yml`, `SECURITY.md`, and `biome.json`.
  - See [PRODUCTION.md](PRODUCTION.md) ("Wave 0–3 manual cloud-ops cutover checklist") for dedicated `beeready-slips-*` R2 buckets, scoped tokens, Access service tokens, `STATUS_TOKEN`, GitHub `preview`/`production` environment secrets, optional `NOTICE_QUEUE`/`D1_READ_REPLICATION`, `EMAIL_VERIFICATION=on`, and CSP rollout.

**Status:** live on dev and staging (with production redirecting root ก.พ. pages to `/kru`) as of commit `e58d012`; Wave 0–3 changes above await PR review, merge, and manual cloud-ops cutover. Google and LINE sign-in are implemented and gated by their respective OAuth client credentials.

**Hardening (same day, commits `856103d`, `dc2f027`, `a4e508c`):** the answer key now stays on the server, the exam format is checked against the official OCSC announcement, and a daily job deletes guests inactive for 90 days. See "Hardening" below.

| | dev | staging |
|---|---|---|
| App | https://beeready-dev.myinternal.workers.dev/ | https://beeready-staging.myinternal.workers.dev/ |
| Worker / D1 | `beeready-dev` / `beeready-dev` (`e64fae69-…`) | `beeready-staging` / `beeready-staging` (`1ee1a693-…`) |
| D1 migrations (repo) | `0000_init` through `0028_security_hardening` (29 files; baseline v1 snapshot had 11) | same |
| Deployed version | `8c93a6b5` (baseline v1 snapshot) | `545c7df1` (baseline v1 snapshot) |
| Cron Triggers | `17 20 * * *` (03:17 Bangkok, daily cleanup), `47 * * * *` (hourly purge queue) | same |

Both are on the GoGoCash account and are deployed with `apps/worker/scripts/provision.sh dev|staging` (cf CLI).

## What to try (phone and iPad)

1. **First visit.** Open the URL in Safari or Chrome. You go straight to onboarding with no sign-up: the bee asks one question per screen.
   - The exam: ก.พ. ภาค ก ปริญญาตรี; the others say "เร็ว ๆ นี้".
   - The exam date (or "ยังไม่ทราบวันสอบ").
   - Start from scratch or take the 10-question placement quiz.
   - A daily goal of 10, 20 or 30.
2. **Home (เรียน).** It shows days to the exam, streak and readiness %, and the daily-goal bar. Switch subjects with the tabs. The current unit has a "เริ่ม" button; on iPad the unit detail sits beside the path.
3. **A lesson.**
   - The key term is highlighted, and "ตรวจคำตอบ" stays disabled until you pick an answer.
   - Try the bulb (hint) and the flag (report a question).
   - Get one wrong to see the right answer and its explanation in the bottom panel. The answer comes from the server when you press ตรวจคำตอบ (the button shows "กำลังตรวจ…" for a moment).
   - Five correct answers in a row shows the combo badge.
   - The end screen shows accuracy, XP and streak; then you are back on the path with the next unit open.
4. **Mock exam (ฝึก → ข้อสอบเสมือนจริง).** 30 questions in 54 minutes (proportional to the real 3 hours; the intro card shows the official marks and time).
   - Answer some questions, flag one, and jump with the question grid (a sheet on phone, a side panel on iPad).
   - Reload the page: the exam resumes with the clock still running.
   - Submit through the confirm step.
5. **Results.** The server scores the mock; the page waits for it (with a retry when offline).
   - The score and pass/fail by the OCSC rule (every subject must pass).
   - Per-subject bars against the pass marks, and per-topic scores.
   - The weakest topics with "ฝึกจุดอ่อนเหล่านี้เลย".
   - The answer review.
   - "แชร์ผลสอบ", which opens the share sheet on phones and copies a link elsewhere.
6. **ฉัน.** The guest badge, stats, exam settings (แก้ไข), and "ล้างความคืบหน้า" under "เริ่มใหม่ทั้งหมด" (erases progress). The Google button shows "เร็ว ๆ นี้" until Google is switched on.

## What was built

### Sign-in: guest first, Google later
- **Guest sessions.** Better Auth's anonymous plugin creates a guest on first load: a D1 user with `is_anonymous` (migration `0001`), a one-year session and a 5-minute cookie cache. Guest sign-up is rate-limited to 30 a minute per IP with a Workers rate-limit binding.
- **Google provider.** It is registered only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` both exist; `/api/features` tells the app.
- **Guest to Google.** When a guest signs in with Google, the anonymous plugin's `onLinkAccount` moves the guest's Durable Object into the Google user's object and erases the guest's:
  - `exportData` → `importData` (merge: the profile is kept, unlocks are combined, attempts are de-duplicated by ID);
  - Better Auth then deletes the anonymous user.
- **LINE** login is implemented (`apps/worker/src/auth-options.ts`, `#48`) and stays off until a real `LINE_CHANNEL_ID` and `LINE_CHANNEL_SECRET` are configured. The root layout no longer imports LIFF, which keeps it out of the bundle.

### Progress: one Durable Object per user
- **Storage.** `UserProgress` is SQLite-backed and keyed by the Better Auth user ID. The Worker reaches it through `ctx.exports.UserProgress` (cf config `exports`), so no binding is needed. D1 is used for Better Auth only.
- **One write per set.** A finished lesson, drill, placement quiz or mock exam is one RPC and one transaction. Its answers are stored as JSON on the attempt row, so a 30-question mock is one write.
- **Derived data:**
  - topic stats, active days, unit bests and stars;
  - running totals (schema v2);
  - streak (Bangkok days);
  - readiness: topic mastery weighted by each subject's marks;
  - the last 5 mocks;
  - placement unlocks.
- **API:**
  - `GET /api/features`, `GET /api/me`, `GET /api/progress`;
  - `PUT /api/profile`;
  - `POST /api/attempts`: scored on the server from the bundled packs; idempotent by attempt ID; finish time clamped to the last 7 days;
  - `GET /api/check`: practice feedback for one answer (see "Hardening");
  - `POST /api/reports`, `POST /api/progress/reset`.
  - An origin check rejects cross-site writes.
- **The app is offline-tolerant**, within what a server-held answer key allows.
  - A finished set is queued and sent; a lesson's score is shown at once (each answer was already checked by the server), a mock or placement score appears when the server answers.
  - The home path, streak and XP update without waiting, using the server summary plus the pending sets.
  - Sets the server rejects for good are dropped, so they don't block the queue.
  - Practice feedback needs the network: each check is one request. Offline, the lesson shows a retry message.

### Content: the OCSC structure and original sample questions
- **Structure check.** Checked against the official OCSC announcement; see "Hardening → 2. Exam format" for the source, the date and what changed. The catalog (`apps/app/public/packs/catalog.v1.json`) models what it states:
  - วิชาความสามารถในการคิดวิเคราะห์ 100 marks (language, abstract, quantitative);
  - ภาษาอังกฤษ 50;
  - ความรู้และลักษณะการเป็นข้าราชการที่ดี 50;
  - pass marks for ป.ตรี of 60% / 50% / 60%, all in one sitting of 3 hours.
- **Not official.** The question counts (50/25/25) are widely reported but appear in no OCSC document I could read. They are marked unconfirmed in the catalog (`"unconfirmed": ["questionCount"]`) and in the app.
- **Questions.** All are original and marked `sample: true`:
  - analytic 30, English 20 (Thai explanations), civil-service 20;
  - a 30-question mock with a proportional timer (54 min, from 180 min per 100 questions).
  - Each subject is split into units (4–6 per subject), and the placement quiz uses 10 of the practice questions.
  - None is copied from past papers or question books.
- **Answers double-checked.** A second pass solved all 100 questions independently and checked the civil-service facts against the statutes. No answer key was wrong. One mock question (m1-09) was rewritten because it tested nothing. Several hints that gave the answer away and a few imprecise legal wordings (ม.5 of the tort act, ม.44 of the administrative procedure act) were fixed.
- **Versioned packs.** The source packs, with answers and explanations, are in `content/packs/ocsc-a/<subject>.v2.json` and are bundled into the Worker only. `bun run packs` writes the public copies (`apps/app/public/packs/ocsc-a/*.v2.json`, no answers) that the browser downloads, served with `Cache-Control: public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400`. The catalog is bundled into the app and the Worker.

### Screens and look
- **Onboarding.** One question per screen, with the mascot's speech bubble, a thin progress bar and one big bottom button. A pre-paint inline script sends first-time visitors to `/welcome` before anything renders, so the wrong page never flashes.
- **Home and tabs.**
  - A path per subject with unit nodes: done with stars, skipped by placement, current with "เริ่ม", or locked.
  - The header shows days to the exam, streak and readiness.
  - Tabs เรียน, ฝึก, อันดับ (placeholder) and ฉัน.
- **Practice mode.** As described under "What to try".
- **Mock exam.** It works like the e-Exam: no feedback until submit, a countdown that resumes after a reload, the grid with flag-for-review, confirm before submit, and auto-submit at 0.
- **Results.** As described under "What to try".
- **Phone first, at a 360 px baseline.** On tablet (≥ 768 px):
  - lessons sit in a centred 600 px column;
  - the mock exam has two columns (question and grid);
  - home shows the path and unit detail side by side.
  - These use Tailwind `md:` classes, which are CSS media queries on web, so the static HTML is already right.
- **Look.**
  - Noto Sans Thai with line heights of 1.6–1.65 built into every font size; no ALL-CAPS buttons.
  - An original SVG bee mascot (4 moods) and SVG icons, inline on web.
  - Deep navy primary, honey accents, warm off-white background. Nothing is taken from Duolingo or Mimo.

## Hardening: answer key on the server, official exam format, guest clean-up

Three commits on top of v1, each with tests, all live on dev and staging.

### 1. The answer key stays on the server (`dc2f027`)
- **Packs without answers.** The browser only ever gets public packs: question ID, subject, topic, passage, table, prompt, choices, hint and `sample`. They are built from `content/packs` by `scripts/build-packs.ts` with an allow-list (`toPublicPack` in `packages/shared/src/content.ts`), so a new field stays private unless it is added to the list on purpose. `bun run packs:check` fails if the public copies drift, and `export:web` rebuilds them first. The pack version went from v1 to v2, so a cached v1 pack (which had answers) is never used again; the v1 URLs now return 404.
- **Practice feedback: `GET /api/check?q=<id>&c=<choice>`.** It returns `{ correct, answerIndex, explanation }` for one practice question. Only questions in the practice packs of available exams can be checked; mock questions return 404 (`not_checkable`). It needs a session, is rate-limited to 60 checks a minute per user (Workers rate-limit binding `ANSWER_CHECK_LIMIT`; 429 with `Retry-After: 60` after that), and is `Cache-Control: private, max-age=3600`, so retrying a lesson with the same choices costs no request and no shared cache holds it. On live dev it answers in 45–95 ms from Bangkok.
- **Mock exams and placement** still give no feedback until submit. The browser sends the answers unscored; the server scores them and returns the score with a `review` of that set's questions (answer and explanation). Results and the placement result wait for the server, with a retry when offline. Lessons and drills get no `review`.
- **Tests that guard it.**
  - `packages/shared/test/answer-key.test.ts`: every public pack has no `answerIndex` or `explanation` and only allow-listed fields; public packs equal `toPublicPack(source)`; no stray pack files; when `apps/app/dist` exists, its packs are clean and no explanation text appears in any built JS or HTML (with a positive control so the check cannot pass by reading nothing).
  - `apps/worker/test/answer-key.test.ts`: the check endpoint (auth, right and wrong answers, every practice question checkable, no mock question checkable, bad input, the 60-a-minute limit), mock and placement reviews (also on a duplicate submit), no review for lessons and drills, and a sweep of API responses for leaked answer fields.
  - The Playwright test "answer key stays on the server" repeats the pack and bundle checks against the running site, and checks that v1 packs and the old `sample-5.json` return 404.

### 2. Exam format from the official OCSC announcement (`856103d`)
- **Source.** ประกาศสำนักงาน ก.พ. เรื่อง รับสมัครสอบเพื่อวัดความรู้ความสามารถทั่วไปด้วยระบบอิเล็กทรอนิกส์ ประจำปี ๒๕๗๐, ประกาศ ณ วันที่ 27 พฤศจิกายน 2569 (2026-11-27), 14 pages: https://s3-bkk.nipa.cloud/job3ocsc-pub/OcscNews/326901_20261127_01.pdf (a scanned PDF; I read the rendered pages).
  - Section 6 (page 7): the subjects and full marks: คิดวิเคราะห์ 100 (language, abstract, quantitative), ภาษาอังกฤษ 50, ความรู้และลักษณะการเป็นข้าราชการที่ดี 50, total 200.
  - Section 7 (page 8): pass marks: below bachelor and bachelor 60% / 50% / 60%; master 65% / 50% / 60%.
  - Attachment 3 (page 14), notes 2–3: morning sittings 09.00–12.00 and afternoon sittings 14.30–17.30, so each sitting is 3 hours.
- **Cross-check.** The OCSC exam introduction page, https://www.ocsc.go.th/general-exam/general-exam-intro/ (read 2026-12-11), states the same subjects, marks and pass marks. It gives no question counts or length.
- **Not in any official source:** the number of questions per subject (50/25/25, 100 in all). No OCSC page or PDF I could read gives it.
- **What changed.** The marks and pass marks in the data already matched, so no data values changed.
  - The 3-hour length is now marked confirmed. The question counts are marked unconfirmed (`"unconfirmed": ["questionCount"]`, read with `isConfirmed()`), and the catalog cites the PDF first, with the sections.
  - The exam intro has a new card showing the real format: marks per subject and "เวลาสอบ 3 ชั่วโมงต่อรอบ", with "จำนวนข้อ 50/25/25 ข้อ (ยังไม่ยืนยัน ไม่มีในประกาศ)" and the source named.
  - The mock timer stays proportional (30 questions, 54 minutes, from 180 minutes per 100 questions). The timer note says it is an estimate because the count is unconfirmed, and the mock cards say "เวลาตามสัดส่วน".

### 3. Guests inactive for 90 days are deleted (`a4e508c`)
- **What counts as an inactive guest** (`apps/worker/src/guest-cleanup.ts`): `is_anonymous = 1`, a guest-domain email (`temp-…@guest.beeready.invalid`), **no `account` row at all**, and neither the user row nor any session updated in the last 90 days. Better Auth renews a session's `updated_at` when it is used and more than a day old, and every API call checks the session, so this tracks real use. Guests never get an account row; anybody signed in with Google or LINE (or any later provider) has one, so they are never touched.
- **How it runs.** A Cron Trigger at `17 20 * * *` (03:17 Bangkok) calls the Worker's `scheduled()` handler. Each batch of 100 is one D1 transaction that copies the IDs into `guest_purge` (migration `0002`) and deletes the users and their sessions. The Durable Objects are erased afterwards, and each queue row is removed once its object is erased. A run that stops halfway is finished by the next run, and failed erases are retried. At most 5 batches (500 guests) per run keeps it inside an invocation's subrequest budget; the next night continues.
- **Signing in with Google.** A guest who signs in with Google becomes a new user, and Better Auth deletes the guest row itself after their progress is moved. The job only erases objects of user IDs it deleted from D1, so the Google user's progress is never touched.
- **Logs** are one JSON line of counts: `{"event":"guest_cleanup","inactiveDays":90,"dryRun":false,"candidates":…,"deleted":…,"erased":…,"eraseFailed":…,"skipped":…,"batches":…,"more":…}`. No IDs or emails.
- **Dry run.** The job deletes only when `GUEST_CLEANUP_DRY_RUN` is `"false"` (dev, staging and the tests). Any other or missing value only counts and logs. Local `cf dev` is always a dry run.
- **Tests** (`apps/worker/test/guest-cleanup.test.ts`, 10):
  - an inactive guest is deleted with their sessions and progress object, and their browser is signed out;
  - recent guests, and old guests with a recent session, are kept;
  - Google users (however old) are kept, and so are guest-flagged users with an account row or a non-guest email;
  - a dry run counts and changes nothing;
  - batches, the per-run limit and the next run continuing without repeats;
  - **a guest who signs in with Google partway through a run** keeps their progress on the Google user;
  - a guest who comes back partway through a run is kept;
  - an interrupted run's leftovers are erased, and a failed erase is retried next run;
  - the real `scheduled()` handler runs, and its log has counts only.
- **Live state.** Migration `0002` is applied on dev and staging. The oldest guest on either is from 2026-12-11, so the first runs delete nothing.

### 4. Email sign-ups verify their address (PR #16)
- **When.** On a Worker with the `RESEND_API_KEY` secret (dev and staging; it is an undeclared secret, like `MAINTENANCE`). Without it (local `cf dev`, the tests), sign-up signs in at once, as before.
- **What changes.** Better Auth `requireEmailVerification`: sign-up mails a link (Resend, from `noreply@formulal.cc`, or `MAIL_FROM`), valid 24 hours, and signs nobody in. The link only verifies the address and opens the log-in page (`/kru/login?verified=1`); the learner signs in with the password they chose and the missing-profile step resumes registration. Signing in before verifying is refused (`EMAIL_NOT_VERIFIED`) and sends a fresh link. A sign-up with an address that already has an account gets the same answer as a new one (Better Auth's generic answer), so the form no longer tells who has an account (CWE-204). The register page says "if this address has no account yet, we sent a link".
- **Clean-up.** The daily cron deletes email sign-ups still unverified after 3 days (`apps/worker/src/unverified-cleanup.ts`), but only those created after `EMAIL_VERIFY_SINCE` (epoch ms, an undeclared secret set together with `RESEND_API_KEY`): earlier accounts signed in at once and may hold data, so they are never touched, and with it unset nothing is deleted. The mailed link does not sign anyone in (`autoSignInAfterVerification: false`): the owner signs in with the password they chose. A new sign-up for an address that only has an unverified account replaces that account (after `EMAIL_VERIFY_SINCE`), so a pre-registered password never survives the real owner signing up. Residual: an attacker who re-registers after the owner but before the owner clicks the mailed link can still win; binding the link to the account is a follow-up. They can't sign in, so they hold no session, profile or ครูผู้ช่วย data. This frees the address for its owner, also for a first Google sign-in, which an unverified password account with the same email would block (automatic linking stays off, so accounts are never merged). Google sign-in is off in this release.
- **Not yet:** a "forgot password" page.

## Before public launch: delete my account, download my data, in-app browsers, home screen, maintenance

From the checklist.design review. All of it sits behind ฉัน → **บัญชีและข้อมูล** (`/account`) and one section of ฉัน (`src/components/account/me-account-section.tsx`), so ฉัน itself changes in one place.

### Delete my account (ฉัน → บัญชีและข้อมูล → ลบบัญชีและข้อมูล)
- **What the learner sees.** The card lists what is deleted (account and sign-in, progress and stats, practice and mock history, question reports, the copy on this device), says a Google account itself is not touched, suggests downloading the data first and links to `/privacy` (added by the privacy PR; until it merges, the link 404s). The dialog asks them to type **ลบ**; "ลบถาวร" stays disabled until they do. Afterwards: "ลบบัญชีและข้อมูลแล้ว" and **เริ่มต้นใหม่**, which opens onboarding as a new guest.
- **Server** (`POST /api/account/delete`; origin-checked like every write). The body carries the typed word, the **account the learner confirmed** (`userId`) and a random **request ID**. The server checks the session in D1, not the 5-minute cookie cache, and answers 409 `account_changed` if the browser's session is someone else's by now (another tab signed in). Then:
  1. one D1 transaction queues the user ID in `guest_purge`, writes a receipt for the request ID (`account_deletion`, migration `0003`: request ID, erased flag, time; no user ID; kept 7 days) and deletes the user's rows: `PER_USER_TABLES` (`pass`, `promo_claim`), `session`, `account`, then `user`;
  2. erases the user's UserProgress Durable Object (one retry) and leaves a **tombstone** in it: from then on the object refuses every call (`user_deleted` → 401), so a request that passed its session check just before the deletion cannot recreate data afterwards;
  3. returns `{ok: true, progressErased}` with expired session cookies, so the browser is signed out. Nothing after the transaction can turn this into an error.
- **The app** fixes the account when the dialog opens (if another account takes over the tab, the dialog closes and the word must be typed again). It stops syncing before it sends the request (a running sync finishes first); syncs, queued sets and profile saves started before the wipe drop their results; then it clears every `bee.*` key in localStorage. Syncing stays off until the learner taps เริ่มต้นใหม่ or leaves the screen. The request ID is kept per account until a definite answer (also across a reload), so any retry is answered from the first request's receipt. A second tap while a deletion is in flight gets the same answer, and the device is wiped once per deletion.
- **Before confirming,** the dialog says the account and this device's data go at once, and the stored progress goes with them or, if the system has a problem, automatically afterwards, usually within the hour.
- **A lost answer.** If neither try gets an answer, the next sync asks `GET /api/account/deletion?requestId=…` before it creates or adopts any account.
  - No session is needed: the random request ID is the proof. Only a 404 with `no_such_deletion` means there is no receipt. A generic 404 from an older Worker leaves recovery pending.
  - If the account is gone, the same answer expires the browser's session cookies, but only if they hold no live session (checked in D1 in that request), so a sign-in made since then in another tab is never ended. The app then wipes the device as after a normal deletion.
  - If there is no receipt, the answer is final only 5 minutes after the last try ended (a request that is still running could commit). Until then the tab holding that account syncs nothing: it creates, adopts and uploads nothing, and asks again every 30 seconds. The request ID stays until the outcome is final, whichever account the tab shows meanwhile.
  - If the server cannot be asked, the sync stops there, so nothing of the deleted account is uploaded to a new guest.
- **Several tabs.**
  - A deletion leaves a mark in this browser's storage for 7 days: a short one-way fingerprint of the account ID, not the ID. Another open tab still showing that account never writes it back to storage, and drops it, unsent sets included, before its next sync, so nothing of the deleted account reaches the next account.
  - Mock exams in progress (`bee.exam.*`) now record the account that started them. Another account never resumes one, and when a deletion keeps another account's saved state, the deleted account's drafts are removed.
  - If another tab has signed in as another account by the time the answer arrives, the wipe keeps that account's saved state (localStorage is shared) and this tab adopts it.
- **One deletion path.** The guest clean-up and account deletion share `src/user-deletion.ts` (`deleteUsersStatements`, `erasePending`); the clean-up's own behaviour and tests are unchanged.
- **Crash-safe and idempotent.** If the erase fails or the Worker stops after the transaction, a new **hourly** Cron Trigger (`47 * * * *`, purge queue only) erases the object later, and retries every hour; the daily run does a short pass too, whatever the clean-up's dry-run flag. It drains up to 300 rows an hour; an object whose erase fails goes to the back of the queue, so it never holds up the rows behind it. The app then says the rest is erased, usually within the hour. If the response is lost, the app retries once with the same request ID and gets the outcome from the receipt; a retry never claims an erase that the receipt does not record. If the browser is signed in as another account by the time of the retry, the server answers 409 and the app wipes nothing.
- **Other devices.** Writes now check the session in D1 (profile, attempts, reports, reset, delete, export), and the tombstone refuses reads too, so a device still holding a cached session cookie gets 401. Once its cookie cache expires (at most 5 minutes) it becomes a new guest; the Google account's history on that device (unsent sets, cached results) is not handed to the guest. Its exam settings stay, as with any new guest on that device.
- **Logs:** `{"event":"account_deleted","guest":…,"usersDeleted":…,"progressErased":…}`. No IDs or emails. Note that the existing `question_report` log line (Workers Logs) carries the user ID, the report and its note; deleting an account does not reach log entries, which last for the Workers Logs retention period (see Owner decisions).
- **Weekly ranking hook.** Ranking is not on main yet (PR #6 keeps board entries, with display names, in a shared `WeeklyLeaderboard` Durable Object). `deleteAccount` has a marked place for `removeUser()` on the current and previous week boards. `test/user-data.test.ts` fails when a new D1 table, a new table of the progress object or a **new Durable Object class** is not covered by deletion and the export, so whichever PR merges second has to wire it up.

### Download my data (ฉัน → บัญชีและข้อมูล → ดาวน์โหลดข้อมูลของฉัน)
- `GET /api/account/export` returns `beeready-data-YYYY-MM-DD.json` (Bangkok date): format `beeready-data-export`, version 1, a Thai note on what the file holds, then:
  - `account`: name, email (null for guests), guest or not, sign-in methods (provider, account ID, date), sessions (dates, IP address, user agent, which one is this device);
  - `profile`, `stats` (XP, streak, totals, readiness, units, topics, days);
  - `attempts`: each with the learner's own answers (`questionId`, `choice`, `correct`, `timeMs`);
  - `reports`: question reports they sent.
- It never contains the answer key, explanations, tokens or password hashes (tested). Per-question results (`correct`) are only in mock exams and placement, whose review the learner gets after the set. Lessons and drills carry the choices and the total but `correct: null` per question: they are checked one by one through the rate-limited `/api/check`, and an export must not answer that faster (see Owner decisions). There is no review queue on main yet; the guard test lists every progress table and where the export carries it.
- Rate limit: 3 downloads a minute per user (`EXPORT_LIMIT`, namespaces 7121 dev / 7122 staging / 7123 tests); then 429 and a Thai message.
- The request names the account on screen (`?userId=`); another account's session gets 409, and the app never makes a new guest to export instead.
- The page can start a download but cannot tell whether a file was saved (some in-app browsers drop downloads), so it says "เริ่มดาวน์โหลดแล้ว" and also offers **คัดลอกข้อมูล**: the same JSON to the clipboard, in this browser and for this account. Inside LINE and the like, the card says so before the download.

### In-app browsers (LINE, Facebook, Messenger, Instagram, TikTok)
- Detected from the user agent (`packages/shared/src/in-app-browser.ts`, 30 tests with real UA strings, including Safari, Chrome, Samsung Internet, Firefox and desktop browsers that must not be flagged).
- **Practice never warns.** Tapping "เข้าสู่ระบบด้วย Google" opens a sheet instead of a sign-in Google would refuse ("disallowed_useragent"). ฉัน shows a small notice once per device.
- **Open in Safari/Chrome:** LINE gets `?openExternalBrowser=1` (iOS and Android); other apps on Android get an `intent:` URL for Chrome with a web fallback; Facebook, Messenger, Instagram and TikTok on iPhone cannot be opened from a link, so the sheet shows the menu steps. Every sheet has **คัดลอกลิงก์**.
- The sheet says that guest progress made inside the app does not move to Safari/Chrome (each has its own cookies).

### Add to home screen
- `apps/app/public/manifest.webmanifest`: name "BeeReady · เตรียมสอบ ก.พ. ภาค ก", short name **บีเรดดี้**, `lang` th, `display` standalone, `start_url` and `scope` "/", theme and background `#FBF7EF`, icons 192 and 512 (any and maskable). `apple-touch-icon` (180) and the iOS meta tags are in `+html.tsx`. The icons and the favicon are drawn from the mascot by `node tools/make-icons.mjs` (system Chrome via Playwright).
- **No service worker.** Chrome no longer needs one to offer installation, and a cached app shell would outlive deploys; `/api` and answers are never cached.
- The **เพิ่มไว้หน้าจอหลัก** card in ฉัน uses Chrome's install prompt when the browser offers one (`beforeinstallprompt`, caught by a pre-paint script), the Share-menu steps on iPhone and iPad, and the menu steps on other Android browsers. It is hidden once opened from the home screen, inside in-app browsers, on desktops without the prompt, and after ×.

### Maintenance mode
- `MAINTENANCE=true` (a Worker secret, deliberately not declared in `cloudflare.config.ts`) makes app pages answer with a Thai 503 page and `Retry-After: 600`, and `/api/*` with JSON 503; `/api/health` keeps working and reports it. How to switch it with the cf CLI, without a redeploy: README, "Maintenance mode". While it is on, the daily guest clean-up is skipped (guests cannot renew their session then); the hourly purge of deleted accounts still runs. The first clean-up afterwards uses the usual 90-day cutoff, so a guest on their last days who could only come back during the outage can be deleted then. This was tested locally (`cf dev`, `.dev.vars`) and in the Worker tests, not on a deployed Worker.
- To answer page requests, the Worker now runs first for pages (`runWorkerFirst`, with `/_expo`, `/assets`, `/packs`, `/icons`, the favicon and the manifest still served straight from static assets) and hands them to the assets binding when maintenance is off.

### Tests added
- Shared: `in-app-browser.test.ts` (30).
- Worker: `account.test.ts` (22: guest and Google deletion including the Durable Object, the confirmed account (409), retries answered from the receipt (409 for another live account), the deletion status by request ID (expiring stale cookies, never a live session), a failing purge pass not stopping the daily clean-up, the tombstone refusing late writes, crash-safe with the hourly cron finishing, the purge queue draining past failing rows and moving them to the back, receipts expiring, stale devices refused, export contents, the shown account (409), out-of-range times, rate limit), `user-data.test.ts` (3 guards), `maintenance.test.ts` (5, including no guest clean-up during maintenance).
- Playwright `e2e/account.spec.ts` (10 tests × 2 sizes): syncing waiting for a delete request with no outcome yet, then carrying on with the same account; a mock exam resumed only by the account that started it; download then delete as a guest and start fresh; a deletion whose answer was lost, finished on the next visit (device wiped, the new guest gets nothing); another open tab of the deleted guest uploading none of its unsent sets to the next guest (this test fails without the fix); the manifest and every icon; inside LINE (no warning in practice, the notice once); inside Facebook on iPhone (the Google button opens the sheet); the install card on iPhone Safari and with Chrome's prompt on Android.

### Owner decisions
1. **Short name "บีเรดดี้"** under the home-screen icon (the full name is too long). Say if you prefer "BeeReady".
2. **Pages now go through the Worker first** (for maintenance mode): one Worker request per page view, where static pages were free before. The bundle, packs and icons are still free.
3. **Export limit** 3 a minute per user.
4. **Google is not told about the deletion.** The Google account link (`account` row, with its tokens) is deleted; access is not revoked at Google. The learner can remove BeeReady at myaccount.google.com. Signing in again starts a new, empty account.
5. **Guest progress inside LINE or Facebook does not carry over** to Safari/Chrome. A hand-off link was not built (it would need a one-time token flow); the sheet says so.
6. **Question reports in Workers Logs.** The `question_report` log line (from before this work) holds the user ID, the question, the reason and the note, for the Workers Logs retention period; account deletion and the export do not cover it. Either the privacy policy says so, or the user ID (and maybe the note) is dropped from that line once the reports inbox (PR #5) makes the log unnecessary.
7. **Signing out now needs the server.** When sign-out fails (offline, maintenance), ฉัน says so and keeps everything, instead of clearing the device while the session stays valid.
8. **Per-question results of lessons and drills are not in the export.** Their answers are checked one by one through the rate-limited `/api/check`; an export with `correct` for every stored answer would be a faster way to learn the answers. The learner's choices and each set's total are there. Say if you prefer the full results in the file.

### Deploy note: rolling back
Rolling the Worker back to a version before this work keeps deleted accounts deleted in D1 (users, sign-ins and sessions are gone, and the base daily run still drains `guest_purge`), but the base Worker does not know the tombstone and checks only the cookie cache on writes: a device whose cached session cookie is under 5 minutes old could write into the emptied object again (no account owns it, and nothing would clean it up). The hourly purge also stops. The base Worker has no maintenance mode, so maintenance cannot protect it once it serves traffic. Procedure:
1. Turn maintenance mode on in this Worker. That stops deletions and every other request.
2. Wait 5 minutes, so no browser holds a cached session cookie of a deleted account.
3. Roll back. The base Worker serves at once.

Keep the rollback short, since the hourly purge does not run on the base Worker and tabs with unresolved deletions wait for the receipt endpoint to return. Preserve migration `0003` and restore the receipt endpoint before its seven-day receipt retention window expires.

**Rolling back below the ครูผู้ช่วย release (PR #16).** A Worker from before it does not know the learner's second object (`kru:<userId>`). An account deleted while that Worker serves loses its D1 rows and its ก.พ. object, but its ครูผู้ช่วย object (profile with birthday, notebook, calendar, practice) stays until a ครูผู้ช่วย-aware Worker serves again. The object can't be read meanwhile, because the old API has no ครูผู้ช่วย routes. Nothing is lost for good, because the `kru_learner` row is kept: no foreign key removes it. After the roll-forward, each hourly purge run of the current Worker erases up to 100 orphans (learners with no user); an erase that fails is tried again 6 hours later. So treat this release as a rollback floor. If a rollback below it can't be avoided, keep it short. The base Worker has no maintenance mode, so deletions can run on it. Roll forward as soon as possible. The cleanup is done only when no `kru_learner` row without a user remains: check after each hourly run (more than 100 orphans, or a failed erase, takes more than one run), not just after the redeploy or the first run.
