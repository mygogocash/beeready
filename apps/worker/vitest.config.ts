import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * Lesson and question files carry their diagrams as inline SVG (a wide and a phone layout). With all
 * ภาค ก lessons in, the content grew past what the Vitest pool can pass to workerd on GitHub-hosted
 * runners: test files crashed with "WebSocket protocol error 1009: Message is too large". No API test
 * reads the SVG text, so in tests every { wide, phone } SVG pair becomes an empty SVG. The deployed
 * Worker still bundles the full files.
 */
const EMPTY_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
function slimSvg(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(slimSvg);
	if (value && typeof value === "object") {
		const o = value as Record<string, unknown>;
		if (typeof o.wide === "string" && typeof o.phone === "string" && o.wide.startsWith("<svg")) {
			return { ...o, wide: EMPTY_SVG, phone: EMPTY_SVG };
		}
		return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, slimSvg(v)]));
	}
	return value;
}
const slimKruContent: Plugin = {
	name: "slim-kru-content-svg",
	enforce: "pre",
	load(id) {
		const file = id.split("?")[0];
		if (!/[\\/]content[\\/]kru[\\/](questions|lessons)[\\/][^\\/]+\.json$/.test(file)) return null;
		return JSON.stringify(slimSvg(JSON.parse(readFileSync(file, "utf8"))));
	},
};

/**
 * API tests run inside workerd through @cloudflare/vitest-plugin.
 * `config: true` loads cloudflare.config.ts with mode "test" (fixed bindings, the UserProgress
 * Durable Object export). D1 migrations are read here (Node.js) and applied in test/setup.ts.
 */
export default defineConfig({
	plugins: [
		slimKruContent,
		cloudflareTest(async () => {
			const migrations = await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url).href));
			return {
				config: true,
				remoteBindings: false,
				miniflare: {
					bindings: { TEST_MIGRATIONS: migrations },
				},
			};
		}),
	],
	test: {
		include: ["test/**/*.test.ts"],
		setupFiles: ["./test/setup.ts"],
		// Every test drives the Worker, D1 and Durable Objects on local SQLite files. A test takes under
		// a second on a laptop, but a slow GitHub-hosted runner (shared disk and CPU) ran the whole
		// suite 4-8 times slower and pushed tests past Vitest's default 5 s. The timeouts only catch a
		// hang; the job's own timeout bounds the run.
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});
