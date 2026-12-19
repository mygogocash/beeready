# Native Payment Decision (iOS / Android) — Issue #62

**Status:** Decided for v1 — **Option A (Reader / companion app)**.
**Linked from:** [`STORE_RELEASE.md`](./STORE_RELEASE.md) §5.

## Context

BeeReady sells one-time passes (month / year) on the web via Stripe (card) and PromptPay. The Expo app also ships as native iOS/Android binaries. Digital access to app content is subject to the Apple App Store and Google Play payment rules, so the native build must not carry a purchase path the stores have not approved.

## Options evaluated

| | Option A — Reader / companion | Option B — Native IAP | Option C — External Link Account Entitlement |
|---|---|---|---|
| How it works | Passes are bought on the website only; the native app shows access status and syncs from the account | RevenueCat + StoreKit 2 / Google Play Billing sell passes inside the app | App links out to the web checkout under a store entitlement |
| Store commission | None in-app | 15% (Small Business Program / Play small-developer tier) or 30% standard | Reduced or no commission on some programs, plus reporting duties; terms vary by region |
| Effort | Small (UI gating only) | Large: products, receipts validation, restore, entitlement reconciliation with Stripe/PromptPay ledger, refunds, tax and receipt model | Medium; needs approval, mandatory disclosure sheets, region logic |
| Risk | Lowest | Medium: two payment systems, price parity, refunds via stores | High: narrow eligibility, entitlement can be refused or changed, store-specific UX |
| Decision | **Chosen for v1** | Deferred to v2 | Not pursued |

### Option A — Reader / companion app (chosen)
No in-app sale, so no commission and no billing integration to maintain. The existing web checkout, receipts and ledger stay the single source of truth.

### Option B — Native IAP (deferred to v2)
RevenueCat on top of StoreKit 2 and Google Play Billing. Costs 15% under the Small Business Program (if enrolled) or 30% standard, and needs a second ledger path (store receipts) merged with Stripe/PromptPay passes, refund handling, and Thai tax receipts for store sales.

### Option C — External Link Account Entitlement (not pursued)
Eligibility is narrow (reader-type apps), the entitlement is granted per app by Apple, and commission and disclosure terms are complex and change by region. The benefit over Option A is only a link we do not need for v1.

## Policy alignment

- **Apple App Store Review Guidelines 3.1.1** — digital content/unlocks inside the app must use In-App Purchase unless an exception applies. v1 does not sell anything in the binary.
- **3.1.3(a) Reader apps / 3.1.3(b) Multiplatform services** — content bought elsewhere may be accessed in the app. v1 only reads the account's existing access; it does not offer or steer to purchase.
- **Google Play Payments Policy** — digital goods in Android apps must use Play Billing unless exempt. v1 contains no purchase flow.

Consequently the iOS and Android binaries ship with **zero prices, zero Buy/Subscribe buttons, zero checkout form (no Stripe, no PromptPay), and zero clickable external purchase URL**. The website name `beeready.formulal.cc` appears only as a plain-text label (`COMPANION_SITE_LABEL`) and is never passed to `Linking`/`href` on native.

## Implementation summary (Option A)

| File | Change |
|---|---|
| `apps/app/src/lib/native-checkout.ts` | `isNativeCompanionMode()`, `startCheckout()` (web navigates, native returns `'companion'` and does nothing), `COMPANION_SITE_LABEL`, `parseBeeReadyReturnUrl()` (strict `beeready://kru/...` allow-list, rejects traversal, `//`, other schemes/hosts), `formatReceiptShareText()` |
| `apps/app/src/lib/native-checkout.test.ts` | `bun test` coverage of the above |
| `apps/app/src/app/kru/plans.tsx` | Web unchanged (cards route through `startCheckout`). Native shows `plans-native-companion`: neutral access status, plain-text explanation, `รีเฟรชสถานะสิทธิ์` (`refreshKruMe()`), back to profile. No `billingStatus()` call on native |
| `apps/app/src/app/kru/checkout.tsx` | Native short-circuits to `checkout-native-companion` before `CardPay` / `PromptPayPay` mount and without `billingStatus()` |
| `apps/app/src/app/kru/receipt.tsx` | Print CSS and web-relative logo are web-only; native shows a Back button and `แชร์ใบเสร็จ` (`Share.share`) instead of print/PDF |
| `apps/app/src/app/kru/profile.tsx`, `apps/app/src/components/kru/page.tsx` | Native labels become `ตรวจสอบสิทธิ์การใช้งาน` (and TrialGate body copy is neutral); `history-buy` (ซื้อเพิ่ม/ต่ออายุ) hidden on native, `history-receipt` kept |
| `apps/app/src/components/plan-card.tsx` | `/account` PlanCard renders nothing and skips `billingStatus()` on native |
| `apps/app/src/app/free.tsx` | Native skips `billingStatus()` and hides the paid price cards (free-trial block stays) |
| `apps/app/src/app/kru/_layout.tsx` | Native-only `AppState` (→ active) and `Linking` `url` listeners call `refreshKruMe()`; validated `beeready://kru/...` links navigate in-app |

Web behavior and test IDs are unchanged.

## v2 revisit triggers

Reopen this decision (toward Option B, or Option C if eligible) when any of these hold:
- Store review or rejection feedback objects to the companion model.
- Native users make up a large share of sessions and web-only purchase is measurably hurting conversion.
- Apple or Google materially change reader-app / external-link rules or commissions in Thailand.
- The business wants subscriptions, consumables, or in-app promotions that cannot live on the web.
- RevenueCat (or equivalent) entitlement sync with the Stripe/PromptPay ledger is staffed and scoped.
