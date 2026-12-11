import { fileURLToPath } from "node:url";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/**
 * API tests run inside workerd through @cloudflare/vitest-plugin.
 * `config: true` loads cloudflare.config.ts with mode "test" (fixed bindings, the UserProgress
 * Durable Object export). D1 migrations are read here (Node.js) and applied in test/setup.ts.
 */
export default defineConfig({
	plugins: [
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
	},
});
