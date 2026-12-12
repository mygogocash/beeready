import { defineConfig } from 'vitest/config'
// The import tests write all 100 questions to a local D1 through Payload. That takes about 3 s on
// a laptop and about 9 s on a GitHub-hosted runner, but a slow runner (shared disk) can run several
// times slower than that, past 30 s. The timeout only catches a hang, so it matches the 120 s that
// the beforeAll hooks allow for starting Payload.
export default defineConfig({ resolve: { tsconfigPaths: true }, test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 120_000 } })
