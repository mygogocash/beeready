/** Imports only the synthetic fixture into local D1 for development. */
import { getPayload } from 'payload'

import { IMPORTED_COLLECTIONS, importPacks } from '../src/lib/pack-import'
import config from '../src/payload.config'

if (process.env.NODE_ENV === 'production') throw new Error('Fixture import requires local D1')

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
