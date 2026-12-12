/**
 * Imports the catalog's exams, subjects and topics, and every question of the catalog's subject and
 * mock packs in content/packs (KeyedPack, with the answer key), as published questions with no
 * author. Idempotent: records already in the CMS are left unchanged. See src/lib/pack-import.ts.
 *
 *   bun run import:packs       local D1 (wrangler dev state)
 *   bun run import:packs:dev   the remote beeready-admin-dev D1, through `payload run` like migrate:dev
 *                              (needs the Access service token env)
 */
import { getPayload } from 'payload'

import { IMPORTED_COLLECTIONS, importPacks } from '../src/lib/pack-import'
import config from '../src/payload.config'

const payload = await getPayload({ config })
try {
  const report = await importPacks(payload, { log: (line) => console.log(line) })
  for (const c of IMPORTED_COLLECTIONS) console.log(`${c}: ${report.created[c]} created, ${report.existing[c]} already in the CMS`)
  for (const line of report.differs) console.warn(`left unchanged: ${line}`)
  for (const c of [...IMPORTED_COLLECTIONS, 'media', 'users'] as const) console.log(`count ${c}: ${(await payload.count({ collection: c })).totalDocs}`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  // Wrangler's platform proxy (the D1 binding) keeps the process alive otherwise.
  process.exit()
}
