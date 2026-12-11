// Test-only binding added in vitest.config.ts (miniflare.bindings), applied in test/setup.ts.
declare namespace Cloudflare {
	interface Env {
		TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
	}
}
