/**
 * Writes the published questions as new versions of the source packs in content/packs (with the
 * answer key), updates the catalog, then runs `bun run packs` so apps/app/public/packs is rebuilt
 * from them without answers. See ADMIN.md, "Publish to the app".
 *
 * `--preview` writes nothing: it checks that the published questions rebuild every catalog pack in
 * content/packs byte for byte, that apps/app/public/packs holds no answer field, and that the public
 * packs match content/packs (`bun run packs --check`). It exits 1 when any of that fails.
 *
 *   bun run export:packs [--preview]       local D1
 *   bun run export:packs:preview:dev       the remote beeready-admin-dev D1, through `payload run` like
 *                                          migrate:dev (needs the Access service token env)
 */
import { getPayload } from 'payload'

import { buildPublicPacks, exportPacks, previewPacks, publicAnswerFields, readCatalog } from '../src/lib/pack-files'
import { type CmsQuestion, ExportError } from '../src/lib/packs'
import config from '../src/payload.config'

// `payload run` (used for the deployed D1) passes positional arguments only.
const preview = process.argv.slice(2).some((arg) => arg === '--preview' || arg === 'preview')
const payload = await getPayload({ config })
try {
  const catalogExamIds = readCatalog().exams.map((exam) => exam.id)
  const found = await payload.find({
    collection: 'questions',
    where: { status: { equals: 'published' }, 'exam.examId': { in: catalogExamIds } },
    pagination: false,
    depth: 1,
    sort: 'id',
    select: {
      questionId: true,
      stem: true,
      passage: true,
      table: true,
      choices: true,
      explanation: true,
      hint: true,
      exam: true,
      subject: true,
      topic: true,
      mock: true,
    },
  })
  const questions = found.docs as unknown as CmsQuestion[]
  if (preview) {
    console.log(`${questions.length} published questions`)
    const packs = previewPacks({ questions })
    for (const p of packs) console.log(`${p.identical ? 'identical' : 'DIFFERS  '} ${p.file} (${p.questions} questions)${p.reason ? `: ${p.reason}` : ''}`)
    const answers = publicAnswerFields()
    console.log(answers.length ? `answer fields in apps/app/public/packs: ${answers.join(', ')}` : 'apps/app/public/packs: no answer fields')
    console.log(buildPublicPacks(undefined, ['--check']).trim())
    if (packs.some((p) => !p.identical) || answers.length) process.exitCode = 1
    else console.log('Round trip: the CMS reproduces content/packs exactly.')
  } else {
    const result = exportPacks({ questions, log: (line) => console.log(line) })
    if (result.changes.length) {
      console.log(`\nWrote ${result.written.join(', ')}; removed ${result.removed.join(', ')}.`)
      console.log('Next: review the diff, run `bun run packs:check`, `bun run typecheck` and the tests, commit, and redeploy the app Worker (apps/worker: ./scripts/provision.sh dev).')
    }
  }
} catch (error) {
  console.error(error instanceof ExportError ? error.message : error)
  process.exitCode = 1
} finally {
  await payload.destroy()
  // Wrangler's platform proxy (the D1 binding) keeps the process alive otherwise.
  process.exit()
}
