# BeeReady: first free version (v1)

Date: 2026-12-11. Everything is committed locally in this repository; nothing has been pushed and no remote exists. The spike report that came before this version is kept below as an appendix.

**Status:** live on dev and staging, used as a guest. The Playwright smoke tests (onboarding → lesson → mock exam → results, and "answer key stays on the server") pass on both at 360x800 and 820x1180. Google sign-in is built and tested against a mocked Google; it is switched off until the owner creates the Google OAuth client (see "Google sign-in status").

**Hardening (same day, commits `856103d`, `dc2f027`, `a4e508c`):** the answer key now stays on the server, the exam format is checked against the official OCSC announcement, and a daily job deletes guests inactive for 90 days. See "Hardening" below.

| | dev | staging |
|---|---|---|
| App | https://beeready-dev.myinternal.workers.dev/ | https://beeready-staging.myinternal.workers.dev/ |
| Worker / D1 | `beeready-dev` / `beeready-dev` (`e64fae69-…`) | `beeready-staging` / `beeready-staging` (`1ee1a693-…`) |
| D1 migrations | `0000_init`, `0001_anonymous_users`, `0002_guest_purge` | same |
| Deployed version | `8c93a6b5` | `545c7df1` |
| Cron Trigger | `17 20 * * *` (03:17 Bangkok), guest clean-up, deleting (`GUEST_CLEANUP_DRY_RUN=false`) | same |

Both are on the GoGoCash account and are deployed with `apps/worker/scripts/provision.sh dev|staging` (cf CLI).

## What to try (phone and iPad)

1. **First visit.** Open the URL in Safari or Chrome. You land on the public landing page (see "Public website"); "เริ่มฝึกฟรี" opens onboarding with no sign-up: the bee asks one question per screen.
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
- **LINE** code is kept but inactive. The root layout no longer imports LIFF, which also takes it out of the bundle. `?liff.state` handling has to come back with LINE (see the appendix).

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

## Public website: landing page, FAQ, contact, SEO (2026-12-12)

The site now has a public front door. Everything is in Thai, phone first, in the app's colours, type and mascot.

### Pages and routing

| URL | What | For whom |
|---|---|---|
| `/` | Landing page: hero ("เริ่มฝึกฟรี" → `/welcome`, "ทำข้อสอบจำลอง" → `/exam?id=mock-1`), features, about the exam, four FAQ questions, a final call to action | first-time visitors and crawlers |
| `/faq` | 14 questions in an accordion (`<details>`, works without JavaScript and with the keyboard), with FAQPage structured data | everyone |
| `/contact` | How to get help, the support channels and a contact form | everyone |
| `/home` | The learning home (was `/`) | learners |

- **Why the landing page is at `/`.** Search engines and link previews get a real 200 page with no redirect, so `/` is the page that ranks. The inline script in `+html.tsx` sends a returning learner (a profile on this device) from `/` to `/home` before first paint, keeping the query string (`/?signin=error` → `/home?signin=error`). The landing page itself is never shown to them, and the header button says "ไปหน้าเรียน" on the other public pages.
- **Onboarding is unchanged.** The CTA opens `/welcome`; the app screens that need a profile (`/home`, the tabs, `/lesson`) still send a first-time visitor there, on load and on in-app navigation (for example "ฝึกจุดอ่อน" after a mock taken from the landing page).
- **Shared results links still work.** The share text links to the site root: a new visitor sees the landing page, a learner goes home. `/exam` and `/results` no longer redirect a visitor without a profile, so "ทำข้อสอบจำลอง" opens the mock straight away and survives a reload.
- **Public pages create no guest.** The root layout starts the session and sync only on app screens, so crawlers, link previews and ad clicks add no users to D1 (an e2e test checks `/api/me` stays empty).
- **Layout.** The three pages are an Expo Router group, `src/app/(site)/`, whose layout holds the header, the `<main>` landmark and the footer. `/privacy` and `/terms` (another PR) get the same frame by being added to that folder.
- **Footer** on all three pages: FAQ, ช่วยเหลือและติดต่อเรา, `/privacy`, `/terms`, and "BeeReady ไม่ใช่เว็บไซต์ของสำนักงาน ก.พ.". `/privacy` and `/terms` are not on `main` yet, so those two links are 404 until that PR lands.

### Content: only what exists

- **Features** list only what is on `main`: the learning path with placement, practice with instant feedback and hints, the timed mock (flag, jump, auto-submit), results with per-subject and per-topic scores and weak topics, and the answer review with the "ตอบผิด" filter. Weekly ranking and the AI tutor are labelled "เร็ว ๆ นี้".
- **About the exam** reads every number from the catalog (`catalog.v1.json`), which "Hardening → 2" checked against the OCSC announcement: 3 subjects, 100/50/50 marks, pass at 60%/50%/60%, every subject must pass, 3 hours. The page cites "ประกาศสำนักงาน ก.พ. เรื่อง รับสมัครสอบเพื่อวัดความรู้ความสามารถทั่วไปด้วยระบบอิเล็กทรอนิกส์ ประจำปี 2570 (27 พ.ย. 2569) ข้อ 6, ข้อ 7 และเอกสารแนบท้าย 3" with a link to the PDF. The unconfirmed question counts (50/25/25) are not shown. If the catalog changes, the page and the FAQ change with it.
- **FAQ** (`src/lib/faq.ts`): free?, account?, where progress is kept (guest vs Google, the 90-day guest clean-up), official OCSC?, mock vs e-Exam, marks, where exam dates come from, reporting a wrong question, deleting data, how many questions, other levels, devices, offline, contact. The numbers come from the catalog too.

### Contact form and `POST /api/contact`

- **Fields:** name (optional), email, topic (ปัญหาการใช้งาน, ข้อสอบหรือเฉลยผิด, บัญชีและข้อมูลส่วนตัว, ข้อเสนอแนะ, อื่น ๆ), message (10–2,000 characters). The browser and the Worker use the same check, `validateContact` in `packages/shared/src/contact.ts` (trims, removes control and bidi-override characters, counts characters not bytes).
- **Stored in D1; the log gets only the ID and topic.** Each message is a row in D1 table `contact_message` (migration `0004_contact_messages`), the only copy of the name, email, text and user ID. Workers Logs get one `{"event":"contact_message","id":…,"topic":…}` line as a notification, with no personal data (decision from Momo, 2026-12-12). A signed-in sender's user ID is attached in D1, so support can find their progress; no session is created for the sender. The session is checked in D1 (not the 5-minute cookie cache), and the insert attaches the ID only if that user still exists in the same statement: a message is never left on a deleted or retired account. If the session lookup fails, or the account was removed between the check and the insert, the contact API returns 503 so the sender can retry. If a guest later signs in with Google, their messages move to the Google user in the same D1 transaction that retires the guest (after their progress is copied); if that transaction fails, the guest keeps their progress and messages and the sign-in can be retried. `contact_message` is in `PER_USER_TABLES` (src/user-deletion.ts): a signed-in sender's messages are deleted with their account ("delete my account", or the 90-day guest clean-up) and are part of "download my data" (`contactMessages`, without the IP hash).
- **Support reads messages from D1.** The row is written first, so a message is never lost even if the log line is. Until there is an inbox, read the messages with (not run yet: the table exists once this PR is deployed):
  ```sh
  cd apps/worker && bunx cf d1 query e64fae69-196a-4beb-86d1-6989512ccbab --mode dev \
    --sql "SELECT datetime(created_at/1000,'unixepoch') AS at, topic, name, email, message, user_id FROM contact_message ORDER BY created_at DESC LIMIT 50"
  ```
  (staging: `1ee1a693-c37e-461d-b448-b0e43fd29dc0 --mode staging`).
- **Spam:**
  - a Workers rate limit of 5 messages a minute per IP (`CONTACT_LIMIT`, namespaces 7131 dev, 7132 staging, 7133 tests);
  - at most 10 messages per IP per 24 hours, counted in D1. The IP is stored only as an HMAC (keyed with `BETTER_AUTH_SECRET`), never in clear;
  - a honeypot field (`website`, off screen, `aria-hidden`, not tabbable). A filled honeypot gets the same `201 {"ok":true}` as a real message and is dropped, so a bot learns nothing;
  - bodies over 16 KB are refused (413); the Worker stops reading as soon as the body passes the limit, with or without a Content-Length. The usual same-site origin check applies;
  - the daily cap is checked in the same SQL statement as the insert, so two messages at once cannot both take the last place.
- **Retention:** the nightly cron deletes messages older than 180 days and logs `{"event":"contact_cleanup",…}`; it runs even if the guest clean-up in the same cron fails. The form says so and links `/privacy`. The log lines hold no personal data, so the 180 days cover everything personal. On a code-only rollback to a Worker without this purge, the table stays and nothing ages out: run `DELETE FROM contact_message` by hand, or drop the table in a new migration.
- **Support email and LINE OA** are placeholders (`SUPPORT` in `apps/app/src/lib/site.ts`); while they are `null` the page shows "เร็ว ๆ นี้".

### SEO

- **Only production is indexed** (decision from Momo, 2026-12-12). A build is the production site only when it is built with `EXPO_PUBLIC_ALLOW_INDEXING=true` and `EXPO_PUBLIC_SITE_URL=<production URL>` (`scripts/build-seo.ts` fails the build if the flag comes without the URL). The variables can come from the shell or from an Expo `.env` file: `build-seo.ts` reads the mode and the origin back from the exported `index.html`, so robots.txt and the sitemap always match the pages. Every other build (local, CI, dev, staging) is closed: robots.txt is `Disallow: /`, and every page, public or app, has `noindex, nofollow` and no canonical URL. On production, the public pages are `index, follow` with a canonical URL and the app screens stay `noindex, follow`. The rules are in `packages/shared/src/seo.ts` (unit-tested in both modes); the e2e tests expect a closed site unless run with `EXPECT_INDEXING=true`.
- **Per-page title and description**, canonical URL (production only), Open Graph and Twitter card tags (`summary_large_image`) on `/`, `/faq` and `/contact`, in the static HTML. Expo Router 58's static export does not write `expo-router/head` tags into the HTML, so each public page exports `generateMetadata` (`src/lib/metadata.ts`), which the export does write. The app screens get a noindex fallback with the same link-preview card (`AppHead` in `+html.tsx`).
- **One site URL:** canonical, `og:url`, `og:image`, robots.txt and the sitemap all come from `SITE_URL` in `src/lib/site.ts`, set at build time with `EXPO_PUBLIC_SITE_URL` (default: the dev URL).
- **OG image:** `apps/app/public/og.png`, 1200x630, 62 KB, the mascot and the headline. Regenerate with `cd apps/app && bun run og-image` (`tools/og-image.tsx`, rendered with system Chrome).
- **robots.txt and sitemap.xml** are written into `dist` by `scripts/build-seo.ts` at the end of `export:web`. On production robots.txt disallows only `/api/`: the app screens stay crawlable so search engines can read their noindex tag (a URL blocked in robots.txt can still be listed from links). Elsewhere it disallows everything. The sitemap lists the public pages that exist in the build (`/`, `/faq`, `/contact`; `/privacy` and `/terms` join automatically once built).
- `<html lang="th">`; FAQPage JSON-LD on `/faq`; real landmarks and headings (`header`, `nav`, `main`, `footer`, `h1`–`h3`).

### Measurements (local `cf dev`, 2026-12-12)

**First-load JS** (all scripts a page loads, gzip, KB = 1,000 bytes, `node tools/js-size.mjs apps/app/dist`), `main` before vs this branch:

| Page | Before | After |
|---|---|---|
| `/` | 349 KB (was the learning home) | 351 KB (landing page) |
| `/faq` | – | 350 KB |
| `/contact` | – | 352 KB |
| `/home` | – (was `/`, 349 KB) | 356 KB |
| `/exam` | 350 KB | 356 KB |
| `/lesson` | 348 KB | 355 KB |
| `/welcome` | 346 KB | 353 KB |
| `/practice` | 342 KB | 349 KB |
| `/ranking` | 340 KB | 347 KB |

The landing page costs 2 KB more than the old home page. The public pages' header, footer and content are in their own chunks, which app screens do not load. App screens grew 6–7 KB: the shared chunk carries the accordion, the link button and the landing page's four FAQ answers (used by two public pages, so Metro puts them in `__common`), the route table for the three new pages, and the contact validation and search-engine rules in `@beeready/shared`. The fonts and the runtime (about 300 KB of each page) are unchanged.

**Lighthouse 13.8.0, mobile, local, production build** (`EXPO_PUBLIC_ALLOW_INDEXING=true`):

| Page | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| `/` | 100 (LCP 0.9 s, CLS 0) | 100 | 100 | 100 |
| `/faq` | 100 | 100 | 100 | 100 |
| `/contact` | 99 | 100 | 100 | 100 |

The default (closed) build scores SEO 63 on purpose: its only failing check is "Page is blocked from indexing".

**Phone layout.** The first phone screenshots came out as a 2x2 grid of cropped copies. That was the screenshot helper, not the page: it grew a mobile-emulated 2x viewport to the full page height, which Chrome rendered tiled. At 360x800 the document is 360 px wide and no element crosses either edge. The helper now scrolls the page one screen at a time and joins the captures, and a test checks `/`, `/faq` (all answers open) and `/contact` at 360x800 for horizontal overflow, both the document width and every visible element (the ScrollView clips a too-wide element without widening the document, so the document width alone would miss it).

### Tests

- `packages/shared/test/contact.test.ts` (8): validation, lengths in characters, control characters, emails, topics, the honeypot.
- `apps/worker/test/contact.test.ts` (16): stored and logged; IP only as a hash; a signed-in sender's ID attached; session lookup failure returns 503 and the retry attaches the ID; a deleted account's stale cookie attaches nothing, and an account removed before the insert stores nothing; bad input 400 with the field errors; too large 413, also for a streamed body without Content-Length (reading stops early); the limit counts bytes (a full-length Thai message is accepted); honeypot accepted and dropped; cross-site origin 403; 5 a minute then 429; 10 a day then 429; two messages at once cannot exceed the daily cap; the cron deletes messages older than 180 days, also when the guest clean-up fails (and the run still reports the failure); re-pointing only a guest's messages to their new account. `google-link.test.ts` checks that a guest's message follows them to their Google account and that reassignment failure preserves the guest's progress until retry.
- `e2e/website.spec.ts` (16, at 360x800 and 820x1180; the overflow test runs at 360 only): first visit shows the landing page and the CTA reaches onboarding; no guest is created on the landing page; the mock CTA; a visitor who took the mock from the landing page is sent to onboarding before practice; a returning learner skips the landing page (also with a query string); app screens still send first-timers to onboarding; the FAQ accordion (click and keyboard) and its JSON-LD; the contact page; form validation (errors tied to their fields with `aria-describedby`); the form locked while sending, and the confirmation naming the address that was sent; the honeypot; a real message; no horizontal overflow at 360x800; the SEO tags, app screens noindex, robots.txt and sitemap.xml for a closed build (or for production with `EXPECT_INDEXING=true`); the OG image.
- `packages/shared/test/seo.test.ts` (8): the indexing flag, the robots tag for public pages and app screens in both modes, robots.txt in both modes, reading the mode back from a built page.
- `e2e/smoke.spec.ts` now starts from the landing page and expects home at `/home`.

## Before public launch: delete my account, download my data, in-app browsers, home screen, maintenance

From the checklist.design review. All of it sits behind ฉัน → **บัญชีและข้อมูล** (`/account`) and one section of ฉัน (`src/components/account/me-account-section.tsx`), so ฉัน itself changes in one place.

### Delete my account (ฉัน → บัญชีและข้อมูล → ลบบัญชีและข้อมูล)
- **What the learner sees.** The card lists what is deleted (account and sign-in, progress and stats, practice and mock history, question reports, the copy on this device), says a Google account itself is not touched, suggests downloading the data first and links to `/privacy` (added by the privacy PR; until it merges, the link 404s). The dialog asks them to type **ลบ**; "ลบถาวร" stays disabled until they do. Afterwards: "ลบบัญชีและข้อมูลแล้ว" and **เริ่มต้นใหม่**, which opens onboarding as a new guest.
- **Server** (`POST /api/account/delete`; origin-checked like every write). The body carries the typed word, the **account the learner confirmed** (`userId`) and a random **request ID**. The server checks the session in D1, not the 5-minute cookie cache, and answers 409 `account_changed` if the browser's session is someone else's by now (another tab signed in). Then:
  1. one D1 transaction queues the user ID in `guest_purge`, writes a receipt for the request ID (`account_deletion`, migration `0003`: request ID, erased flag, time; no user ID; kept 7 days) and deletes the user's rows: `PER_USER_TABLES` (`contact_message`: contact-form messages sent while signed in), `session`, `account`, then `user`;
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

### Known gaps
- Tabs are not coordinated beyond the cases above. If another tab signs in to another account while a delete request is in flight, that request's answer (or the receipt replay) still expires the browser's session cookies, so the other account is signed out and must sign in again. Its data on the server and on the device is kept.
- A Google sign-in that a guest starts (in another tab) while the same guest is being deleted can copy the guest's progress into the Google account before the guest object is erased. Both steps were asked for by the learner, but the app does not say which copy remains. The base already moved a guest's data by copy, then erase.
- `/privacy` comes from the privacy PR; until then the link on the delete card 404s.
- If an erase is left to the purge queue (it failed at deletion time), another device of that learner that is still within its 5-minute session cookie cache can read the progress summary until the erase or the cache expiry, whichever comes first. Writes and the export are refused at once. Checking D1 on every summary read was not worth it for this rare case.
- In some in-app browsers a file download may do nothing; "คัดลอกข้อมูล" is the way out there (opening Safari/Chrome would be a different guest).
- Someone opening the external-browser link for the first time lands on onboarding (a new guest there).
- No iOS startup images: the home-screen app opens on the background colour.
- Admin tests time out at Vitest's 5-second default on a busy machine (they pass with `--testTimeout 60000`); the CI branch raises it to 30 seconds.

## Tests

| Suite | Where | Result |
|---|---|---|
| Unit tests (scoring, timer, dates, streak, readiness, path, placement, pack validation, public packs carry no answers, contact form, search-engine rules) | `packages/shared/test`, `bunx vitest run` | **83 passed** |
| API tests on Cloudflare's Vitest integration (`@cloudflare/vitest-plugin`, real workerd, D1 and Durable Objects) | `apps/worker/test`, `bunx vitest run` | **140 passed** |
| Playwright: onboarding → lesson → mock exam → results (then checks that the server recorded both sets), and "answer key stays on the server" | `e2e/smoke.spec.ts` at 360x800 and 820x1180, system Chrome | **4 passed** on local `cf dev`, live dev and live staging |
| Playwright: the public website (landing, routing, FAQ, contact, SEO) | `e2e/website.spec.ts`, same two sizes | **31 passed, 1 skipped** (the phone-only overflow test on the tablet) on local `cf dev`; with the smoke test 35 passed |
| Public packs match `content/packs` | `bun run packs:check` | clean |
| Typecheck (all workspaces, including the Worker tests) | `bun run typecheck` | clean |

**What the API tests cover:**
- guest sign-in, `/api/me`, features;
- profile validation;
- attempts: scoring, idempotency, validation, exact sets, the progression lock, placement unlocks, mocks, drills, clock clamping;
- streak and today;
- reports and their limits; reset; the origin check;
- the 5,000-attempt benchmark and the v1→v2 migration;
- the answer check API, server reviews and the guest clean-up (see "Hardening").

**The guest-to-Google move is tested end to end.** The test signs its own RS256 Google ID token against a mocked JWKS. It checks that:
- the progress moved and the guest was deleted;
- a second guest merges into the same account;
- tokens with the wrong audience, issuer, expiry, key or algorithm are rejected.

## Measurements (live dev, 2026-12-11, final build)

**First-load JavaScript, gzip** (curl with `Accept-Encoding: gzip`, every script in each page's HTML). The target is ≤ about 400 KB; the spike baseline was 376 KB.

| Page | JS gzip |
|---|---|
| `/welcome` (a new user's first load) | 336 KB |
| `/` (home) | 339 KB |
| `/lesson` | 339 KB |
| `/exam` | 341 KB |
| `/results` | 337 KB |
| `/practice`, `/me` | 332 KB, 334 KB |

**Cold load of `/welcome`** with `tools/measure.mjs`: headless Chrome, Moto G Power emulation, cache off, median of 5. "Interactive" is the `bee:hydrated` mark: the first effect after React hydration, when taps work.

| Profile | Interactive | FCP | LCP | TBT | Transferred (JS / all) |
|---|---|---|---|---|---|
| Low-end Android (Slow 4G, 6x CPU) | **3.83 s** (runs: 3.80, 3.81, 3.83, 5.44, 5.88) | 1.52 s | 3.89 s | 122 ms | 349 KB / 426 KB (brotli) |
| Mid-range Android (Fast 4G, 4x CPU) | 0.97 s | 0.52 s | 1.00 s | 61 ms | same |

- **Targets.** First-load JS ≤ about 400 KB: met (336 KB). Interactive ≤ about 4 s on a low-end profile: met at the median (3.83 s, against the spike's 3.98 s). Two of the five low-end runs took 5.4–5.9 s; an earlier set of 5 runs had a median of 3.80 s with no run above 4.1 s.
- **Lighthouse mobile** (default throttling) on `/welcome`: Performance **96**, Accessibility **100**, FCP 0.8 s, LCP 2.9 s, TBT 60 ms, CLS 0.
- **Backend:** for a user with 5,000 attempts over 800 days, a summary reads 809 rows and takes about 2 ms in the test runtime. Importing all 5,000 attempts (the guest-to-account move) takes about 154 ms.

**Re-measured after the hardening** (live dev, version `8c93a6b5`, same method). The extra client code (answer checks, waiting for the server score, the format card) added about 10 KB gzip, and interactive time is unchanged:

| Page | JS gzip |
|---|---|
| `/welcome` | 347 KB |
| `/`, `/lesson`, `/exam`, `/results` | 349 KB, 349 KB, 350 KB, 348 KB |
| `/practice`, `/me`, `/placement` | 343 KB, 345 KB, 344 KB |

| Profile | Interactive | FCP | LCP | TBT | Transferred (JS / all) |
|---|---|---|---|---|---|
| Low-end Android (Slow 4G, 6x CPU) | **3.81 s** (runs: 3.81, 3.81, 3.81, 3.82, 3.83) | 1.52 s | 3.87 s | 128 ms | 350 KB / 427 KB |
| Mid-range Android (Fast 4G, 4x CPU) | 0.98 s | 0.54 s | 1.02 s | 66 ms | same |

Both targets are still met (347 KB ≤ about 400 KB; 3.81 s ≤ about 4 s, all five runs). Raw data: `measurements/live-dev-hardening.json`.

To measure again, see "How to measure again" in the appendix; the tools are in `tools/`.

## Backend review fixes (review of commit 4caf183)

An independent review found four issues. All are fixed in `d0a9774`, have tests, and are live on dev and staging.

1. **Partial answer sets scored as perfect (high).**
   - *Fix:* lessons, placement and mock exams must answer exactly their set; unanswered questions are sent as `choice: null` and score as wrong. Duplicates, omissions and extras are rejected with 400 (`answers_missing`, `answers_duplicate`, `answers_too_many`, `question_not_in_set`). Drills take 1–20 distinct questions from the practice pool. The check is `checkAnswerSet` in `packages/shared/src/scoring.ts`.
   - *Tests:* `apps/worker/test/review-fixes.test.ts` "review 1", plus the updated validation cases in `attempts.test.ts`.
2. **Unlocks and progression trusted from the client (high).**
   - *Fix:* `PUT /api/profile` ignores the client's `unlocked` and `placementPct`; they come only from placement attempts scored in the Durable Object. A lesson for a locked unit is a 409 (`unit_locked`); done, placement-skipped and current units are open (`unitState` in `packages/shared/src/path.ts`). The app also blocks locked units, and drops sets the server rejects for good instead of retrying them forever.
   - *Tests:* "review 2".
3. **Question reports could be flooded (medium).**
   - *Fix:* question IDs must exist in the bundled packs. There is one report per user and question: a repeat replaces the reason and note, returns 200 and is not logged again. At most 20 new reports per user per 24 hours (429 after that). Reports are kept 180 days, at most 200 per user.
   - *Tests:* "review 3".
4. **Summaries slowed down as history grew (scale).**
   - *Fix:* running totals live in a `totals` row updated in the attempt's transaction (schema v2; version-1 objects migrate on first use, which ran live on dev). Streaks are computed from a 1,000-day window plus a stored longest streak. Per-question detail is kept for the latest 1,000 attempts; the aggregates are kept for all of them.
   - *Tests:* "review 4", with the benchmark numbers above and the v1→v2 migration.

## Google sign-in status

**Code done and tested with a mocked Google. Not switched on.** It waits for the owner's Google OAuth client. The coordinator has the setup steps:

1. In Google Cloud Console → Google Auth Platform, fill in Branding, then set Audience to External and add test users while the app is in Testing.
2. Under Clients, create a client of type "Web application".
3. Authorized JavaScript origins: `https://beeready-dev.myinternal.workers.dev` and `https://beeready-staging.myinternal.workers.dev`.
4. Authorized redirect URIs: `https://beeready-dev.myinternal.workers.dev/api/auth/callback/google` and `https://beeready-staging.myinternal.workers.dev/api/auth/callback/google`. Optionally add `http://localhost:8787` and its callback for local use.

**Where the values go:**
- **Client secret:** a line `GOOGLE_CLIENT_SECRET=…` in `apps/worker/.dev.vars`. That file is gitignored, and the secret is never sent in a message. `scripts/provision.sh` uploads it with `cf deploy --secrets-file` through a temporary file, but only for a mode that has a client ID.
- **Client ID:** it is public. It goes in `googleClientId` for `dev` and `staging` in `apps/worker/cloudflare.config.ts`. Then run `./scripts/provision.sh dev` and `staging`.
  - Once a mode has a client ID, cf refuses to deploy it without the secret.
  - `/api/features` then reports `google: true` and the ฉัน tab shows the Google button.

## Owner decisions (from the hardening)

1. **Mock answers after submit.** A submitted mock's review shows its 30 answers, so retakes of the same mock can score 100%. Fine for self-study. For a leaderboard, count only first attempts, or add more mocks and rotate them.
2. **Answer-check rate limit.** 60 checks a minute per user only. A script could create new guests (30 a minute per IP) to check more, and the 70 practice answers can be collected over time whatever the limit, because instant feedback reveals them. A per-IP limit on `/api/check` was not added; say if you want one.
3. **The admin CMS branch (`codex-admin`): done, merged.** Its export and import now read and write the source packs in `content/packs` as `KeyedPack`, and the export runs `bun run packs`, so the public packs stay without answers. `apps/admin/test/export.test.ts` checks it; see ADMIN.md, "Publish to the app".
4. **Question counts.** 50/25/25 stays, labelled unconfirmed. Confirm it with OCSC or accept the label.
5. **Guest clean-up on a future production Worker.** It deletes for real on dev and staging (`GUEST_CLEANUP_DRY_RUN=false`). For production, you may want a few nights of dry runs first to check the counts in Workers Logs.

## Owner decisions (from the public website)

1. **Support channels (open, the owner is deciding).** Fill in `SUPPORT.email` and `SUPPORT.lineOaId` in `apps/app/src/lib/site.ts` (the LINE OA basic ID, with the `@`). Until then `/contact` shows "เร็ว ๆ นี้" for both and the form is the only channel.
2. **Production build.** When the production domain exists, its deploy must build with `EXPO_PUBLIC_SITE_URL=<production URL>` and `EXPO_PUBLIC_ALLOW_INDEXING=true`; nothing else does, so dev and staging stay closed to search engines. *Decided by Momo (2026-12-12): only production is indexed.*
3. **Personal data stays out of the logs.** *Decided by Momo (2026-12-12):* Workers Logs get only the message ID and topic; the name, email, text and user ID are in D1 only, deleted after 180 days. The privacy policy PR can say exactly that.
4. **Contact limits.** 5 a minute and 10 a day per IP. *Accepted by Momo (2026-12-12).* People behind one shared IP (an office, a mobile carrier's NAT) share the daily 10; raise `CONTACT_DAILY_LIMIT` in `apps/worker/src/contact.ts` if that bites.
5. **`/privacy` and `/terms`** are linked from the footer and the form but are not on `main` yet. Put them in `apps/app/src/app/(site)/` so they get the header and footer; the sitemap picks them up on the next build.
6. **FAQ wording.** The answers about deleting an account ("ส่งข้อความถึงเรา…") and offline use describe what the app does today; check they match how you want to handle requests.

## Known gaps

- **Not built (outside the task list):**
  - the AI tutor buttons and the paywall from the UX brief;
  - payments, LINE sign-in, real Ranking data and native builds. (The Payload question admin is on `beeready-admin-dev`; see ADMIN.md.)
  - อันดับ is a placeholder showing your own XP, and there is no weekly XP yet.
- **Answers a user has been shown can be collected.** The packs no longer carry answers, but instant feedback reveals one answer per check (60 a minute per user), and a submitted mock's review reveals that mock's 30 answers, even after a blank submit. So a retake of the same mock can score 100%. A leaderboard should count first attempts only, or use rotating mocks.
- **Question reports and contact messages have no inbox.** Reports are stored in each user's Durable Object and logged once as `{"event":"question_report",…}` in Workers Logs (observability is on); contact messages are in D1 (`contact_message`), with a `{"event":"contact_message","id":…,"topic":…}` line in Workers Logs. There is no admin view and no email forwarding yet.
- **Exam structure:** the question counts per subject (50/25/25) are not in any official source; they are marked unconfirmed in the data and the app (see "Hardening → 2").
- **Content volume:** 70 practice and 30 mock questions, enough to try the flows, not to study for weeks. The review left three questions it was unsure of:
  - m1-14: the analogy ชาวประมง : ทะเล is defensible but debatable;
  - ana-017 uses a common textbook sentence pattern;
  - the reading hints in ana-021 and ana-023 come close to giving the answer.
  - The Criminal Code sections (ม.147/149/157) were checked from memory, not online.
- **Guest clean-up limits.** It deletes up to 500 guests a night; a flood of sign-ups (30 a minute per IP) would take several nights to clear. Finding candidates scans the `user` table, which is fine for tens of thousands of users; an index on `(is_anonymous, updated_at)` would help later (the table's schema is generated by Better Auth, so the index would go in a hand-written migration). A guest away for 90 days who signs in with Google in the same second the job deletes them loses their progress (the job wins the race); this is accepted.
- **Small UI gaps:**
  - A visitor who takes the mock from the landing page and then taps "ฝึกจุดอ่อน" goes through onboarding first and lands on home, not in the drill (onboarding is unchanged on purpose); the mock's results, with the same button, are under ฝึก → ผลสอบล่าสุด.
  - On a phone, the chosen card can sit under the feedback panel (no auto-scroll).
  - The browser's back button leaves onboarding instead of going back a step.
  - Chrome sometimes breaks Thai words mid-word.
  - Resetting progress ("ล้างความคืบหน้า") needs the network.
  - Practice feedback needs the network (one request per check). Offline, the lesson shows a retry message.
  - The mock answer review needs the pack (question text) and the server's score; offline, results wait with a retry.
  - After a deploy that bumps the pack version, a tab left open from before cannot load the old packs until it reloads, and a mock in progress on the old version is dropped.
- **Native:** the mascot and icons have simple native placeholders. Web is the only target in v1.
- **Development:** `expo start` rewrites `apps/app/tsconfig.json` (it drops `.expo/types`). Revert that change when it happens; the export and the typecheck use the committed file.

## Development

```sh
# Every line runs from the repository root (the subshells return there).
bun install
bun run packs                                   # public packs (no answers) from content/packs; export:web runs it too
bun run build                                   # Expo static web export (apps/app/dist)
(cd apps/worker && cp .dev.vars.example .dev.vars)  # fill in; the Google pair is optional
(cd apps/worker && bun run db:migrate:local && bun run dev)  # cf dev on http://localhost:8787, in its own terminal
bun run typecheck                               # all workspaces
(cd packages/shared && bunx vitest run)         # unit tests
(cd apps/worker && bunx vitest run)             # API tests (workerd)
bunx playwright test                            # smoke + website tests against localhost:8787; BASE_URL=… for a live URL
(cd apps/app && bun run og-image)               # regenerate public/og.png (1200x630) after a design change
node tools/js-size.mjs apps/app/dist            # first-load JS per page (gzip/brotli)
(cd apps/worker && ./scripts/provision.sh dev)  # or staging: build, migrate, upload secrets, deploy, smoke check
```

Questions are edited in `content/packs/ocsc-a/*.v2.json` (with answers and explanations), never in `apps/app/public/packs`, which `bun run packs` overwrites. A change to answers or questions needs a pack version bump (file name, `version` and the catalog path), so that browsers do not keep an old copy.

---

## Appendix: BeeReady spike: Expo Router web as a LINE MINI App, on Cloudflare

> This is the spike report from earlier on 2026-12-11, kept as it was. Where it conflicts with the v1 report above, the v1 report wins. In particular, the old `/practice` screen and the LINE button on the home screen are gone, and LIFF is no longer started.


Date: 2026-12-11. Everything is committed locally in this repository; nothing has been pushed.

### Verdict: GO for Expo, with one check still to pass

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

### URLs (live now)

| | dev | staging |
|---|---|---|
| Web (Safari/Chrome/iPad) | https://beeready-dev.myinternal.workers.dev/ | https://beeready-staging.myinternal.workers.dev/ |
| Practice screen | https://beeready-dev.myinternal.workers.dev/practice | https://beeready-staging.myinternal.workers.dev/practice |
| LIFF (inside LINE) | `https://liff.line.me/<dev LIFF ID>`, once the LIFF app exists | `https://liff.line.me/<staging LIFF ID>` |
| Worker / D1 | `beeready-dev` / `beeready-dev` (`e64fae69-196a-4beb-86d1-6989512ccbab`) | `beeready-staging` / `beeready-staging` (`1ee1a693-c37e-461d-b448-b0e43fd29dc0`) |

Both are on the GoGoCash account (`187ab61ed9dbc6e616cb23e6b95aa8f1`). Each D1 has the `0000_init` migration applied, and each Worker has its own generated `BETTER_AUTH_SECRET`. Until LINE is set up, the LINE button reaches LINE's login page with a placeholder channel ID, so LINE shows an error there.

Both Workers are now deployed through the cf CLI (2026-12-11, active versions `21e3900e` for dev and `dec19d37` for staging, deployment source `cf_cli`). They keep the same names, D1 databases, bindings and `BETTER_AUTH_SECRET`s as the earlier Wrangler deploys. See "Redeploy through cf".

### What is still open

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

### What was built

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

#### Versions (all latest stable on 2026-12-11; lockfile `bun.lock` is committed)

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

### What works (with evidence)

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

### What broke and how I fixed it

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

### Measurements

#### Live: deployed `beeready-dev` Worker (the numbers the verdict uses)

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

#### Bundle and requests (first load of `/`, Expo build)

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

#### Expo against Vite: LOCAL (`wrangler dev` on localhost, before the cf switch)

The Vite baseline was not deployed (it is comparison only), so this comparison is local. Same method as above, median of 3. Local Expo numbers are within 0.2 s of the live ones (live: FCP 1.58 s, interactive 3.98 s), so the comparison carries over.

| Profile | Build | FCP | LCP | Interactive | TBT | JS on the wire | Requests |
|---|---|---|---|---|---|---|---|
| Low-end Android: Slow 4G + 6x CPU | **Expo** | 1.41 s | 1.41 s | **3.91 s** | 132 ms | 380 KB | 12 |
| | Vite | 2.08 s | 2.08 s | **2.07 s** | 4 ms | 107 KB | 6 |
| Mid-range Android: Fast 4G + 4x CPU | **Expo** | 0.52 s | 0.63 s | **0.97 s** | 67 ms | 380 KB | 12 |
| | Vite | 0.59 s | 0.59 s | **0.58 s** | 0 ms | 107 KB | 6 |

Lighthouse 13.8.0 mobile, local: Expo 100 (FCP 0.6 s, TBT 60 ms, TTI 3.6 s), Vite 100 (FCP 0.8 s, TTI 0.8 s). The first local run, before the diagnostics fix, scored 90 with LCP 3.7 s. Raw JSON: `measurements/local-expo.json` and `measurements/local-vite.json`.

#### How to measure again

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

### Switch from Wrangler to the cf CLI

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

#### Redeploy through cf (2026-12-11)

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

### Gotchas

#### LIFF init and Expo Router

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

#### Better Auth and the LINE ID token

- **Audience.** Better Auth's LINE provider verifies ID tokens by `POST https://api.line.me/oauth2/v2.1/verify` with `client_id = LINE_CHANNEL_ID`, then checks `aud === clientId`. The LIFF app must therefore belong to the same LINE Login channel whose ID is in `LINE_CHANNEL_ID`.
- **The MINI App will have a different channel ID.** Once the real LINE MINI App channel is approved, its ID tokens will have `aud = <MINI App channel ID>`, while web login outside LINE keeps using the LINE Login channel. Better Auth's `line` provider takes one `clientId`. Expect to add one of these:
  - a second provider: Better Auth's generic OAuth, or a custom provider with id `line-miniapp`;
  - a small custom `verifyIdToken` that accepts both audiences.
- **Nonce.** The provider rejects tokens whose `nonce` claim does not match the `nonce` sent in the request. The client sends the token's own nonce (`liff.getDecodedIDToken().nonce`) if there is one. Whether LIFF tokens carry a nonce is not confirmed yet; the first real sign-in will show it.
- **Latency.** Each in-LINE sign-in costs one round trip from the Worker to `api.line.me`: about 0.2 s extra, measured from the Bangkok edge with a rejected token. It happens only at sign-in. Later requests use the session cookie, and the 5-minute cookie cache keeps most of them off D1.
- **Expiry (not yet tested).** LIFF ID tokens expire. If `/verify` rejects an expired token, the home screen shows the error text. How to recover inside LINE, where `liff.login()` is not used, is still to be decided once it happens on a real device.

#### D1 migrations

- **No native D1 adapter in Better Auth.** It runs through `drizzleAdapter(drizzle(env.DB), {provider: "sqlite", transaction: false})`. D1 has no interactive transactions.
- **Pipeline:**
  1. `bun run auth:schema` (Better Auth CLI writes `src/db/auth-schema.ts`).
  2. `bun run db:generate` (drizzle-kit writes `migrations/NNNN_*.sql`).
  3. `bun run db:migrate:local|dev|staging` (`cf d1 migrations apply <id> --dir migrations`, tracked in the `d1_migrations` table; drizzle-kit's `migrations/meta/` folder is ignored).
- **Remote by default.** `cf d1 migrations apply` without `--local` changes the real database. Wrangler defaulted to local.
- **One auth instance per request.** Bindings only exist per request, so `createAuth(env)` runs per request. If profiling shows that initialisation cost matters, cache the instance per isolate.
- **Local state.** `cf dev` and `cf … --local` keep local D1 data in `apps/worker/.cloudflare/state/v3` (gitignored). With Wrangler, two dev processes on one state directory crashed with `SQLITE_BUSY`; use `--persist-to` to separate them.

#### Cloudflare Workers static assets

- Use `runWorkerFirst: ["/api/*"]`, so only API calls invoke the Worker and the HTML/JS/fonts are served straight from the asset store.
- Paths containing `@` are 307-redirected (see "What broke", item 1).
- `notFoundHandling: "404-page"` needs a `404.html`. Expo writes `+not-found.html`, so the export script copies it and removes `_sitemap.html`.
- Compression is on the fly and light: Brotli and zstd come out at gzip size (see "Live").
- The Worker bundle (Better Auth, Hono, Drizzle) is 1.8 MB raw / 383 KB gzip through Vite, under the limits.

#### Bun (owner switched from pnpm mid-spike)

- Bun workspaces work with Expo SDK 58 and Metro. I used `linker = "hoisted"` (`bunfig.toml`) for the same reason Expo's docs give for pnpm's `nodeLinker: hoisted`. Isolated installs were not tried.
- `trustedDependencies` must list `esbuild` and `workerd`, or their postinstall scripts do not run.
- Hoisting picks one copy of shared tooling packages. That is how jiti 1 shadowed jiti 2 (item 4 above); watch for the same with other peer-dependency tools.
- cf, Wrangler and the Expo CLI run on Node through `bunx` (cf does not support running on Bun). No Bun-only APIs are used in Worker code.

### Turning on LINE sign-in (the owner's last step)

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

### Device test checklist (for the owner)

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

### Local development

```sh
bun install
bun run --filter @beeready/app export:web           # build the static web export
cd apps/worker
cp .dev.vars.example .dev.vars                       # fill all four values (BETTER_AUTH_SECRET: openssl rand -hex 32)
bun run db:migrate:local                             # cf d1 migrations apply <id> --dir migrations --local
bun run dev                                          # cf dev: http://localhost:8787 (Worker + assets + API)
```
