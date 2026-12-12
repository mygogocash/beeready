import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

import { fixtureCatalog, fixturePacks, putContent } from "./content-fixture";

// Runs before each test file. Storage is isolated per file, and applyD1Migrations() skips
// migrations that are already recorded, so this is safe to repeat. The content bucket gets the
// synthetic fixture (content/fixture), as `bun run content:seed` gives `cf dev`.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
await putContent(env.CONTENT, fixtureCatalog, fixturePacks);
