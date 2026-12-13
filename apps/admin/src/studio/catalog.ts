import { MOCK_OPTIONS } from '@/collections/Questions'
import { as, type Staff } from '@/studio/server'
import type { Catalog } from '@/studio/components/question-form'

const relId = (v: unknown) => (v && typeof v === 'object' ? ((v as { id: number }).id ?? null) : ((v as number | null) ?? null))

/** Exams, subjects and topics for the placement pickers (every role reads the catalog). */
export async function loadCatalog(staff: Staff): Promise<Catalog> {
  const [exams, subjects, topics] = await Promise.all([
    staff.payload.find({ collection: 'exams', pagination: false, depth: 0, sort: 'examId', ...as(staff) }),
    staff.payload.find({ collection: 'subjects', pagination: false, depth: 0, sort: 'subjectId', ...as(staff) }),
    staff.payload.find({ collection: 'topics', pagination: false, depth: 0, sort: 'topicId', ...as(staff) }),
  ])
  const subjectRows = subjects.docs.map((s) => ({ id: s.id, label: s.shortTitle || s.title, exam: relId(s.exam) }))
  const used = new Set(subjectRows.map((s) => s.exam))
  return {
    // Exams with subjects first: a question can only be placed in one of those.
    exams: exams.docs
      .map((e) => ({ id: e.id, label: used.has(e.id) ? e.title : `${e.title} (no subjects yet)` }))
      .sort((a, b) => Number(!used.has(a.id)) - Number(!used.has(b.id))),
    subjects: subjectRows,
    topics: topics.docs.map((t) => ({ id: t.id, label: t.title, subject: relId(t.subject) })),
    mocks: MOCK_OPTIONS.map((m) => ({ value: m.value, label: m.label })),
  }
}
