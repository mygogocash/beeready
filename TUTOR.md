# AI tutor: "อธิบายเพิ่ม" and "ยกตัวอย่าง"

After a learner has seen a question's answer, two buttons under the feedback ask Claude for more help:

- **อธิบายเพิ่ม** explains the question again: why the key is right and the steps for maths and logic.
- **ยกตัวอย่าง** writes one similar practice question and solves it.

The buttons appear in three places:
- in practice, under the feedback panel;
- in the lesson summary's review of wrong answers;
- in the mock exam's answer review.

They are free and unlimited for learners. Each text is written once per question and kind, then served from D1 to everyone, so the cost grows with the number of questions, not with the number of learners (see "Cost").

The tutor is **off until the owner sets it up**. With no `ANTHROPIC_API_KEY` secret, `/api/features` reports `tutor: false`, the buttons are hidden and `POST /api/tutor` answers 503. Deploys work with or without the key.

## Owner setup (not done by the PR)

Nothing below was created or set by the PR's author. Do the steps in this order: if the key is set before the gateway exists, the buttons show but every request fails with "ผู้ช่วย AI ยังตอบไม่ได้ในตอนนี้".

1. **Create an Anthropic API key.**
   - In the [Claude Console](https://console.anthropic.com/), create a workspace for BeeReady with a monthly spend limit (for example USD 50; filling the cache once costs roughly USD 10–20).
   - Create an API key in that workspace. Keep it out of chat, tickets and commits.
2. **Create the AI Gateway** in the GoGoCash Cloudflare account:
   - Go to Dashboard → AI → AI Gateway → Create Gateway, and name it exactly **`beeready`**. The Worker calls `https://gateway.ai.cloudflare.com/v1/<GoGoCash account id>/beeready/anthropic`; see `TUTOR_GATEWAY_URL` in `apps/worker/cloudflare.config.ts`.
   - **Caching:** leave it off. The Worker sends `cf-aig-skip-cache: true` anyway, because D1 is the cache.
   - **Logs:** on (recommended). They show every call, its tokens and its cost. The logged prompts include the question's answer key and explanation; that is fine inside the account, but do not export them anywhere public.
   - **Rate limiting** (optional backstop): for example 300 requests per 10 minutes. The Worker's own limits come first (see "Abuse protection").
   - **Authenticated Gateway** (optional): turn it on and create a gateway token, then do step 4.
3. **Set the secret `ANTHROPIC_API_KEY`** on `beeready-dev`, and later on `beeready-staging`:
   - **Dashboard (recommended):** go to Workers & Pages → `beeready-dev` → Settings → Variables and Secrets → Add. Choose type **Secret**, name `ANTHROPIC_API_KEY`, and paste the key.
   - **CLI (not run here):** from `apps/worker`, the key is read without echo and stays out of shell history:
     ```sh
     read -rs KEY && bunx cf workers secrets update ANTHROPIC_API_KEY --worker beeready-dev --mode dev --type secret_text --text "$KEY"; unset KEY
     ```
   - Setting a secret creates and deploys a new version of the Worker straight away.
4. **Optional: `AI_GATEWAY_TOKEN`**, only if step 2 turned on Authenticated Gateway. Set it the same way as step 3, with the gateway token as the value.
5. **Check:**
   - `https://beeready-dev.myinternal.workers.dev/api/features` should report `"tutor":true`.
   - Answer a practice question and tap อธิบายเพิ่ม. The first request for a question takes about 10–40 seconds; after 6 seconds the sheet says "ข้อนี้ยังไม่เคยมีใครถาม อาจใช้เวลาราวครึ่งนาที". Later requests come straight from D1.
   - Check the call in the gateway's Logs, and the Worker log line `{"event":"tutor_generated",…}`.
6. **Turn it off:** delete the `ANTHROPIC_API_KEY` secret. The buttons disappear on the next app load.

**Why deploys keep the secret:** `ANTHROPIC_API_KEY` and `AI_GATEWAY_TOKEN` are not declared as bindings for dev, staging or test in `cloudflare.config.ts`. They are optional secrets, typed in `src/env.ts` only.
- `cf deploy` therefore neither refuses to deploy without them nor removes them.
- `scripts/provision.sh` does not upload them, even if `.dev.vars` has them.
- A local `cf dev` declares them only when `.dev.vars` has a value.
- After the next deploy from main, check that `/api/features` still says `tutor: true`. This was not tried on a live Worker.

## How it works

`POST /api/tutor` with `{ questionId, kind: "explain" | "example" }` runs these checks in order (`apps/worker/src/index.ts`):

1. **Feature flag.** No key gives 503 `tutor_disabled`.
2. **Session and origin.** No session gives 401. The same-origin check that all POSTs get gives 403 to a cross-site request.
3. **Rate limits.** Over a limit gives 429 with `Retry-After: 60`. The two limits are in "Abuse protection".
4. **Validation.** A bad body gives 400; an unknown question gives 404.
5. **Answer-key gate.** The route answers only if this user has already been shown the question's answer; otherwise it gives 403 `answer_not_checked`. The prompt contains the answer key, so the tutor must never work before that. The user's Durable Object keeps a new `revealed` table (schema v3):
   - `/api/check` adds the question (the practice check);
   - a submitted mock or placement adds all of its questions, because its review shows every answer (a retry of the same submission adds them again). A submitted lesson or drill adds nothing: its questions were checked one by one;
   - the migration from v2 backfills the table from stored mocks and placements, and a guest's revealed set moves to Google with the rest of their progress. Practice checks from before the upgrade were not recorded; on a 403 the app checks that question again with the learner's choice and retries once;
   - **"Download my data"** carries the list as `revealed` (question IDs and times, never the answer), and deleting the account erases it with the rest of the progress object. `tutor_answers` and the `TutorGenerator` objects hold nothing about a learner; `apps/worker/test/user-data.test.ts` lists them as such.
6. **Shared cache.**
   - **D1 table:** `tutor_answers` (migration `0004`), with the key `(question_id, pack_version, kind, prompt_version)`.
   - **Cache hit:** the text is returned and Claude is not called.
   - **Cache miss:** the request goes to the `TutorGenerator` Durable Object named after that key. Concurrent first requests share one in-flight generation, so there is one Claude call per key.
   - **What is stored:** the text, the model, the token counts and `agrees_with_key`.
7. **Claude** (`apps/worker/src/tutor.ts`).
   - **Request:** `claude-opus-5-5` through `@anthropic-ai/sdk` 1.20.0 and the gateway. Effort `high`; adaptive thinking, which this model always uses.
   - **Structured output:** JSON `{ text, agrees_with_key }`.
   - **Fallback:** the server-side fallback beta (`server-side-fallback-2026-07-01`, `fallbacks: "default"`), so a safety refusal is re-run on the recommended fallback model.
   - **Rejected replies:** a refusal, a truncated reply, invalid JSON, or a text that is too short or too long gives 502 to the user and is not cached.
   - **Headers:** the gateway reads the key from `x-api-key`, so the SDK's `Authorization` header is removed.
8. **Response:** 200 `{ questionId, kind, text }`, not cached by the browser.

**The prompt** (`buildTutorPrompt`, `PROMPT_VERSION = 1`):
- **Persona and voice:** the tutor "ผึ้งติว", writing in friendly Thai without ครับ/ค่ะ, about 120–200 words, with numbered steps for maths and logic, in plain text.
- **Grounding:** it gets only this question (with its passage or table if it has one), its choices, the answer key and the existing explanation.
- **Accuracy:** it must not contradict the key. If it thinks the key is wrong, or it is unsure, it says so in the text and returns `agrees_with_key: false`, which is stored in D1 for review.
- **Isolation:** a test checks that, for all 100 questions and both kinds, no prompt contains another question's id, prompt or explanation.

**The app** (`apps/app/src/components/tutor.tsx`):
- `TutorButtons` renders nothing unless `/api/features` says `tutor: true`.
- **The sheet:** while loading, it shows the bee and a spinner. The text then appears as paragraphs, numbered steps and bullets, with the label "คำอธิบายโดย AI อาจมีข้อผิดพลาด" and a "รายงาน" link.
- **Reporting:** "รายงาน" opens the existing report sheet with the reason `ai-tutor`. The report is stored with the note `tutor:explain|example` and the learner's text.
- **Errors:** offline shows "ยังไม่ได้เชื่อมต่ออินเทอร์เน็ต ต่อเน็ตแล้วลองอีกครั้ง" with a retry button; 429, 403 and 502 have their own messages. A 403 (after the app's own re-check) and a 503 show no retry button, because a retry cannot fix them; the 403 message says what unlocks the text.
- **Reopening** a text in the same session costs no request.

## Abuse protection

| Limit | Key | Value | Binding |
|---|---|---|---|
| Per user | user id | 20 requests a minute | `TUTOR_USER_LIMIT` (namespaces 7141 dev, 7142 staging) |
| Per IP, guests only | `cf-connecting-ip` | 120 requests a minute | `TUTOR_IP_LIMIT` (7131 dev, 7132 staging) |

- **Why the IP limit is generous:** guests are free to create (30 a minute per IP), so it stops a script that rotates guests. It is high enough for a classroom behind one NAT, and signed-in Google users are not IP-limited.
- **Why cache hits still count:** the limits apply to them too, so a script cannot read the whole cache quickly. They are not what bounds the cost; the cache is.

## Cost

- Claude Opus 5.5 is billed at USD 4 per million input tokens and USD 20 per million output tokens.
- One generation is roughly 2,000 input tokens plus 1,500–4,000 output tokens (thinking and the Thai text), about **USD 0.04–0.09**. This is an estimate: no live call was made. The real counts are in each `tutor_answers` row and in the gateway's Logs.
- **Filling the cache:** 100 questions × 2 kinds is 200 generations, an estimated **USD 10–20 to fill the cache once** for a pack and prompt version, if every generation succeeds and is saved. This is an estimate, not a limit. After that, a tap on a cached text costs a D1 read.
- **More spend** for a text that is already paid for, or that is paid for again:
  - a generation the Worker rejects (a refusal, a truncated reply, invalid JSON, a text too short or too long): the learner gets 502, nothing is cached, and the next tap generates again. The rejected call is still billed;
  - a text that could not be saved to D1: the learner still gets it, but nothing is cached, so the next request generates it again (the log line says `"saved":false`);
  - a pack's version is bumped (its questions are generated again, on demand);
  - `PROMPT_VERSION` is bumped (every question is generated again, on demand);
  - a row is deleted;
  - new questions are added.

## Regenerating a text

- **Delete the row:** the next request generates the text again.
  - Use the Cloudflare dashboard (Storage & Databases → D1 → `beeready-dev` → Console), or the CLI (not run here; `cf d1 query` has no local mode):
    ```sh
    cd apps/worker
    bunx cf d1 query e64fae69-196a-4beb-86d1-6989512ccbab --mode dev \
      --sql "DELETE FROM tutor_answers WHERE question_id = 'ana-001' AND kind = 'explain'"
    ```
  - Texts Claude flagged: `SELECT question_id, kind, text FROM tutor_answers WHERE agrees_with_key = 0`.
- **Regenerate everything:** bump `PROMPT_VERSION` in `apps/worker/src/tutor.ts`. Old rows stay until deleted and are no longer read.

## Tests

| Suite | What it covers |
|---|---|
| `apps/worker/test/tutor.test.ts` (24 tests; Claude is a mocked `fetch`) | <ul><li>the flag is off for a missing, empty or blank key;</li><li>401, 400, 404 and the cross-origin 403;</li><li>403 before the answer is checked, and for a mock before it is submitted;</li><li>a submitted drill counts as revealed;</li><li>a cache hit with no second call; six concurrent first requests make one Claude call;</li><li>a deleted row regenerates;</li><li>failures (HTTP 400, refusal, max_tokens, non-JSON, too short, missing flag) give 502 and are not cached;</li><li>an unsure text is stored with `agrees_with_key = 0`;</li><li>the exact headers and body sent to the gateway, and the gateway token;</li><li>the prompt never contains another question's data (all 100 questions, both kinds);</li><li>the user limit (20, then 429) and the guest IP limit (120 across guests, then 429; another IP and a Google user are not blocked);</li><li>the v2→v3 Durable Object migration backfill, the import of revealed sets, reset;</li><li>the `ai-tutor` report</li></ul> |
| `packages/shared/test/tutor.test.ts` | kinds, the `ai-tutor` reason, the text parser (paragraphs, steps, bullets) |
| `e2e/tutor.spec.ts` (Playwright, 360x800 and 820x1180; `/api/features` and `/api/tutor` are mocked in the browser) | <ul><li>answer, tap อธิบายเพิ่ม, see loading then the text, the AI label and the report link;</li><li>the report goes out as `ai-tutor`;</li><li>ยกตัวอย่าง;</li><li>offline, then retry;</li><li>Enter does not advance the lesson while the sheet is open;</li><li>the lesson summary review;</li><li>the mock answer review;</li><li>no buttons when the flag is off</li></ul> |

## Follow-ups (not in this PR)

- **Admin view of cached texts (Payload).** This is left out to keep the PR reviewable. The admin is a separate Worker with its own D1, so it would need:
  - a D1 binding to the app's database (`beeready-dev`);
  - a read-only custom view listing `tutor_answers` per question (with `agrees_with_key` and the tokens), readable by editors and reviewers;
  - a delete action for admins;
  - role tests.

  Until then, use the SQL above.
- **Reports inbox.** `ai-tutor` reports are stored and logged like the other question reports, and there is no inbox for any of them yet.
- **Warm the cache** after a pack or prompt change, with a script that requests each question once, so the first learner does not wait.
