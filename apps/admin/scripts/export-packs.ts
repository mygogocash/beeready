/**
 * Writes the published questions as new versions of the source packs in content/packs (with the
 * answer key), updates the catalog, then runs `bun run packs` so apps/app/public/packs is rebuilt
 * from them without answers. See ADMIN.md, "Publish to the app".
 */
import { getPayload } from 'payload'

import { exportPacks } from '../src/lib/pack-files'
import { type CmsQuestion, ExportError } from '../src/lib/packs'
import config from '../src/payload.config'

const payload = await getPayload({ config })
try {
  const questions = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, pagination: false, depth: 2 })
  const result = exportPacks({ questions: questions.docs as unknown as CmsQuestion[], log: (line) => console.log(line) })
  if (result.changes.length) {
    console.log(`\nWrote ${result.written.join(', ')}; removed ${result.removed.join(', ')}.`)
    console.log('Next: review the diff, run `bun run packs:check`, `bun run typecheck` and the tests, commit, and redeploy the app Worker (apps/worker: ./scripts/provision.sh dev).')
  }
} catch (error) {
  console.error(error instanceof ExportError ? error.message : error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  // Wrangler's platform proxy (the D1 binding) keeps the process alive otherwise.
  process.exit()
}
