/**
 * The export never puts answers into the browser's packs. It runs against a copy of the repository's
 * pack layout (content/packs, apps/app/public/packs, scripts/build-packs.ts and the files that
 * import packs by name) in a temporary directory, including the real `bun run packs` step.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ANSWER_FIELDS, type Catalog, type KeyedPack, PUBLIC_PACK_FIELDS, PUBLIC_QUESTION_FIELDS, toPublicPack } from '@beeready/shared'

import { CATALOG_FILE, PACK_IMPORTERS, PUBLIC_PACKS_DIR, REPO_ROOT, buildPublicPacks, catalogPackPaths, exportPacks, previewPacks, publicAnswerFields, readSourcePack } from '../src/lib/pack-files'
import { type CmsQuestion, ExportError, toCmsFields } from '../src/lib/packs'

const COPY = ['content/packs', PUBLIC_PACKS_DIR, 'scripts/build-packs.ts', 'packages/shared/src/content.ts', ...PACK_IMPORTERS]
const MARKER = 'คำอธิบายใหม่ที่ต้องไม่ถึงเบราว์เซอร์ EXPORT-TEST-MARKER'

let root: string

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? files(full) : [full]
  })
}

/** Every file under a directory with its content, keyed by path relative to the copy's root. */
function snapshot(dir: string): Record<string, string> {
  return Object.fromEntries(files(dir).map((f) => [relative(root, f), readFileSync(f, 'utf8')]))
}

/** Answer fields, and fields outside the public allow-lists, in one JSON file of the public packs. */
function publicProblems(file: string): string[] {
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  const where = relative(root, file)
  const problems: string[] = []
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, `${path}[${i}]`))
    if (!value || typeof value !== 'object') return
    for (const [k, v] of Object.entries(value)) {
      if ((ANSWER_FIELDS as readonly string[]).includes(k)) problems.push(`${where}: answer field ${path}.${k}`)
      walk(v, `${path}.${k}`)
    }
  }
  walk(json, '')
  if (Array.isArray(json.questions)) {
    for (const k of Object.keys(json)) if (!(PUBLIC_PACK_FIELDS as readonly string[]).includes(k)) problems.push(`${where}: pack field ${k}`)
    for (const q of json.questions as Record<string, unknown>[]) {
      for (const k of Object.keys(q)) if (!(PUBLIC_QUESTION_FIELDS as readonly string[]).includes(k)) problems.push(`${where}: question field ${k}`)
    }
  }
  return problems
}

const readCatalog = () => JSON.parse(readFileSync(join(root, CATALOG_FILE), 'utf8')) as Catalog

/** The published CMS questions as they are after `import:packs`: every subject pack's questions, and each mock pack's with its mock. */
function publishedQuestions(): CmsQuestion[] {
  const cms = (examId: string, mock: string | null) => (q: KeyedPack['questions'][number]): CmsQuestion => ({
    ...toCmsFields(q), exam: { examId }, subject: { subjectId: q.subjectId }, topic: { topicId: q.topicId }, mock,
  })
  return readCatalog().exams.flatMap((exam) => [
    ...(exam.subjects ?? []).flatMap((s) => readSourcePack(root, s.pack)!.questions.map(cms(exam.id, null))),
    ...(exam.mocks ?? []).flatMap((m) => readSourcePack(root, m.pack)!.questions.map(cms(exam.id, m.id))),
  ])
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'beeready-admin-export-'))
  for (const rel of COPY) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    cpSync(join(REPO_ROOT, rel), join(root, rel), { recursive: true })
  }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('export:packs', () => {
  it('writes nothing when the published questions equal content/packs', () => {
    const before = snapshot(root)
    const result = exportPacks({ root, questions: publishedQuestions() })
    expect(result.changes).toEqual([])
    expect(snapshot(root)).toEqual(before)
  })

  it('writes answers only to content/packs, and `bun run packs` rebuilds the public packs without them', { timeout: 30_000 }, () => {
    const catalog = readCatalog()
    const subject = catalog.exams.find((e) => e.available)!.subjects![0]!
    const current = readSourcePack(root, subject.pack)!
    const questions = publishedQuestions()
    const edited = questions.findIndex((q) => q.questionId === current.questions[0]!.id)
    questions[edited] = { ...questions[edited]!, explanation: MARKER, choices: questions[edited]!.choices!.map((c, i) => ({ ...c, correct: i === 3 })) }
    const publicBefore = snapshot(join(root, PUBLIC_PACKS_DIR))

    // 1. The export itself: new source version with the answer key; in the public folder only the catalog changes.
    const result = exportPacks({ root, questions, buildPublic: false })
    const to = subject.pack.replace(/\.v\d+\.json$/, `.v${current.version + 1}.json`)
    expect(result.changes).toEqual([{ examId: catalog.exams.find((e) => e.available)!.id, subjectId: subject.id, from: subject.pack, to }])
    expect(result.written.filter((f) => f.startsWith(PUBLIC_PACKS_DIR))).toEqual([CATALOG_FILE])
    const publicAfterExport = snapshot(join(root, PUBLIC_PACKS_DIR))
    expect(Object.keys(publicAfterExport).sort()).toEqual(Object.keys(publicBefore).sort())
    for (const [file, text] of Object.entries(publicAfterExport)) if (file !== CATALOG_FILE) expect(text, file).toBe(publicBefore[file])
    expect(publicProblems(join(root, CATALOG_FILE))).toEqual([])

    const keyed = JSON.parse(readFileSync(join(root, 'content', to), 'utf8')) as KeyedPack
    expect(keyed).toMatchObject({ id: current.id, version: current.version + 1, examId: current.examId, title: current.title })
    expect(keyed.questions[0]).toMatchObject({ id: current.questions[0]!.id, answerIndex: 3, explanation: MARKER })
    expect(existsSync(join(root, 'content', subject.pack))).toBe(false)
    const nextCatalog = readCatalog()
    expect(nextCatalog.version).toBe(catalog.version + 1)
    expect(nextCatalog.exams.flatMap((e) => (e.subjects ?? []).map((s) => s.pack))).toContain(to)
    for (const rel of PACK_IMPORTERS) {
      const text = readFileSync(join(root, rel), 'utf8')
      expect(text, rel).not.toContain(subject.pack)
      expect(text, rel).toContain(to)
    }

    // 2. `bun run packs`: the public packs match content/packs through toPublicPack, with no answer anywhere.
    buildPublicPacks(root)
    const publicFiles = files(join(root, PUBLIC_PACKS_DIR))
    expect(publicFiles.map((f) => relative(root, f))).toContain(`apps/app/public${to}`)
    expect(existsSync(join(root, 'apps/app/public', subject.pack))).toBe(false)
    expect(publicFiles.flatMap(publicProblems)).toEqual([])
    expect(JSON.parse(readFileSync(join(root, 'apps/app/public', to), 'utf8'))).toEqual(toPublicPack(keyed))
    for (const f of publicFiles) expect(readFileSync(f, 'utf8'), relative(root, f)).not.toContain('EXPORT-TEST-MARKER')
    expect(buildPublicPacks(root, ['--check'])).toContain('public packs match content/packs')
  })

  it('runs `bun run packs` itself by default', { timeout: 30_000 }, () => {
    const questions = publishedQuestions()
    questions[0] = { ...questions[0]!, explanation: MARKER }
    const result = exportPacks({ root, questions })
    expect(result.changes).toHaveLength(1)
    expect(buildPublicPacks(root, ['--check'])).toContain('public packs match content/packs')
    const publicFiles = files(join(root, PUBLIC_PACKS_DIR))
    expect(publicFiles.flatMap(publicProblems)).toEqual([])
    for (const f of publicFiles) expect(readFileSync(f, 'utf8'), relative(root, f)).not.toContain('EXPORT-TEST-MARKER')
  })

  it('previews the round trip: the published questions rebuild every content/packs file byte for byte', () => {
    const before = snapshot(root)
    const preview = previewPacks({ root, questions: publishedQuestions() })
    expect(preview.map((p) => p.file).sort()).toEqual(catalogPackPaths(readCatalog()).map((p) => `content${p}`).sort())
    expect(preview.filter((p) => !p.identical)).toEqual([])
    expect(preview.reduce((n, p) => n + p.questions, 0)).toBe(100)
    expect(publicAnswerFields(root)).toEqual([])
    expect(snapshot(root)).toEqual(before)
  })

  it('reports a pack whose published questions differ, or that has none, without writing anything', () => {
    const before = snapshot(root)
    const questions = publishedQuestions()
    questions[0] = { ...questions[0]!, hint: 'คำใบ้ใหม่' }
    const withoutCivil = questions.filter((q) => (q.subject as { subjectId: string }).subjectId !== 'civil' || q.mock)
    const preview = previewPacks({ root, questions: withoutCivil })
    expect(preview.filter((p) => !p.identical).map((p) => [p.file, p.reason?.split(':')[0]])).toEqual([
      ['content/packs/ocsc-a/analytic.v2.json', 'the published questions differ'],
      ['content/packs/ocsc-a/civil.v2.json', 'no published question belongs to this pack'],
    ])
    expect(snapshot(root)).toEqual(before)
  })

  it('finds answer fields in the public packs', () => {
    const file = join(root, PUBLIC_PACKS_DIR, 'ocsc-a/analytic.v2.json')
    const pack = JSON.parse(readFileSync(file, 'utf8')) as { questions: Record<string, unknown>[] }
    pack.questions[0]!.answerIndex = 1
    writeFileSync(file, JSON.stringify(pack))
    expect(publicAnswerFields(root)).toEqual(['apps/app/public/packs/ocsc-a/analytic.v2.json.questions[0].answerIndex'])
  })

  it('writes nothing when a published question fails validation or a used question is missing', () => {
    const before = snapshot(root)
    const questions = publishedQuestions()
    expect(() => exportPacks({ root, questions: questions.slice(1) })).toThrow(ExportError)
    expect(() => exportPacks({ root, questions: [{ ...questions[0]!, explanation: '' }, ...questions.slice(1)] })).toThrow(/explanation is required/)
    expect(snapshot(root)).toEqual(before)
  })
})
