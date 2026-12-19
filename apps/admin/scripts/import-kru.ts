/**
 * Copies the lessons and practice sets of content/kru into the CMS as published records. Idempotent:
 * ones already in the CMS are left alone. See src/lib/kru-import.ts.
 *
 *   bun run import:kru       local D1 (wrangler dev state)
 *   bun run import:kru:dev   the remote beeready-admin-dev D1, through `payload run`
 */
import { getPayload } from 'payload'

import { importKruContent } from '../src/lib/kru-import'
import config from '../src/payload.config'

const payload = await getPayload({ config })
try {
  const lessonsDir = process.env.KRU_LESSONS_DIR?.trim() || undefined
  const r = await importKruContent(payload, lessonsDir ? { lessonsDir } : undefined)
  console.log(`questions: ${r.questions} created, lessons: ${r.lessons} created, sets: ${r.sets} created, ${r.existing} already in the CMS`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  process.exit()
}
