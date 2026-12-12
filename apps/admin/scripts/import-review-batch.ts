import { readFile } from 'node:fs/promises'

import { getPayload } from 'payload'

import { importReviewBatch, ReviewBatchError } from '../src/lib/review-batch'

// Run from apps/admin with a private JSON file of questions and an initialized CMS.
// Local: PAYLOAD_SECRET=<local-secret> bun scripts/import-review-batch.ts <file>
// Dev: NODE_ENV=production PAYLOAD_SECRET=ignore bunx payload run scripts/import-review-batch.ts <file>
// The dev command needs the same Access environment as import:packs:dev.
const [file, ...extra] = process.argv.slice(2)
if (!file || extra.length) {
  console.error('Usage: import-review-batch.ts <private-questions.json>')
  process.exit(1)
}

try {
  let input: unknown
  try {
    input = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    throw new ReviewBatchError('Could not read the batch file as JSON.')
  }
  const { default: config } = await import('../src/payload.config')
  const payload = await getPayload({ config })
  try {
    console.log(JSON.stringify(await importReviewBatch(payload, input)))
  } finally {
    await payload.destroy()
  }
} catch (error) {
  console.error(error instanceof ReviewBatchError ? error.message : 'Unable to initialize or read the Payload database.')
  process.exitCode = 1
}

// Wrangler's platform proxy keeps the process alive otherwise.
process.exit()
