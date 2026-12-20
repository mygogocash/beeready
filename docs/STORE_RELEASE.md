# BeeReady Store Release Guide (iOS & Android)

Preparation checklist and release runbook for publishing **BeeReady** (`ing.beeready.app`) to the Apple App Store and Google Play Store.

> **v1 scope note:** Push notifications are **out for v1** (no APNs/FCM entitlements, no `expo-notifications`, and no push permission prompt in the v1 binary).

---

## 1. Owner-Only Setup (Required Before First Build/Submit)

These actions require owner identity, billing, or organisation credentials and cannot be automated in CI:

### Apple Developer Program & App Store Connect (GoGo Org)
- Use the existing **GoGo organisation** Apple Developer account (`GOGO HOLDING (THAILAND) LIMITED PARTNERSHIP`, Team ID **`N66J8AA6TA`** — no new \$99/yr enrollment needed).
- Explicit Bundle ID **`ing.beeready.app`** is registered on Apple Developer and finalized across `apps/app/app.json` (`ios.bundleIdentifier`, `android.package`) and `apps/app/eas.json` (`submit.production.ios.bundleIdentifier`).
- App Store Connect app record created (draft `Prepare for Submission`):
  - Name: `BeeReady: เตรียมสอบ ก.พ.` (subtitle: `ฝึกข้อสอบภาค ก และดูคำอธิบาย`)
  - Bundle ID / SKU: `ing.beeready.app`
  - Primary language: Thai (`th`)
  - **App Store Connect App ID (`ascAppId`): `6849731909`** (configured in `apps/app/eas.json` under `submit.production.ios.ascAppId`, along with `appleTeamId: "N66J8AA6TA"`).
- Saved draft metadata: Primary Category `Education`, Privacy Policy `https://beeready.ing/kru/privacy`, Support URL `https://beeready.ing`, Copyright `2026 Formula L Co., Ltd.`, guest review (`Sign-in required` unchecked), and Option A Reader Review Notes.
- Grant developer/app-manager access as needed in App Store Connect → Users and Access.

### Google Play Console (GoGo Org)
- Use the existing **GoGo organisation** Google Play Developer account (`GoGoCash`, Account ID **`7809578781158392361`** — no new \$25 registration needed).
- App record created (**Play App ID: `4973032729772721663`**, draft `2/12` setup tasks done):
  - Package name: `ing.beeready.app` (reserved & available)
  - Default language: Thai (`th`)
  - App type: App (Free)
  - Saved drafts: Privacy Policy `https://beeready.ing/kru/privacy`, Category `Education`, Contact (`info@formulal.cc`, `https://beeready.ing`), and Main store listing draft (`BeeReady: เตรียมสอบ ก.พ.`). Account deletion URL `https://beeready.ing/account` goes in Data safety.
- Create a Google Cloud service account linked to Play Console (Release Manager / Internal testing upload permission) and configure its JSON key in **EAS Credentials** (never commit the JSON key to git).
- Upload the **first** `.aab` manually to the **Internal testing** track in Play Console (Google Play requires the first upload via the web console before API/EAS automated submissions work).

### Expo / EAS & GitHub Actions Secret
1. Create an Expo organisation/project (owner account) and link the repo locally:
   ```bash
   cd apps/app
   bunx eas-cli init
   ```
   (This adds `extra.eas.projectId` to `apps/app/app.json` — commit that change once generated.)
2. Generate an **Expo access token** (Expo dashboard → Account Settings → Access Tokens) with CI build/submit permissions.
3. Add it as a GitHub Actions repository secret:
   - **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `EXPO_TOKEN`
4. Configure iOS signing (Distribution Certificate + Provisioning Profile) and Android upload keystore interactively via `bunx eas-cli credentials`. Let EAS manage remote signing keys so CI stays stateless.

---

## 2. Release Workflow & Build Profiles

Config files:
- [`apps/app/app.json`](../apps/app/app.json) — bundle ID / package `ing.beeready.app`, real BeeReady icon (`./assets/images/icon.png`), adaptive icon, splash screen, `ios.config.usesNonExemptEncryption: false`, zero camera/photo usage strings, empty Android permissions with legacy READ/WRITE_EXTERNAL_STORAGE blocked.
- [`apps/app/eas.json`](../apps/app/eas.json) — `development`, `preview`, and `production` profiles with `EXPO_PUBLIC_API_ORIGIN: "https://beeready.ing"` and `autoIncrement: true` on `production` (`appVersionSource: "remote"`).
- [`.github/workflows/eas-release.yml`](../.github/workflows/eas-release.yml) — triggered on version tags (`v*`) or manual `workflow_dispatch`.

### How to Trigger a Build
- **Automatic production build:** push a semver tag matching `v*` (e.g. `v0.1.0`). Runs `eas build --platform all --profile production --non-interactive --no-wait` (does not auto-submit by default).
- **Manual run:** GitHub Actions → **EAS Release** → **Run workflow**
  - `platform`: `all` | `ios` | `android`
  - `profile`: `preview` | `production`
  - `submit`: `true` | `false` (only applies when `profile` is `production`; requires store credentials already configured in EAS)

> If `EXPO_TOKEN` is missing, the workflow fails immediately with an actionable error without exposing secrets.

---

## 3. Thai Store Listing Draft (Draft for Owner Review)

Keep all copy accurate to the submitted binary. Do **not** include prices, competitor names, or unshipped features.

| Field | Draft (Thai) | Notes / Limit |
|---|---|---|
| **App Name** | `BeeReady: เตรียมสอบ ก.พ.` | 24 chars (≤30 Apple & Play) |
| **Subtitle (App Store)** | `ฝึกข้อสอบภาค ก และดูคำอธิบาย` | 28 chars (≤30 Apple) |
| **Short Description (Play)** | `แอปฝึกทำข้อสอบ ก.พ. ภาค ก และครูผู้ช่วย พร้อมเฉลยละเอียดและติดตามความคืบหน้า` | 76 chars (≤80 Play) |
| **Category** | Education (`การศึกษา`) | Primary category on both stores |
| **Age Rating** | Apple: **4+** / Google Play: **Everyone** | No UGC chat, no violence, no gambling, no ads |
| **Keywords (App Store)** | `กพ,ภาคก,สอบราชการ,ข้อสอบ,ครูผู้ช่วย,เตรียมสอบ,แบบฝึกหัด,เฉลย,ภาษาไทย,อังกฤษ,คณิต` | 80 chars (≤100 Apple, comma-separated, no spaces) |
| **Support URL** | `https://beeready.ing` | Confirm reachable before submit |
| **Privacy Policy URL** | `https://beeready.ing/kru/privacy` | Matches in-app `/kru/privacy` (legacy `/privacy` also complete) |

### Full Description Draft
```text
BeeReady แอปฝึกทำข้อสอบ ก.พ. ภาค ก และเตรียมสอบราชการ ออกแบบให้ฝึกได้ทุกวันแบบเข้าใจง่าย

ฟีเจอร์หลัก:
• ฝึกทำข้อสอบแยกตามหัวข้อและบทเรียน พร้อมคำอธิบายเฉลยละเอียดทุกข้อ
• แบบวัดระดับเริ่มต้น เพื่อแนะนำแผนการฝึกที่เหมาะกับเป้าหมายและวันสอบของคุณ
• โหมดข้อสอบเสมือนจริง จับเวลาเหมือนวันสอบจริง พร้อมสรุปคะแนนและจุดที่ควรทบทวน
• บันทึกความคืบหน้าอัตโนมัติ กลับมาฝึกต่อได้ทันที และใช้งานต่อได้เมื่ออินเทอร์เน็ตไม่เสถียร
• จัดอันดับรายสัปดาห์เพื่อสร้างแรงจูงใจในการฝึกอย่างสม่ำเสมอ
• ซิงก์ความคืบหน้าข้ามอุปกรณ์ได้เมื่อเลือกเข้าสู่ระบบด้วยบัญชี Google

ข้อมูลส่วนบุคคลและการจัดการบัญชี:
• เริ่มฝึกได้ทันทีด้วยบัญชีผู้เยี่ยมชมโดยไม่ต้องสมัครสมาชิก
• ดาวน์โหลดสำเนาข้อมูล หรือลบบัญชีและข้อมูลทั้งหมดได้เองภายในแอปทุกเมื่อ
• ไม่มีโฆษณา และไม่ขายข้อมูลส่วนบุคคล
```

### Screenshot Matrix
All screenshots must show actual app UI from the submitted build (no placeholder text or misleading overlays):

| Store / Device Slot | Required? | Resolution (Portrait) | Suggested Screens |
|---|---|---|---|
| **iPhone 6.9" (or 6.7" / 6.5")** | Yes (Apple) | `1320 × 2868` (or `1290 × 2796` / `1242 × 2688`) | 1. Home / today's plan · 2. Practice question · 3. Explanation · 4. Mock exam results · 5. Progress / ranking |
| **iPad 13"** | Yes (since `supportsTablet: true`) | `2064 × 2752` (or `2048 × 2732`) | Same 4–5 key flows in tablet layout |
| **Android Phone** | Yes (Play) | `1080 × 1920` min (9:16 recommended) | Same 4–5 key flows |
| **Android 7" & 10" Tablet** | Recommended | `1200 × 1920` / `1600 × 2560` | Tablet layout of practice & results |
| **Play Feature Graphic** | Yes (Play) | `1024 × 500` (PNG/JPG, no alpha) | BeeReady logo + short Thai tagline on `#FFF7E0` / `#FBF7EF` background |

---

## 4. Privacy, Data Safety & PDPA Compliance

**Privacy Policy URL:** `https://beeready.ing/kru/privacy` (primary ครูผู้ช่วย notice in `apps/app/src/components/kru/legal.tsx`; legacy `/privacy` and `/terms` in `apps/app/src/app/{privacy,terms}.tsx` are also filled with Formula L Co., Ltd. details and zero `[bracketed]` placeholders).

### App Store Connect — App Privacy Nutrition Labels
Based on `apps/app/src/app/privacy.tsx` and `apps/app/src/lib/analytics.ts` (verify against the exact archive before submitting):
- **Tracking:** **No** — no cross-app/cross-website tracking, no advertising SDKs, **no ATT prompt**.
- **Data Linked to You:**
  - **Contact Info → Name & Email Address:** Optional, collected only if the user chooses Google Sign-In (App Functionality).
  - **Identifiers → User ID:** Account ID for guest or Google account (App Functionality).
  - **Usage Data → Product Interaction:** Learning progress, quiz/exam answers, scores, XP, daily goals (App Functionality). Optional PostHog event/session replay analytics runs on web only after explicit consent (`"ยอมรับทั้งหมด"`) using an HMAC-derived anonymous analytics ID (`analytics.ts` gates PostHog to `Platform.OS === 'web'`).
  - **Diagnostics → Other Diagnostic Data:** Session IP address & user agent for security/rate limiting, and question-issue report payloads (App Functionality / Security).
- **Data Not Linked to You:** Cookieless Cloudflare Web Analytics (web only).
- **Data Not Collected:** Location, Contacts, Health/Fitness, Financial Info (in Reader v1), Browsing History, Precise Advertising ID.

### Google Play Console — Data Safety Answers
- **Data collection:** Yes (encrypted in transit via HTTPS).
- **Data sharing with third parties:** No data sold or shared for advertising. Service providers act as data processors only (Cloudflare hosting/D1/DO, Google for optional OAuth sign-in, PostHog only with consent on web).
- **Account deletion:** Users can delete their account and data **in-app** and via web (see Section 5).
- **Data types:**
  - *Personal info:* Name, Email address (optional — Google Sign-In only; Account management).
  - *App activity:* App interactions, quiz/exam progress, user-submitted question reports (App functionality, Analytics).
  - *App info and performance:* Technical logs / rate-limiting IP (Security & fraud prevention).
  - *Device or other IDs:* Random guest/account user ID (Account management & App functionality).

### PDPA Parity Checklist (Thailand B.E. 2562)
- [x] All `[bracketed]` fields filled in `apps/app/src/app/privacy.tsx` and `terms.tsx` (controller Formula L Co., Ltd., address, `info@formulal.cc`, DPO team, effective date `13 ธันวาคม 2569`).
- [ ] Lawful bases match actual flows: Contract §24(3) (account & progress), Legitimate Interest §24(5) (security/rate limits/bug reports), Consent §19 (PostHog analytics, revocable anytime at `ฉัน → ความเป็นส่วนตัว`).
- [ ] Cross-border transfer disclosures (§28–29) confirmed for Cloudflare, Google, PostHog (if enabled), and AI tutor provider (when enabled).
- [ ] Retention schedules confirmed: 90-day inactive guest auto-cleanup, question reports capped (200 / 180 days), server logs, PostHog retention.
- [ ] Minor consent policy finalized (under age 20 under Thai PDPA) and consistent with age rating.
- [ ] Process ready to answer DSAR requests within 30 days.
- [ ] Privacy manifest (`PrivacyInfo.xcprivacy`) audited on the rebuilt iOS archive against all required-reason APIs used by React Native / Expo dependencies (do not invent reason codes).

---

## 5. Account Deletion, Permissions & Payment Review Notes

### In-App Account Deletion (Already Built)
- **ก.พ. flow:** `ฉัน` → `บัญชีและข้อมูล` (`/account`) → **ลบบัญชีและข้อมูล** (typed `"ลบ"` confirmation, calls `POST /api/account/delete`). Data export (**ดาวน์โหลดข้อมูลของฉัน**) is on the same screen.
- **ครูผู้ช่วย flow:** `/kru/profile` → **ลบบัญชีและข้อมูล** (typed confirmation, calls `POST /api/account/delete`).
- **Google Play web deletion URL:** Provide `https://beeready.ing/account` in Play Console → Data Safety → Account deletion URL (works for all accounts; ครูผู้ช่วย accounts can also delete at `https://beeready.ing/kru/profile`).

### Permissions Audit (Before Final Submission)
- `apps/app/app.json` declares **zero** camera or photo-library permissions for v1 (`ios.infoPlist` unused slip strings removed; `android.permissions: []`). Both handwriting PNG export (`ink.tsx`) and receipt sharing (`receipt.tsx`) use native `Share.share` with no broad media access needed.
- `ios.config.usesNonExemptEncryption: false` is set because the app uses only standard HTTPS/TLS.

### Reviewer Test Account & Payment Decision
- **Payment model:** See [`docs/NATIVE_PAYMENT_DECISION.md`](./NATIVE_PAYMENT_DECISION.md) — **Option A (Reader / companion app)** for v1. No native in-app purchases, no StoreKit/Play Billing flow, and no external Stripe checkout button/link inside the iOS or Android native app.
- **Reviewer access (Guideline 2.1):**
  - App supports immediate entry as a **guest** without login.
  - For Google/full-account features, the owner must supply a working **non-expiring demo account** directly in **App Store Connect → App Review Information** and **Google Play Console → App access** (never commit demo passwords to git).
  - Review notes template:
    > BeeReady is a Thai civil service exam (OCSC / ก.พ. & ครูผู้ช่วย) practice companion app. It is published under the GoGo organisation developer account and operated by Formula L Co., Ltd. (https://beeready.ing, info@formulal.cc). Reviewers can tap through directly as a guest or sign in using the demo credentials provided. All learning content and account management (including data export and permanent account deletion under Profile / Me → Account & Data) are accessible inside the app. No in-app purchases, external payment links, or camera/photo permissions are included in this v1 Reader build.

---

## 6. Internal Testing Checklist (≥5 Testers)

Before promoting to production review, recruit **≥5 real testers** across **TestFlight** (iOS) and **Google Play Internal Testing** (Android) — spanning small phones, large phones, and at least one tablet/iPad — and verify every item:

- [ ] Clean install from TestFlight / Play Internal Testing launches to BeeReady splash screen and home screen with real BeeReady icon (no Expo placeholder icon).
- [ ] First launch creates a guest session and persists progress across force-quit / reopen.
- [ ] Optional sign-in / sign-out preserves or transitions progress cleanly without data leaks.
- [ ] Complete at least 1 lesson, 1 practice set, and 1 timed mock exam; verify answers, scores, explanations, and XP sync to server.
- [ ] Airplane-mode / flaky-network test: offline warning behaves gracefully, answers sync once back online.
- [ ] Thai typography renders cleanly with zero clipping or overlap across standard and enlarged OS font sizes.
- [ ] Light UI, safe-area insets (notch / Dynamic Island / gesture bar), and iPad/tablet layouts look clean.
- [ ] Privacy policy link (`/privacy`) and terms link (`/terms`) open correctly inside the app.
- [ ] **Account deletion flow** (`ฉัน → บัญชีและข้อมูล → ลบบัญชีและข้อมูล`) works end-to-end on a disposable test account and returns the app to a fresh guest state.
- [ ] No in-app purchase prompts, Stripe checkout links, push notification prompts, or ATT tracking prompts appear in v1.
- [ ] No crashes or JS errors reported across ≥5 testers (including at least 1 reviewer-equivalent run on each platform).
