import type { Catalog } from '@beeready/shared'
import type { Payload, PayloadRequest } from 'payload'

import { type CmsQuestion, planExport } from '@/lib/packs'
import { loadSourcePacks } from '@/lib/source-packs'
import catalogJson from '../../../app/public/packs/catalog.v1.json'

/**
 * The published questions as the next versions of the source packs (KeyedPack, with the answer
 * key). Writes nothing. Callers check that the user is an admin first (GET /api/export, the
 * studio's Export page), and pass that user so the read runs under their access rules. Throws
 * ExportError when the CMS content cannot be exported.
 */
export async function exportPreview(payload: Payload, user: PayloadRequest['user'], subjectId?: string | null) {
  const catalog = catalogJson as unknown as Catalog
  const catalogExamIds = catalog.exams.map((exam) => exam.id)
  const [rows, sourcePacks] = await Promise.all([
    payload.find({
      user,
      overrideAccess: false,
      collection: 'questions',
      where: {
        status: { equals: 'published' },
        'exam.examId': { in: catalogExamIds },
        ...(subjectId ? { 'subject.subjectId': { equals: subjectId }, mock: { exists: false } } : {}),
      },
      pagination: false,
      depth: 1,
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
    }),
    loadSourcePacks(),
  ])
  const plan = planExport(catalog, (path) => sourcePacks[path], rows.docs as unknown as CmsQuestion[])
  return {
    published: rows.docs.length,
    catalogVersion: plan.catalog.version,
    packs: plan.changes.map(({ from, to, pack }) => ({ path: `content${to}`, replaces: `content${from}`, pack })),
    unchanged: plan.unchanged.map((path) => `content${path}`),
  }
}
