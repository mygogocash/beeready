import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Runs before each test file. Storage is isolated per file, and applyD1Migrations() skips
// migrations that are already recorded, so this is safe to repeat.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
