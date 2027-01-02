import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Social poster: publishes scheduled reels to BeeReady's own Instagram account through Meta's
 * official content publishing API. See README.md for the setup and the schedule file.
 *
 * IG_TOKEN (the Instagram access token) is an undeclared secret, so the Worker can be deployed
 * before the account is connected: without it nothing is posted.
 */
const ACCOUNT_ID = process.env.CF_ACCOUNT_ID || "187ab61ed9dbc6e616cb23e6b95aa8f1"; // GoGoCash

const COMPAT = { compatibilityDate: "2026-12-01", entrypoint: "src/index.ts" };

export default defineConfig((ctx) => {
	if (ctx.mode === "test") {
		return {
			accountId: ACCOUNT_ID,
			worker: {
				name: "beeready-social-test",
				...COMPAT,
				env: {
					SOCIAL: bindings.r2({ name: "beeready-social-test" }),
					PUBLIC_URL: bindings.text("https://poster.test"),
					IG_USERNAME: bindings.text("beeready.ing"),
					FB_PAGE_NAME: bindings.text("BeeReady"),
				},
			},
		};
	}
	if (ctx.mode === "development" || ctx.mode === undefined) {
		return {
			accountId: ACCOUNT_ID,
			worker: {
				name: "beeready-social-dev",
				...COMPAT,
				env: {
					SOCIAL: bindings.r2({ name: "beeready-social-test" }),
					PUBLIC_URL: bindings.text("https://poster.test"),
					IG_USERNAME: bindings.text("beeready.ing"),
					FB_PAGE_NAME: bindings.text("BeeReady"),
				},
			},
		};
	}
	// cf's default mode is "production": a bare `cf deploy` must not reach the live Worker.
	if (ctx.mode !== "prod") {
		throw new Error(`Unknown mode "${String(ctx.mode)}". Pass --mode prod.`);
	}
	return {
		accountId: ACCOUNT_ID,
		worker: {
			name: "beeready-social",
			...COMPAT,
			workersDev: true,
			previewUrls: false,
			observability: {
				enabled: true,
				logs: { enabled: true },
				traces: { enabled: true, headSamplingRate: 1 },
			},
			env: {
				SOCIAL: bindings.r2({ name: "beeready-social" }),
				PUBLIC_URL: bindings.text("https://beeready-social.myinternal.workers.dev"),
				// Nothing is posted if the token belongs to any other account.
				IG_USERNAME: bindings.text("beeready.ing"),
				// Facebook is scheduled only on the one Page whose name contains this.
				FB_PAGE_NAME: bindings.text("BeeReady"),
			},
			triggers: [triggers.scheduled({ schedule: "*/5 * * * *" })],
		},
	};
});
