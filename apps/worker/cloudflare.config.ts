import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { bindings, defineConfig, exports, triggers } from "cf/config";

/**
 * cf configuration for the BeeReady Worker (Hono API + Expo static export).
 *
 * Modes replace the Wrangler environments:
 *   cf dev                     -> local (reads .dev.vars)
 *   cf deploy --mode dev       -> beeready-dev.myinternal.workers.dev
 *   cf deploy --mode staging   -> beeready-staging.myinternal.workers.dev
 *   cf deploy --mode prod      -> https://beeready.ing (Worker beeready-prod, D1 beeready-prod)
 *   Custom domains: production beeready.ing (with 301 redirect from www.beeready.ing);
 *   staging and dev remain on workers.dev.
 *   Email sends from noreply@formulal.cc (verified in Resend). RESEND_API_KEY is integrated via
 *   src/kru/mail.ts and src/auth.ts for email verification and password reset, and is set as an
 *   undeclared secret on dev and staging (pair with EMAIL_VERIFY_SINCE on new deployments).
 *   vitest (mode "test")       -> API tests in the Workers runtime, fixed test values
 *
 * Static assets: with the Vite bundler there is no assets.directory field.
 * vite.config.mts points Vite's publicDir at ../app/dist (the Expo export), so
 * run `bun run --filter @beeready/app export:web` before `cf build`/`cf deploy`.
 *
 * D1 (Better Auth only) migrations: there is no migrations_dir field either.
 *   cf d1 migrations apply <DATABASE_ID> --dir migrations [--local]
 *
 * Progress lives in one SQLite-backed Durable Object per user (UserProgress,
 * declared under `exports`). The Worker reaches it through ctx.exports, so it
 * needs no binding. The weekly XP league is one WeeklyLeaderboard object per
 * Bangkok week, reached the same way (also from inside UserProgress).
 *
 * Cron: once a day, guests inactive for 90 days are deleted (src/guest-cleanup.ts).
 * It deletes only when GUEST_CLEANUP_DRY_RUN is "false"; otherwise it counts and logs only. Every
 * hour, the purge queue finishes deletions whose erase failed (src/user-deletion.ts).
 *
 * Stripe billing (src/billing.ts): STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are undeclared
 * secrets too; buying stays off (503) until both are set (README.md, "Payments (Stripe)").
 * Locally, put them in .dev.vars. PAYWALL ("off" by default) switches the free-tier limits on.
 *
 * Admin integration secrets (undeclared, set via `cf workers secrets update`):
 *   - REPORTS_READ_TOKEN: lets the admin reports inbox read GET /api/admin/reports.
 *   - SETTINGS_WRITE_TOKEN: separate token letting the admin push PUT /api/admin/kru-settings.
 *   - EMAIL_VERIFY_SINCE: epoch ms cutoff paired with RESEND_API_KEY for unverified-account cleanup.
 *   - LINE_MESSAGING_TOKEN: optional; the OA's Messaging API channel access token. Turns on LINE
 *     notifications (src/notices.ts); without it LINE sends are skipped (README, LINE MINI App setup).
 *
 * Maintenance mode: the MAINTENANCE secret ("true" = on) is deliberately not declared here, so it
 * is switched with `cf workers secrets update|delete` without a redeploy, and a deploy keeps it
 * (see README.md, "Maintenance mode"). Locally, put MAINTENANCE=true in .dev.vars.
 *
 * AI tutor (src/tutor.ts): Claude through the Cloudflare AI Gateway "beeready" (TUTOR_GATEWAY_URL).
 * It is on only when the Worker has the ANTHROPIC_API_KEY secret. That secret is optional, so it is
 * not declared for deployed modes (cf refuses to deploy while a declared secret is unset): set it
 * with `cf workers secrets update` and `cf deploy` keeps it (README, "AI tutor").
 *
 * Analytics: PostHog's project key and host per mode (posthogKey, posthogHost; locally POSTHOG_KEY
 * and POSTHOG_HOST in .dev.vars). The key is a public client token; empty = PostHog off, and the
 * app only loads it after the learner accepts analytics. Served to the app by GET /api/features.
 * The Cloudflare Web Analytics site token is per host in apps/app/src/lib/config.ts, because the
 * beacon goes in the static HTML, which is the same build for every mode.
 *
 * Secrets are never set here. Remote: `cf workers secrets update` (or
 * `cf deploy --secrets-file`). Local: the gitignored .dev.vars file.
 */

const ACCOUNT_ID = process.env.CF_ACCOUNT_ID || "187ab61ed9dbc6e616cb23e6b95aa8f1"; // GoGoCash

const LINE_CHANNEL_ID_PLACEHOLDER = "REPLACE_WITH_LINE_CHANNEL_ID";

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "756656922343-62nd4hi07jehhbdalnuedcs01cjp2qp4.apps.googleusercontent.com";
const LINE_LOGIN_CHANNEL_ID = process.env.LINE_LOGIN_CHANNEL_ID || "2013297080";
const FIREBASE_CONFIG = {
	apiKey: process.env.FIREBASE_API_KEY || "AIzaSyBd9S89d1UZVNaUnrwZGr9hfuC6qZ1UaME",
	authDomain: process.env.FIREBASE_AUTH_DOMAIN || "beeready-676aa.firebaseapp.com",
	projectId: process.env.FIREBASE_PROJECT_ID || "beeready-676aa",
} as const;
const APPLE_BUNDLE_ID = process.env.APPLE_BUNDLE_ID || "ing.beeready.app";
const APPLE_CLIENT_ID = process.env.APPLE_CLIENT_ID || "ing.beeready.app.web";
const APPLE_TEAM_ID = process.env.APPLE_TEAM_ID || "N66J8AA6TA";
const APPLE_KEY_ID = process.env.APPLE_KEY_ID || "A35326353Z";
const PROD_HOST = process.env.PROD_HOST || "beeready.ing";
const PROD_WWW_HOST = process.env.PROD_WWW_HOST || "www.beeready.ing";

const MODES = {
	dev: {
		name: "beeready-dev",
		url: "https://beeready-dev.myinternal.workers.dev",
		d1: { name: "beeready-dev", id: "e64fae69-196a-4beb-86d1-6989512ccbab" },
		r2: { name: "beeready-kru-content-dev" },
		slipsR2: { name: "beeready-slips-dev" },
		noticeQueue: "beeready-notices-dev",
		noticeDlq: "beeready-notices-dev-dlq",
		d1ReadReplication: "off" as string,
		// The LINE Login channel ID is public (it is the ID-token audience).
		lineChannelId: LINE_LOGIN_CHANNEL_ID as string,
		lineMiniAppChannelId: (process.env.LINE_MINI_APP_CHANNEL_ID_DEV || "2013293537") as string,
		// The Google OAuth client ID is public (it appears in the sign-in URL).
		// Empty = Google sign-in off; the app hides the button.
		googleClientId: GOOGLE_CLIENT_ID as string,
		firebase: FIREBASE_CONFIG,
		appleBundleId: APPLE_BUNDLE_ID,
		appleClientId: APPLE_CLIENT_ID,
		appleTeamId: APPLE_TEAM_ID,
		appleKeyId: APPLE_KEY_ID,
		// PostHog project API key (phc_…, public) and ingestion host. Empty key = PostHog off.
		posthogKey: "" as string,
		posthogHost: "https://us.i.posthog.com" as string,
		rateLimitNamespace: "7101",
		checkLimitNamespace: "7111",
		exportLimitNamespace: "7121",
		billingLimitNamespace: "7131",
		tutorUserLimitNamespace: "7141",
		tutorIpLimitNamespace: "7151",
		// "false" = the guest clean-up deletes; anything else only logs counts.
		guestCleanupDryRun: "false" as string,
	},
	staging: {
		name: "beeready-staging",
		url: "https://beeready-staging.myinternal.workers.dev",
		d1: { name: "beeready-staging", id: "1ee1a693-c37e-461d-b448-b0e43fd29dc0" },
		r2: { name: "beeready-kru-content-staging" },
		slipsR2: { name: "beeready-slips-staging" },
		noticeQueue: "beeready-notices-staging",
		noticeDlq: "beeready-notices-staging-dlq",
		d1ReadReplication: "off" as string,
		lineChannelId: LINE_LOGIN_CHANNEL_ID as string,
		lineMiniAppChannelId: (process.env.LINE_MINI_APP_CHANNEL_ID_STAGING || "2013293538") as string,
		googleClientId: GOOGLE_CLIENT_ID as string,
		firebase: FIREBASE_CONFIG,
		appleBundleId: APPLE_BUNDLE_ID,
		appleClientId: APPLE_CLIENT_ID,
		appleTeamId: APPLE_TEAM_ID,
		appleKeyId: APPLE_KEY_ID,
		posthogKey: "" as string,
		posthogHost: "https://us.i.posthog.com" as string,
		rateLimitNamespace: "7102",
		checkLimitNamespace: "7112",
		exportLimitNamespace: "7122",
		billingLimitNamespace: "7132",
		tutorUserLimitNamespace: "7142",
		tutorIpLimitNamespace: "7152",
		guestCleanupDryRun: "false" as string,
	},
	// Production. The mode key is "prod", not "production": cf's default mode is "production", and
	// a bare `cf deploy` must never reach the live site. Served only on its custom domain.
	prod: {
		name: "beeready-prod",
		url: `https://${PROD_HOST}`,
		d1: { name: "beeready-prod", id: "5db75a5e-5064-48a6-86c1-df0b3d9738e0" },
		r2: { name: "beeready-kru-content-prod" },
		slipsR2: { name: "beeready-slips-prod" },
		noticeQueue: "beeready-notices-prod",
		noticeDlq: "beeready-notices-prod-dlq",
		d1ReadReplication: "on" as string,
		lineChannelId: LINE_LOGIN_CHANNEL_ID as string,
		lineMiniAppChannelId: (process.env.LINE_MINI_APP_CHANNEL_ID_PROD || "2013293539") as string,
		googleClientId: GOOGLE_CLIENT_ID as string,
		firebase: FIREBASE_CONFIG,
		appleBundleId: APPLE_BUNDLE_ID,
		appleClientId: APPLE_CLIENT_ID,
		appleTeamId: APPLE_TEAM_ID,
		appleKeyId: APPLE_KEY_ID,
		posthogKey: "" as string,
		posthogHost: "https://us.i.posthog.com" as string,
		rateLimitNamespace: "7104",
		checkLimitNamespace: "7114",
		exportLimitNamespace: "7124",
		billingLimitNamespace: "7134",
		tutorUserLimitNamespace: "7144",
		tutorIpLimitNamespace: "7154",
		guestCleanupDryRun: "false" as string,
	},
} as const;

const WORKER_EXPORTS = {
	UserProgress: exports.durableObject({ storage: "sqlite" }),
	// One object per league week ("2026-W50"): the weekly XP board (tab อันดับ).
	WeeklyLeaderboard: exports.durableObject({ storage: "sqlite" }),
	// One object per AI tutor cache key: concurrent first requests share one generation (src/tutor-do.ts).
	TutorGenerator: exports.durableObject({ storage: "sqlite" }),
};

// Guest sign-up (POST /api/auth/sign-in/anonymous) per client IP: each call creates a D1 user, so
// cap it. 30 a minute leaves room for many devices behind one carrier-grade NAT or school network.
// Namespace IDs are account-wide integers chosen by us; one per mode keeps the counters apart.
const GUEST_SIGNUP_LIMIT = { limit: 30, period: 60 } as const;
// `cf dev` has no cf-connecting-ip, so every local browser shares one key ("local"). The e2e smoke
// signs up a fresh guest in almost every test, from parallel workers, and went past 30 a minute.
// Local runs only: deployed modes keep the limit above.
const LOCAL_GUEST_SIGNUP_LIMIT = { limit: 1000, period: 60 } as const;

// Practice answer checks (GET /api/check) per user. The browser's packs carry no answers, so each
// check reveals one; 60 a minute is far above a person answering (one every few seconds) and
// slows a script that walks the question IDs. The Vitest mode uses the same limit.
const ANSWER_CHECK_LIMIT = { limit: 60, period: 60 } as const;

// AI tutor (POST /api/tutor): free and unlimited for real use, so these only stop bursts. A learner
// taps a button after reading the feedback, far below 20 a minute. Every text is cached and shared,
// so requests past the first per question cost a D1 read, not a model call.
const TUTOR_USER_LIMIT = { limit: 20, period: 60 } as const;
// Guests only, per client IP: a script can create 30 guests a minute from one IP. 120 a minute leaves
// room for a classroom of guests behind one school network or carrier-grade NAT.
const TUTOR_IP_LIMIT = { limit: 120, period: 60 } as const;

/** Anthropic through Cloudflare AI Gateway: the gateway "beeready" in the GoGoCash account (logs, spend). */
const TUTOR_GATEWAY_URL = `https://gateway.ai.cloudflare.com/v1/${ACCOUNT_ID}/beeready/anthropic`;

// "Download my data" (GET /api/account/export) per user: each export reads the user's whole history.
// A person needs one; a few a minute covers a retry. The Vitest mode uses the same limit.
const EXPORT_LIMIT = { limit: 3, period: 60 } as const;

// Checkout and portal creation (POST /api/billing/*) per user: each call creates a Stripe object, so
// cap it. A person clicks once; ten a minute covers retries and a double click.
const BILLING_LIMIT = { limit: 10, period: 60 } as const;

// 20:17 UTC = 03:17 in Bangkok, the quietest hour. Off the hour, so it does not queue behind the
// many cron jobs that start at :00. A short purge-queue pass, then the guest clean-up.
const GUEST_CLEANUP_CRON = "17 20 * * *";
// Every hour: the purge queue only. scheduled() in src/index.ts tells the two apart by the hour
// field: "*" is this hourly run.
const PURGE_QUEUE_CRON = "47 * * * *";
// Every 15 minutes: notifications (study reminders at each learner's time, official dates, trial, nudge).
// Same string as NOTICE_CRON in src/notices.ts, which scheduled() matches.
const NOTICE_CRON = "*/15 * * * *";

// The app's pages go through the Worker first, only so that maintenance mode can answer them
// (src/maintenance.ts); everything else passes straight to the static assets. Static files that
// are not pages skip the Worker entirely: bundles, fonts, packs, icons, the manifest.
const RUN_WORKER_FIRST = [
	"/*",
	"!/_expo/*",
	"!/assets/*",
	"!/packs/*",
	"!/print/*",
	"!/icons/*",
	"!/landing-img/*",
	"!/brand/*",
	"!/og-image.png",
	"!/robots.txt",
	"!/sitemap.xml",
	"!/llms.txt",
	"!/llms-full.txt",
	"!/favicon.ico",
	"!/apple-touch-icon.png",
	"!/manifest.webmanifest",
	"!/mail/*",
	"!/free/*.pdf",
];


const COMPAT = {
	compatibilityDate: "2026-12-01",
	compatibilityFlags: ["nodejs_compat"],
};

/** Values in the gitignored .dev.vars, for deciding which optional secrets exist locally. */
function readDevVars(): Record<string, string> {
	const path = fileURLToPath(new URL(".dev.vars", import.meta.url).href);
	if (!existsSync(path)) return {};
	const out: Record<string, string> = {};
	for (const line of readFileSync(path, "utf8").split("\n")) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
		if (m && m[2]) out[m[1]!] = m[2];
	}
	return out;
}

// Local runs: `cf dev` without --mode runs as "development", and resource
// commands such as `cf d1 migrations apply --local` load this file with no mode
// at all. Both get the dev Worker and D1 binding (local simulation), but
// BETTER_AUTH_URL and LINE_CHANNEL_ID become secret bindings so that they are
// read from .dev.vars: the Vite plugin only fills *secret* bindings from
// .dev.vars and never overrides a text binding (Wrangler did override vars).
// `cf build`/`cf deploy` default to "production", which is rejected so that a
// stray Worker is never deployed.
//
// cf refuses to deploy while any declared secret is unset on the Worker, and
// bindings.secret() has no "optional" flag. LINE_CHANNEL_SECRET and
// GOOGLE_CLIENT_SECRET are therefore declared for a deployed mode only once
// that mode has a real channel/client ID: until then the Worker has no such
// secret, and once the ID is set, cf deploy enforces that the secret is
// uploaded too (provision.sh sends it from .dev.vars).
const LOCAL_MODES = new Set<string | undefined>([undefined, "development"]);

export default defineConfig((ctx) => {
	if (ctx.mode === "test") {
		// Vitest (@cloudflare/vitest-plugin): fixed, non-secret test values so the
		// suite runs the same on every machine and in CI.
		return {
			accountId: ACCOUNT_ID,
			worker: {
				name: "beeready-test",
				...COMPAT,
				entrypoint: "src/index.ts",
				env: {
					BETTER_AUTH_URL: bindings.text("http://localhost"),
					BETTER_AUTH_SECRET: bindings.text("test-only-secret-0123456789abcdef0123456789abcdef"),
					LINE_CHANNEL_ID: bindings.text(LINE_CHANNEL_ID_PLACEHOLDER),
					GOOGLE_CLIENT_ID: bindings.text("beeready-test.apps.googleusercontent.com"),
					GOOGLE_CLIENT_SECRET: bindings.text("test-google-client-secret"),
					DB: bindings.d1({ name: "beeready-test" }),
					KRU_CONTENT_R2: bindings.r2({ name: "beeready-kru-content-test" }),
					GUEST_SIGNUP_LIMIT: bindings.rateLimit({ namespace: "7103", simple: { limit: 1000, period: 60 } }),
					ANSWER_CHECK_LIMIT: bindings.rateLimit({ namespace: "7113", simple: ANSWER_CHECK_LIMIT }),
					EXPORT_LIMIT: bindings.rateLimit({ namespace: "7123", simple: EXPORT_LIMIT }),
					BILLING_LIMIT: bindings.rateLimit({ namespace: "7133", simple: BILLING_LIMIT }),
					GUEST_CLEANUP_DRY_RUN: bindings.text("false"),
					PROMO_SPOTS: bindings.text("3"),
					PROMO_DAYS: bindings.text("60"),
					// Payments are off unless this is "yes" (src/env.ts); the billing tests need them on.
					PAYMENTS_OPEN: bindings.text("yes"),
					// Fixed fake Stripe values; the tests replace the Stripe client (test/billing.test.ts).
					STRIPE_SECRET_KEY: bindings.text("sk_test_beeready_fake"),
					STRIPE_WEBHOOK_SECRET: bindings.text("whsec_beeready_test"),
					STRIPE_PUBLISHABLE_KEY: bindings.text("pk_test_beeready_fake"),
					// Fake company PromptPay ID; the tests replace the slip reader (test/promptpay.test.ts).
					PROMPTPAY_ID: bindings.text("0812345678"),
					PROMPTPAY_RECEIVER_NAME: bindings.text("Formula L|ฟอร์มูล่า"),
					PAYWALL: bindings.text("off"),
					// The tests mock every outbound fetch: this host is never reached.
					ANTHROPIC_API_KEY: bindings.text("test-anthropic-key"),
					TUTOR_GATEWAY_URL: bindings.text("https://gateway.test/v1/test-account/beeready/anthropic"),
					TUTOR_USER_LIMIT: bindings.rateLimit({ namespace: "7143", simple: TUTOR_USER_LIMIT }),
					TUTOR_IP_LIMIT: bindings.rateLimit({ namespace: "7153", simple: TUTOR_IP_LIMIT }),
					// A made-up project key, so /api/features reports PostHog in the tests.
					POSTHOG_KEY: bindings.text("phc_testOnlyKey0123456789abcdef"),
					POSTHOG_HOST: bindings.text("https://posthog.test.invalid"),
				},
				exports: WORKER_EXPORTS,
			},
		};
	}

	const local = LOCAL_MODES.has(ctx.mode);
	const mode = MODES[(local ? "dev" : ctx.mode) as keyof typeof MODES];
	if (!mode) {
		throw new Error(
			`Unknown mode "${ctx.mode}". Pass --mode dev, staging or prod.`,
		);
	}
	const devVars = local ? readDevVars() : {};
	const googleClientId = local ? (devVars.GOOGLE_CLIENT_ID ?? "") : mode.googleClientId;
	const lineSecret =
		local || mode.lineChannelId !== LINE_CHANNEL_ID_PLACEHOLDER
			? { LINE_CHANNEL_SECRET: bindings.secret() }
			: {};
	const googleSecret =
		googleClientId && (!local || devVars.GOOGLE_CLIENT_SECRET)
			? { GOOGLE_CLIENT_SECRET: bindings.secret() }
			: {};
	const appleSecret =
		!local || devVars.APPLE_PRIVATE_KEY
			? { APPLE_PRIVATE_KEY: bindings.secret() }
			: {};
	// The AI tutor's key is optional: declared only for a local run whose .dev.vars has it (so
	// `cf dev` loads it). Deployed modes never declare it, so a deploy cannot fail without it; once
	// it is set on the Worker, `cf deploy` keeps it and the tutor turns on.
	const tutorSecrets = local
		? {
				...(devVars.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: bindings.secret() } : {}),
				...(devVars.AI_GATEWAY_TOKEN ? { AI_GATEWAY_TOKEN: bindings.secret() } : {}),
			}
		: {};
	// Local only, and only when .dev.vars has it: deployed Workers get MAINTENANCE as an undeclared
	// secret (a declared one would have to be set before every deploy).
	const maintenance = local && devVars.MAINTENANCE ? { MAINTENANCE: bindings.secret() } : {};
	// Same for Stripe: local only, and only the names .dev.vars has (src/billing.ts).
	const stripeLocal = Object.fromEntries(
		["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PUBLISHABLE_KEY", "PROMPTPAY_ID", "PROMPTPAY_RECEIVER_NAME", "SLIP_VERIFY_KEY"]
			.filter((k) => local && devVars[k])
			.map((k) => [k, bindings.secret()]),
	);
	return {
		accountId: ACCOUNT_ID,
		worker: {
			name: mode.name,
			...COMPAT,
			entrypoint: "src/index.ts",
			// Production serves beeready.ing as canonical; www.beeready.ing stays attached
			// to issue 301 redirects (src/index.ts). The beeready.ing zone is active in the
			// GoGoCash Cloudflare account.
			workersDev: ctx.mode !== "prod",
			...(ctx.mode === "prod" ? { domains: [PROD_HOST, PROD_WWW_HOST] } : {}),
			previewUrls: false,
			observability: {
				enabled: true,
				logs: { enabled: true },
				traces: { enabled: true, headSamplingRate: 0.1 },
			},
			assets: {
				htmlHandling: "auto-trailing-slash",
				notFoundHandling: "404-page",
				runWorkerFirst: RUN_WORKER_FIRST,
			},
			env: {
				BETTER_AUTH_URL: local ? bindings.secret() : bindings.text(mode.url),
				LINE_CHANNEL_ID: local
					? bindings.secret()
					: bindings.text(mode.lineChannelId),
				LINE_MINI_APP_CHANNEL_ID: bindings.text(local ? (devVars.LINE_MINI_APP_CHANNEL_ID ?? mode.lineMiniAppChannelId) : mode.lineMiniAppChannelId),
				GOOGLE_CLIENT_ID: bindings.text(googleClientId),
				FIREBASE_API_KEY: bindings.text(local ? (devVars.FIREBASE_API_KEY ?? mode.firebase.apiKey) : mode.firebase.apiKey),
				FIREBASE_AUTH_DOMAIN: bindings.text(local ? (devVars.FIREBASE_AUTH_DOMAIN ?? mode.firebase.authDomain) : mode.firebase.authDomain),
				FIREBASE_PROJECT_ID: bindings.text(local ? (devVars.FIREBASE_PROJECT_ID ?? mode.firebase.projectId) : mode.firebase.projectId),
				APPLE_BUNDLE_ID: bindings.text(local ? (devVars.APPLE_BUNDLE_ID ?? mode.appleBundleId) : mode.appleBundleId),
				APPLE_CLIENT_ID: bindings.text(local ? (devVars.APPLE_CLIENT_ID ?? mode.appleClientId) : mode.appleClientId),
				APPLE_TEAM_ID: bindings.text(local ? (devVars.APPLE_TEAM_ID ?? mode.appleTeamId) : mode.appleTeamId),
				APPLE_KEY_ID: bindings.text(local ? (devVars.APPLE_KEY_ID ?? mode.appleKeyId) : mode.appleKeyId),
				BETTER_AUTH_SECRET: bindings.secret(),
				...lineSecret,
				...googleSecret,
				...appleSecret,
				DB: bindings.d1(mode.d1),
				KRU_CONTENT_R2: bindings.r2(mode.r2),
				// PromptPay slips waiting for the team (promptpay.ts, admin-slips.ts) live under slips/ in a
				// dedicated private bucket (30-day lifecycle); SLIP_R2_BUCKET can still override per build.
				SLIP_R2: bindings.r2({ name: process.env.SLIP_R2_BUCKET || mode.slipsR2.name }),
				...(local ? {} : { NOTICE_QUEUE: bindings.queue({ name: mode.noticeQueue }) }),
				ASSETS: bindings.assets(),
				GUEST_SIGNUP_LIMIT: bindings.rateLimit({
					namespace: mode.rateLimitNamespace,
					simple: local ? LOCAL_GUEST_SIGNUP_LIMIT : GUEST_SIGNUP_LIMIT,
				}),
				ANSWER_CHECK_LIMIT: bindings.rateLimit({ namespace: mode.checkLimitNamespace, simple: ANSWER_CHECK_LIMIT }),
				EXPORT_LIMIT: bindings.rateLimit({ namespace: mode.exportLimitNamespace, simple: EXPORT_LIMIT }),
				BILLING_LIMIT: bindings.rateLimit({ namespace: mode.billingLimitNamespace, simple: BILLING_LIMIT }),
				...maintenance,
				...stripeLocal,
				// Local runs default to a dry run, so a scheduled-handler test cannot wipe local data.
				// Launch promo (src/promo.ts): first N sign-ups free for D days, then a 30-day trial (admin-configurable).
				PROMO_SPOTS: bindings.text("0"),
				PROMO_DAYS: bindings.text("60"),
				// Free-tier limits (10 questions a day, mocks and analysis locked): "on" switches them on.
				PAYWALL: bindings.text("off"),
				D1_READ_REPLICATION: bindings.text(local ? "off" : mode.d1ReadReplication),
				GUEST_CLEANUP_DRY_RUN: bindings.text(local ? "true" : mode.guestCleanupDryRun),
				TUTOR_GATEWAY_URL: bindings.text(TUTOR_GATEWAY_URL),
				TUTOR_USER_LIMIT: bindings.rateLimit({ namespace: mode.tutorUserLimitNamespace, simple: TUTOR_USER_LIMIT }),
				TUTOR_IP_LIMIT: bindings.rateLimit({ namespace: mode.tutorIpLimitNamespace, simple: TUTOR_IP_LIMIT }),
				...tutorSecrets,
				POSTHOG_KEY: bindings.text(local ? (devVars.POSTHOG_KEY ?? "") : mode.posthogKey),
				POSTHOG_HOST: bindings.text(local ? (devVars.POSTHOG_HOST ?? mode.posthogHost) : mode.posthogHost),
			},
			exports: WORKER_EXPORTS,
			triggers: [
				triggers.scheduled({ schedule: GUEST_CLEANUP_CRON }),
				triggers.scheduled({ schedule: PURGE_QUEUE_CRON }),
				triggers.scheduled({ schedule: NOTICE_CRON }),
				...(local
					? []
					: [
							triggers.queue({
								name: mode.noticeQueue,
								deadLetterQueue: mode.noticeDlq,
								maxBatchSize: 50,
								maxBatchTimeout: 5,
								maxRetries: 3,
								retryDelay: 30,
							}),
						]),
			],
		},
	};
});
