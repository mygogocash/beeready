import { defineConfig } from 'vitest/config'
// The import tests write all 100 questions to a local D1 through Payload. That takes about 1 s on
// a laptop but more than Vitest's default 5 s on a GitHub-hosted runner, hence the longer timeout.
export default defineConfig({ resolve: { tsconfigPaths: true }, test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 30_000 } })
