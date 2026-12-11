import { bindings, defineConfig } from "cf/config";

/**
 * cf configuration for the BeeReady Worker (Hono API + Expo static export).
 *
 * Modes replace the Wrangler environments:
 *   cf dev    --mode dev
 *   cf deploy --mode dev       -> beeready-dev.myinternal.workers.dev
 *   cf deploy --mode staging   -> beeready-staging.myinternal.workers.dev
 *
 * Static assets: with the Vite bundler there is no assets.directory field.
 * vite.config.mts points Vite's publicDir at ../app/dist (the Expo export), so
 * run `bun run --filter @beeready/app export:web` before `cf build`/`cf deploy`.
 *
 * D1 migrations: there is no migrations_dir field either. Apply them with
 *   cf d1 migrations apply <DATABASE_ID> --dir migrations [--local]
 * (see the db:migrate:* scripts in package.json).
 *
 * Secrets are never set here. Remote: `cf workers secrets update` (or
 * `cf deploy --secrets-file`). Local: the gitignored .dev.vars file.
 */

const ACCOUNT_ID = "187ab61ed9dbc6e616cb23e6b95aa8f1"; // GoGoCash

const LINE_CHANNEL_ID_PLACEHOLDER = "REPLACE_WITH_LINE_CHANNEL_ID";

const MODES = {
	dev: {
		name: "beeready-dev",
		url: "https://beeready-dev.myinternal.workers.dev",
		d1: { name: "beeready-dev", id: "e64fae69-196a-4beb-86d1-6989512ccbab" },
		// The LINE Login channel ID is public (it is the ID-token audience).
		lineChannelId: LINE_CHANNEL_ID_PLACEHOLDER as string,
	},
	staging: {
		name: "beeready-staging",
		url: "https://beeready-staging.myinternal.workers.dev",
		d1: { name: "beeready-staging", id: "1ee1a693-c37e-461d-b448-b0e43fd29dc0" },
		lineChannelId: LINE_CHANNEL_ID_PLACEHOLDER as string,
	},
} as const;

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
// bindings.secret() has no "optional" flag. LINE_CHANNEL_SECRET is therefore
// declared for a deployed mode only once that mode has a real lineChannelId:
// until then the Worker has no LINE secret (as with the Wrangler deploys), and
// once the channel ID is set, cf deploy enforces that the secret is uploaded
// too (provision.sh sends it from .dev.vars).
const LOCAL_MODES = new Set<string | undefined>([undefined, "development"]);

export default defineConfig((ctx) => {
	const local = LOCAL_MODES.has(ctx.mode);
	const mode = MODES[(local ? "dev" : ctx.mode) as keyof typeof MODES];
	if (!mode) {
		throw new Error(
			`Unknown mode "${ctx.mode}". Pass --mode dev or --mode staging.`,
		);
	}
	const lineSecret =
		local || mode.lineChannelId !== LINE_CHANNEL_ID_PLACEHOLDER
			? { LINE_CHANNEL_SECRET: bindings.secret() }
			: {};
	return {
		accountId: ACCOUNT_ID,
		worker: {
			name: mode.name,
			compatibilityDate: "2026-12-01",
			compatibilityFlags: ["nodejs_compat"],
			entrypoint: "src/index.ts",
			workersDev: true,
			previewUrls: false,
			observability: { enabled: true },
			assets: {
				htmlHandling: "auto-trailing-slash",
				notFoundHandling: "404-page",
				runWorkerFirst: ["/api/*"],
			},
			env: {
				BETTER_AUTH_URL: local ? bindings.secret() : bindings.text(mode.url),
				LINE_CHANNEL_ID: local
					? bindings.secret()
					: bindings.text(mode.lineChannelId),
				BETTER_AUTH_SECRET: bindings.secret(),
				...lineSecret,
				DB: bindings.d1(mode.d1),
				ASSETS: bindings.assets(),
			},
		},
	};
});
