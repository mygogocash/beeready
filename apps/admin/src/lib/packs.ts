/**
 * Conversion between the CMS questions and BeeReady's source question packs.
 *
 * The source packs are KeyedPack JSON in content/packs/<exam>/<name>.v<N>.json: they carry the
 * answer key (answerIndex, explanation) and are bundled into the app Worker only. The browser gets
 * the public copies in apps/app/public/packs, which `bun run packs` (scripts/build-packs.ts) writes
 * from content/packs through toPublicPack(), without answers. The admin never writes public packs.
 *
 * This module is pure (no file system), so GET /api/export and the export:packs script share it.
 */
import type { Catalog, ExamInfo, KeyedPack, KeyedQuestion, MockInfo, QuestionTable, SubjectInfo } from '@beeready/shared'

type Ref<K extends string> = { [P in K]: string } | string | number | null | undefined

/** A Questions document as Payload returns it with depth >= 1 (relationships populated). */
export type CmsQuestion = {
  questionId: string
  stem: unknown
  passage?: string | null
  table?: unknown
  choices?: { text: string; correct?: boolean | null }[] | null
  explanation?: string | null
  hint?: string | null
  exam?: Ref<'examId'>
  subject: Ref<'subjectId'>
  topic: Ref<'topicId'>
  /** The catalog id of the mock exam this question belongs to (e.g. mock-1); empty for the subject's practice pack. */
  mock?: string | null
}

/** A problem with the CMS content that stops an export; nothing is written when it is thrown. */
export class ExportError extends Error {}

export function lexicalText(node: any): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(lexicalText).join('')
  if (node.type === 'linebreak') return '\n'
  const own = typeof node.text === 'string' ? ((node.format ?? 0) & 1 ? `**${node.text}**` : node.text) : ''
  const children = lexicalText(node.children ?? node.root?.children)
  return own + children + (node.type === 'paragraph' ? '\n' : '')
}

/** A prompt with **key term** markup as a Lexical stem (bold text nodes), as the import stores it. */
export function promptToStem(prompt: string) {
  const children = prompt
    .split(/(\*\*.+?\*\*)/g)
    .filter(Boolean)
    .map((part) => ({
      type: 'text',
      version: 1,
      text: part.replaceAll('**', ''),
      format: part.startsWith('**') ? 1 : 0,
      detail: 0,
      mode: 'normal',
      style: '',
    }))
  return {
    root: {
      type: 'root',
      version: 1,
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      children: [{ type: 'paragraph', version: 1, direction: 'ltr', format: '', indent: 0, textFormat: 0, textStyle: '', children }],
    },
  }
}

/** The CMS fields of a source question (relationships and workflow fields are left to the caller). */
export function toCmsFields(q: KeyedQuestion) {
  return {
    questionId: q.id,
    stem: promptToStem(q.prompt),
    passage: q.passage,
    table: q.table,
    choices: q.choices.map((text, i) => ({ text, correct: i === q.answerIndex })),
    explanation: q.explanation,
    hint: q.hint,
  }
}

const stemKey = (stem: unknown) => lexicalText(stem).trim().replace(/\s+/g, ' ').toLocaleLowerCase('th')

export function findDuplicateStems(questions: CmsQuestion[]) {
  const seen = new Set<string>()
  const duplicateIds = new Set<string>()
  for (const q of questions) {
    const key = stemKey(q.stem)
    if (seen.has(key)) duplicateIds.add(q.questionId)
    seen.add(key)
  }
  return [...duplicateIds]
}

export function questionTableProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'table must be an object with header and rows'
  const t = value as { caption?: unknown; header?: unknown; rows?: unknown }
  if (t.caption !== undefined && typeof t.caption !== 'string') return 'table caption must be text'
  if (!Array.isArray(t.header) || t.header.length === 0 || !t.header.every((h) => typeof h === 'string')) {
    return 'table header must be a non-empty array of text'
  }
  const headerLen = t.header.length
  if (!Array.isArray(t.rows) || !t.rows.every((r) => Array.isArray(r) && r.length === headerLen && r.every((c) => typeof c === 'string'))) {
    return 'table rows must be arrays of text matching header length'
  }
  return null
}

export function validateQuestions(questions: CmsQuestion[]) {
  const errors: string[] = []
  for (const q of questions) {
    if (!lexicalText(q.stem).trim()) errors.push(`${q.questionId}: stem is required`)
    if (!q.choices || q.choices.length < 2) errors.push(`${q.questionId}: at least two choices are required`)
    if (q.choices?.filter((c) => c.correct).length !== 1) errors.push(`${q.questionId}: exactly one choice must be correct`)
    if (!q.explanation?.trim()) errors.push(`${q.questionId}: explanation is required`)
    const tableProblem = questionTableProblem(q.table)
    if (tableProblem) errors.push(`${q.questionId}: ${tableProblem}`)
  }
  return errors
}

function refId<K extends string>(ref: Ref<K>, key: K, what: string, questionId: string): string | undefined {
  if (ref === null || ref === undefined) return undefined
  if (typeof ref === 'string') return ref
  if (typeof ref === 'object' && typeof ref[key] === 'string') return ref[key]
  throw new ExportError(`${questionId}: ${what} is not populated (query with depth >= 1)`)
}

/** One CMS question as a source-pack question, with the same field order as content/packs. */
export function toKeyedQuestion(q: CmsQuestion): KeyedQuestion {
  const subjectId = refId(q.subject, 'subjectId', 'subject', q.questionId)
  const topicId = refId(q.topic, 'topicId', 'topic', q.questionId)
  if (!subjectId || !topicId) throw new ExportError(`${q.questionId}: subject and topic are required`)
  const choices = q.choices ?? []
  return {
    id: q.questionId,
    subjectId,
    topicId,
    ...(q.passage ? { passage: q.passage } : {}),
    ...(q.table ? { table: q.table as QuestionTable } : {}),
    prompt: lexicalText(q.stem).trim(),
    choices: choices.map((c) => c.text),
    answerIndex: choices.findIndex((c) => c.correct),
    explanation: q.explanation ?? '',
    ...(q.hint ? { hint: q.hint } : {}),
    sample: true,
  }
}

export type PackHeader = Pick<KeyedPack, 'id' | 'version' | 'examId' | 'title' | 'kind'> &
  Partial<Pick<KeyedPack, 'subjectId' | 'timeLimitSec'>>

/** A source pack (KeyedPack) from CMS questions, with the same field order as content/packs. */
export function toKeyedPack(header: PackHeader, questions: CmsQuestion[]): KeyedPack {
  const errors = validateQuestions(questions)
  if (errors.length) throw new ExportError(errors.join('\n'))
  return {
    id: header.id,
    version: header.version,
    examId: header.examId,
    title: header.title,
    kind: header.kind,
    ...(header.subjectId === undefined ? {} : { subjectId: header.subjectId }),
    ...(header.timeLimitSec === undefined ? {} : { timeLimitSec: header.timeLimitSec }),
    sample: true,
    questions: questions.map(toKeyedQuestion),
  }
}

const VERSIONED = /\.v(\d+)\.json$/

/** The catalog path of the next version of a pack, e.g. /packs/ocsc-a/analytic.v2.json → .v3.json. */
export function nextPackPath(path: string, version: number): string {
  if (!VERSIONED.test(path)) throw new ExportError(`${path}: pack paths must end in .v<N>.json`)
  return path.replace(VERSIONED, `.v${version}.json`)
}

export interface PackChange {
  examId: string
  /** The subject of a subject pack. */
  subjectId?: string
  /** The mock exam of a mock pack. */
  mockId?: string
  /** Catalog path of the pack this export replaces, e.g. /packs/ocsc-a/analytic.v2.json. */
  from: string
  /** Catalog path of the new version; the source file is content + this path. */
  to: string
  pack: KeyedPack
}

export interface ExportPlan {
  /** Subject packs whose questions changed: each gets a new version. */
  changes: PackChange[]
  /** Catalog paths of packs whose published questions equal the current source. */
  unchanged: string[]
  /** The unchanged packs as rebuilt from the CMS at their current version: each should equal its content/packs file. */
  reproduced: { path: string; pack: KeyedPack }[]
  /** The catalog with the new pack paths, and its version bumped when any pack changed. */
  catalog: Catalog
}

/** The pack a question is exported to: its mock exam's pack when it has one, otherwise its subject's pack. */
type Target = { exam: ExamInfo; path: string; subject?: SubjectInfo; mock?: MockInfo }

function locate(catalog: Catalog, examId: string | undefined, subjectId: string, mockId: string | null | undefined, questionId: string): Target {
  const matches: Target[] = []
  for (const exam of catalog.exams) {
    if (examId && exam.id !== examId) continue
    if (mockId) {
      for (const mock of exam.mocks ?? []) if (mock.id === mockId) matches.push({ exam, path: mock.pack, mock })
    } else {
      for (const subject of exam.subjects ?? []) if (subject.id === subjectId) matches.push({ exam, path: subject.pack, subject })
    }
  }
  if (matches.length !== 1) {
    const what = mockId ? `mock exam ${examId ?? '?'}/${mockId}` : `subject ${examId ?? '?'}/${subjectId}`
    throw new ExportError(`${questionId}: ${matches.length ? 'ambiguous' : 'unknown'} ${what} in the catalog`)
  }
  return matches[0]!
}

/**
 * Plans the export of published CMS questions into new versions of the source packs: each subject's
 * practice pack, and each mock exam's pack for questions that name a mock. `current(path)` returns
 * the source pack (content/packs) at a catalog path. Each pack with published questions becomes a
 * new version that keeps the current pack's id, exam, title and time limit, and keeps the current
 * question order (new questions go last, by ID). A pack whose questions did not change keeps its
 * version. Throws ExportError instead of dropping a question that the catalog's units or placement
 * quiz still use, or changing the number of questions a mock exam has in the catalog.
 */
export function planExport(catalog: Catalog, current: (path: string) => KeyedPack | undefined, questions: CmsQuestion[]): ExportPlan {
  const errors = validateQuestions(questions)
  const ids = questions.map((q) => q.questionId)
  const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]
  if (repeated.length) errors.push(`question IDs used more than once: ${repeated.join(', ')}`)
  if (errors.length) throw new ExportError(errors.join('\n'))

  const groups = new Map<string, Target & { docs: CmsQuestion[] }>()
  for (const q of questions) {
    const subjectId = refId(q.subject, 'subjectId', 'subject', q.questionId)
    if (!subjectId) throw new ExportError(`${q.questionId}: subject is required`)
    const target = locate(catalog, refId(q.exam, 'examId', 'exam', q.questionId), subjectId, q.mock, q.questionId)
    const group = groups.get(target.path) ?? { ...target, docs: [] }
    group.docs.push(q)
    groups.set(target.path, group)
  }

  const next: Catalog = structuredClone(catalog)
  const changes: PackChange[] = []
  const unchanged: string[] = []
  const reproduced: ExportPlan['reproduced'] = []
  for (const { exam, path, subject, mock, docs } of groups.values()) {
    const name = subject ? `${exam.id}/${subject.id}` : `${exam.id}/${mock!.id}`
    const source = current(path)
    if (!source) throw new ExportError(`no source pack content${path} for ${name}`)
    if (!path.endsWith(`.v${source.version}.json`)) {
      throw new ExportError(`content${path} has version ${source.version}, which does not match its file name`)
    }
    const order = new Map(source.questions.map((q, i) => [q.id, i]))
    const rank = (q: CmsQuestion) => order.get(q.questionId) ?? Number.MAX_SAFE_INTEGER
    const sorted = [...docs].sort((a, b) => rank(a) - rank(b) || a.questionId.localeCompare(b.questionId))
    const header: PackHeader = { id: source.id, version: source.version + 1, examId: source.examId, title: source.title, kind: source.kind, subjectId: source.subjectId, timeLimitSec: source.timeLimitSec }
    const pack = toKeyedPack(header, sorted)

    const subjects = new Map((exam.subjects ?? []).map((s) => [s.id, s]))
    const problems = pack.questions.flatMap((q) => {
      const own = subject ?? subjects.get(q.subjectId)
      if (!own || own.id !== q.subjectId) return [`${q.id}: subject ${q.subjectId} is not ${subject ? subject.id : `a subject of ${exam.id}`}`]
      return own.topics.some((t) => t.id === q.topicId) ? [] : [`${q.id}: topic ${q.topicId} is not a topic of ${own.id}`]
    })
    const exported = new Set(pack.questions.map((q) => q.id))
    const used = [...(subject?.units.flatMap((u) => u.questionIds) ?? []), ...(exam.placement ?? []).filter((id) => order.has(id))]
    const dropped = [...new Set(used.filter((id) => !exported.has(id)))]
    if (dropped.length) {
      problems.push(`${subject?.id ?? mock!.id}: the catalog still uses ${dropped.join(', ')}; publish them, or remove them from the catalog's units and placement first`)
    }
    if (mock && pack.questions.length !== mock.questionCount) {
      problems.push(`${mock.id}: ${pack.questions.length} published questions, but the catalog gives this mock exam ${mock.questionCount}`)
    }
    if (problems.length) throw new ExportError(problems.join('\n'))

    if (JSON.stringify(pack.questions) === JSON.stringify(source.questions)) {
      unchanged.push(path)
      reproduced.push({ path, pack: { ...pack, version: source.version } })
      continue
    }
    const to = nextPackPath(path, pack.version)
    const nextExam = next.exams.find((e) => e.id === exam.id)!
    if (subject) nextExam.subjects!.find((s) => s.id === subject.id)!.pack = to
    else nextExam.mocks!.find((m) => m.id === mock!.id)!.pack = to
    changes.push({ examId: exam.id, ...(subject ? { subjectId: subject.id } : { mockId: mock!.id }), from: path, to, pack })
  }
  if (changes.length) next.version = catalog.version + 1
  return { changes, unchanged, reproduced, catalog: next }
}

/** JSON like content/packs: two-space indent, arrays of plain values on one line when they fit. */
export function formatPackJson(value: unknown, indent = ''): string {
  if (Array.isArray(value)) {
    const inline = `[${value.map((v) => JSON.stringify(v)).join(', ')}]`
    if (value.every((v) => v === null || typeof v !== 'object') && indent.length + inline.length <= 100) return inline
    if (!value.length) return '[]'
    const inner = `${indent}  `
    return `[\n${value.map((v) => inner + formatPackJson(v, inner)).join(',\n')}\n${indent}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined)
    if (!entries.length) return '{}'
    const inner = `${indent}  `
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${formatPackJson(v, inner)}`).join(',\n')}\n${indent}}`
  }
  return JSON.stringify(value)
}
