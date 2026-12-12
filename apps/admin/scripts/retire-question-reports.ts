/**
 * Removes the question report inbox schema and its two migrations, leaving every other migration in
 * place. Only for retiring report intake, after the steps in ADMIN.md ("Retiring the inbox schema");
 * it stops without changing anything while the inbox holds reports or deletion cutoffs.
 *
 *   bun run retire:reports       local D1 (wrangler dev state)
 *   bun run retire:reports:dev   the remote D1, through `payload run` like migrate:dev
 *                                (needs the Access service token env; CLOUDFLARE_ENV=staging for staging)
 */
import { getPayload } from 'payload'

import { REPORT_MIGRATIONS, retireQuestionReports } from '../src/lib/question-report-retirement'
import config from '../src/payload.config'

const payload = await getPayload({ config })
try {
  await retireQuestionReports(payload)
  console.log(`retired: ${REPORT_MIGRATIONS.join(', ')}`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  // Wrangler's platform proxy (the D1 binding) keeps the process alive otherwise.
  process.exit()
}
