import configPromise from '@payload-config'
import { getPayload } from 'payload'
import { toPack } from '@/lib/packs'
import catalogJson from '../../../../../app/public/packs/catalog.v1.json'
import analyticJson from '../../../../../app/public/packs/ocsc-a/analytic.v1.json'
import civilJson from '../../../../../app/public/packs/ocsc-a/civil.v1.json'
import englishJson from '../../../../../app/public/packs/ocsc-a/english.v1.json'
const CURRENT: Record<string, any> = { analytic: analyticJson, civil: civilJson, english: englishJson }
export const GET = async (request: Request) => {
 const payload = await getPayload({ config: configPromise })
 try {
  const { user } = await payload.auth({ headers: request.headers })
  if (!user) return Response.json({ error: 'Authentication required' }, { status: 401 })
  if (user.role !== 'admin' && user.role !== 'reviewer') return Response.json({ error: 'Reviewer access required' }, { status: 403 })
  const url = new URL(request.url)
  const subjectId = url.searchParams.get('subject')
  const rows = await payload.find({ collection: 'questions', where: { status: { equals: 'published' }, ...(subjectId ? { 'subject.subjectId': { equals: subjectId } } : {}) }, limit: 1000, depth: 2 })
  const groups = new Map<string, any[]>()
  for (const row of rows.docs as any[]) { const id = row.subject.subjectId; groups.set(id, [...(groups.get(id) ?? []), row]) }
  const catalog: any = catalogJson
  const exam = catalog.exams.find((e: any) => e.available)
  const packs = [...groups].map(([id, docs]) => {
   const subject = exam.subjects.find((s: any) => s.id === id)
   const current = CURRENT[id]
   if (!subject || !current) throw new Error(`Unknown subject pack ${id}`)
   return toPack({ id: current.id, version: current.version + 1, examId: current.examId, title: current.title, kind: 'subject', subjectId: subject.id }, docs)
  })
  return Response.json({ catalogVersion: catalog.version, packs })
 } finally { await payload.destroy() }
}
