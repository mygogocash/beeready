# Switching payment on

Payment is off in production. Plan cards and buttons open the LINE OA, and the team activates passes by hand (admin, "เพิ่มวัน"). Nothing in the app needs a release to change this: the app asks `GET /api/billing/status` and follows `enabled`.

`enabled` is true only when **all** of these exist on the production Worker (`beeready-prod`):

| Exact name | What | Where to get it |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | A **restricted key** `rk_live_...` is enough (below) | https://dashboard.stripe.com/apikeys → Create restricted key |
| `STRIPE_PUBLISHABLE_KEY` | `pk_live_...`, the "Publishable key" at the top of the same page | https://dashboard.stripe.com/apikeys |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...`, "Signing secret" of the endpoint below | https://dashboard.stripe.com/webhooks → the endpoint → Reveal |
| `PAYMENTS_OPEN` | the text `yes`, added with type **Secret** like the others (a Secret is never touched by a release; a plain variable can be reset by one) | typed by hand, the last step |

**Restricted key permissions** (everything else "None"): PaymentIntents = Write, Charges = Read (the receipt reads which method paid), Checkout Sessions = Write. A full secret key `sk_live_...` also works but gives more power than needed, so use the restricted one.

Webhook endpoint: `https://beeready.ing/api/billing/webhook`, with these events: `payment_intent.succeeded`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created`.

PromptPay by slip is separate: it needs `PROMPTPAY_ID` (10-digit phone or 13-digit ID of the receiving account; optional `SLIP_VERIFY_KEY`) and also needs `PAYMENTS_OPEN=yes`. Leave `PROMPTPAY_ID` unset to keep it off. Use Stripe's own PromptPay (enable it in the Stripe Dashboard payment methods) if the money must land in the Stripe account.

## Order

1. Stripe account approved. Create the live restricted key, copy `pk_live_...`.
2. Add the webhook endpoint and copy its `whsec_...`.
3. Put the three Stripe values on `beeready-prod` as Worker secrets, typed into Cloudflare yourself (Workers & Pages → `beeready-prod` → Settings → Variables and secrets → Add, type "Secret"). Never paste them in chat, a PR or an issue; this repository is public.
4. Check `GET /api/billing/status`: `enabled` is still false (the switch is still off).
5. Add `PAYMENTS_OPEN` = `yes`, type "Secret". Within a minute `enabled` turns true: plan buttons go to the checkout, the landing plan buttons go to sign-up.
6. Make one real small payment with a real card, check the pass appears for that learner and the receipt shows the company details, then refund it in Stripe (`charge.refunded` takes the pass back).

To turn payment off again, delete `PAYMENTS_OPEN` (or save it as anything but `yes`): the buttons return to LINE at once. Passes already bought keep working.

Never use another company's Stripe account. Seller details on the receipt, terms and privacy pages are already Formula L Co., Ltd. (`packages/shared/src/site-config.ts`).

## PromptPay first, cards second

The checkout is Stripe's own payment form. It lists PromptPay first and cards second, and PromptPay opens selected. PromptPay through Stripe needs the method turned on for the account (Stripe Dashboard → Settings → Payment methods → PromptPay, and Stripe must approve it). The money lands in the Stripe account and the pass is granted by the webhook, with no slip. Until Stripe approves PromptPay the form shows the card only; nothing else breaks. Leave `PROMPTPAY_ID` unset, because it switches on the older own-QR and slip flow, which needs a receiving PromptPay account.
