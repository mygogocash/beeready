import type { NoticeQueueMessage } from './notices';

export interface Env {
  DB: D1Database;
  /** Optional "on": route read-only D1 lookups through D1 Sessions API (first-unconstrained). */
  D1_READ_REPLICATION?: string;
  /** Optional Cloudflare Queue for asynchronous scheduled notice fan-out. */
  NOTICE_QUEUE?: Queue<NoticeQueueMessage>;
  /** Private R2 bucket holding the live ครูผู้ช่วย question bank and flashcards (optional: falls back to bundled content). */
  KRU_CONTENT_R2?: R2Bucket;
  /** Absent in the Vitest runtime, which does not serve static assets. */
  ASSETS?: Fetcher;
  /** Public origin of this environment, e.g. https://beeready-dev.<subdomain>.workers.dev */
  BETTER_AUTH_URL: string;
  /** Secret (cf workers secrets / .dev.vars). */
  BETTER_AUTH_SECRET: string;
  /** LINE Login channel ID, or the placeholder while LINE is not set up (LINE sign-in stays off). */
  LINE_CHANNEL_ID: string;
  /** Secret; only declared once LINE_CHANNEL_ID is real. */
  LINE_CHANNEL_SECRET?: string;
  /** LINE MINI App channel ID (separate from LINE Login OAuth channel, same LINE Provider). */
  LINE_MINI_APP_CHANNEL_ID?: string;
  /** Google OAuth client ID (public). Empty = Google sign-in off. */
  GOOGLE_CLIENT_ID: string;
  /** Secret; only declared once GOOGLE_CLIENT_ID is set. */
  GOOGLE_CLIENT_SECRET?: string;
  /** Public Firebase Web config for Phone SMS OTP sign-in. All three required to enable phone auth. */
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_DOMAIN?: string;
  FIREBASE_PROJECT_ID?: string;
  /** Apple iOS bundle identifier for native Sign in with Apple ID token verification. */
  APPLE_BUNDLE_ID?: string;
  /** Apple Services ID for Web/Android OAuth Sign in with Apple (e.g. ing.beeready.app.web). */
  APPLE_CLIENT_ID?: string;
  /** Apple Developer Team ID (e.g. N66J8AA6TA). */
  APPLE_TEAM_ID?: string;
  /** 10-character Sign in with Apple Key ID. */
  APPLE_KEY_ID?: string;
  /** PKCS#8 .p8 private key secret (real newlines or literal \n). */
  APPLE_PRIVATE_KEY?: string;
  /** Optional static client-secret JWT override (tests/local dev). */
  APPLE_CLIENT_SECRET?: string;
  /** Rate limiter for guest sign-up, keyed by client IP. */
  GUEST_SIGNUP_LIMIT: RateLimit;
  /** Rate limiter for GET /api/check (practice answers), keyed by user ID. */
  ANSWER_CHECK_LIMIT: RateLimit;
  /** "false": the guest clean-up cron deletes. Anything else (or unset): it only logs counts. */
  GUEST_CLEANUP_DRY_RUN?: string;
  /** Launch promo size and length (src/promo.ts); defaults 1000 spots, 60 days. */
  PROMO_SPOTS?: string;
  /** People who must play the free daily set before its ranking opens (default 100). */
  FREE_RANK_MIN?: string;
  PROMO_DAYS?: string;
  /** "on": learners without a pass or free period get the free tier only (src/access.ts). Anything else: no limits. */
  PAYWALL?: string;
  /** Rate limiter for POST /api/billing/checkout (it reaches Stripe), keyed by user ID. */
  BILLING_LIMIT: RateLimit;
  /**
   * Secret, optional: the Anthropic API key for the AI tutor (POST /api/tutor). The tutor is on only
   * when it is set. It is not declared in cloudflare.config.ts for deployed modes, so a deploy never
   * fails without it; `cf deploy` keeps it once it is set on the Worker.
   */
  ANTHROPIC_API_KEY?: string;
  /** Anthropic's base URL through Cloudflare AI Gateway (the gateway "beeready"). */
  TUTOR_GATEWAY_URL: string;
  /** Secret, optional: the gateway's token, needed only when "Authenticated Gateway" is on. */
  AI_GATEWAY_TOKEN?: string;
  /** Rate limiter for POST /api/tutor, keyed by user ID (bursts only; normal use is unlimited). */
  TUTOR_USER_LIMIT: RateLimit;
  /** Rate limiter for POST /api/tutor from guests, keyed by client IP (many guests from one script). */
  TUTOR_IP_LIMIT: RateLimit;
  /** PostHog project API key (public client token, phc_…). Empty = PostHog off (src/analytics.ts). */
  POSTHOG_KEY?: string;
  /** PostHog ingestion host, e.g. https://us.i.posthog.com or https://eu.i.posthog.com. */
  POSTHOG_HOST?: string;
  /** Rate limiter for GET /api/account/export (download my data), keyed by user ID. */
  EXPORT_LIMIT: RateLimit;
  /**
   * "true": maintenance mode (503 pages and API, /api/health still answers). A Worker secret set
   * and removed with `cf workers secrets`, not declared in cloudflare.config.ts (see maintenance.ts).
   */
  MAINTENANCE?: string;
  /**
   * Stripe billing (src/billing.ts). Both are undeclared Worker secrets (like MAINTENANCE), so a
   * deploy needs none of them; without both, buying is off and /api/billing/* answers 503.
   * Set with `cf workers secrets update`. Use a restricted key (rk_...), not a full-access one.
   */
  /**
   * Payments are OFF unless this is exactly "yes" (L, 2026-12-22: no money moves through the site; plan
   * buttons go to the LINE OA instead). A key added by mistake cannot switch them on. The payment code stays.
   */
  PAYMENTS_OPEN?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** Stripe publishable key (pk_..., not secret): turns on the in-app card form (Payment Element). */
  STRIPE_PUBLISHABLE_KEY?: string;
  /**
   * Company PromptPay ID (phone 0xxxxxxxxx, or 13-digit tax ID): turns on the direct PromptPay QR
   * and slip check (src/promptpay.ts). Unset: the PromptPay tab is hidden.
   */
  PROMPTPAY_ID?: string;
  /** Expected receiver account name tokens separated by `|` (checked on EasySlip responses; unset fails closed to review). */
  PROMPTPAY_RECEIVER_NAME?: string;
  /** Slip-check API key (EasySlip, undeclared secret). Unset: every slip goes to the team to check. */
  SLIP_VERIFY_KEY?: string;
  /** Optional private bucket that keeps slip images for the team's check. */
  SLIP_R2?: R2Bucket;
  /**
   * Resend API key (send-only), an undeclared Worker secret like MAINTENANCE. Set: password reset and
   * notice mails are sent. Unset (local, tests): no mail is sent.
   */
  RESEND_API_KEY?: string;
  /** 'on' (with RESEND_API_KEY): email sign-ups must verify their address before signing in. Unset: sign-up signs in at once. */
  EMAIL_VERIFICATION?: string;
  /**
   * Epoch ms (digits) when email verification went live on this Worker: set it with RESEND_API_KEY.
   * Only email sign-ups created after it are ever cleaned up as "unverified"; accounts made before
   * (when sign-up signed in at once) are never touched. Unset: no clean-up runs.
   */
  EMAIL_VERIFY_SINCE?: string;
  /**
   * Bearer token the admin studio uses to read GET /api/admin/reports (an undeclared Worker secret
   * like MAINTENANCE). Unset: that route answers 404, as if it did not exist.
   */
  REPORTS_READ_TOKEN?: string;
  /**
   * Bearer token the admin studio uses to write admin settings (PUT /api/admin/kru-settings).
   * Separate from REPORTS_READ_TOKEN, which stays read-only for reports.
   */
  SETTINGS_WRITE_TOKEN?: string;
  /** Sender for account mail; default noreply@formulal.cc. */
  MAIL_FROM?: string;
  /**
   * Channel access token of the BeeReady LINE Official Account (Messaging API), an undeclared Worker
   * secret. Its channel must sit in the same LINE Provider as the login / mini app channels, so the
   * LINE user IDs match. Unset: notices are not sent on LINE (inbox, push and email still are).
   */
  LINE_MESSAGING_TOKEN?: string;
}

/**
 * Email sign-ups must verify their address first. Off since 2026-12-24 (L: "register > logged in", no extra
 * step), on every environment, also where a mail sender is configured: it needs both the key and the switch.
 */
export function emailVerificationOn(env: Env): boolean {
  return !!env.RESEND_API_KEY && env.EMAIL_VERIFICATION === 'on';
}

export const LINE_CHANNEL_ID_PLACEHOLDER = 'REPLACE_WITH_LINE_CHANNEL_ID';

export function googleEnabled(env: Env): boolean {
  return !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET;
}

export function lineEnabled(env: Env): boolean {
  return !!env.LINE_CHANNEL_ID && env.LINE_CHANNEL_ID !== LINE_CHANNEL_ID_PLACEHOLDER && !!env.LINE_CHANNEL_SECRET;
}

/** Allowed LINE channel IDs for LIFF ID-token verification (MINI App channel + Web/Native LINE Login channel). */
export function lineMiniAppChannelIds(env: Env): string[] {
  const candidates = [
    env.LINE_MINI_APP_CHANNEL_ID?.trim(),
    lineEnabled(env) ? env.LINE_CHANNEL_ID.trim() : undefined,
  ];
  return Array.from(
    new Set(candidates.filter((id): id is string => !!id && id !== LINE_CHANNEL_ID_PLACEHOLDER)),
  );
}

export function firebaseWebConfig(env: Env): { apiKey: string; authDomain: string; projectId: string } | null {
  if (!env.FIREBASE_API_KEY || !env.FIREBASE_AUTH_DOMAIN || !env.FIREBASE_PROJECT_ID) return null;
  return {
    apiKey: env.FIREBASE_API_KEY,
    authDomain: env.FIREBASE_AUTH_DOMAIN,
    projectId: env.FIREBASE_PROJECT_ID,
  };
}

export function phoneEnabled(env: Env): boolean {
  return firebaseWebConfig(env) !== null;
}

export function appleNativeEnabled(env: Env): boolean {
  return !!env.APPLE_BUNDLE_ID;
}

export function appleWebEnabled(env: Env): boolean {
  return (
    !!env.APPLE_CLIENT_ID &&
    (!!env.APPLE_CLIENT_SECRET || (!!env.APPLE_TEAM_ID && !!env.APPLE_KEY_ID && !!env.APPLE_PRIVATE_KEY))
  );
}

export function appleEnabled(env: Env): boolean {
  return appleNativeEnabled(env) || appleWebEnabled(env);
}
