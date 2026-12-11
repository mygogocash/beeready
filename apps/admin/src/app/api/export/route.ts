import configPromise from '@payload-config'
import { getPayload } from 'payload'
import { readFile } from 'node:fs/promises'
import { toPack } from '@/lib/packs'

export const GET = async (request: Request) => {
 const payload = await getPayload({ config: configPromise })
 const url = new URL(request.url)
 const subjectId = url.searchParams.get('subject')
 const rows = await payload.find({ collection: 'questions', where: { status: { equals: 'published' }, ...(subjectId ? { 'subject.subjectId': { equals: subjectId } } : {}) }, limit: 1000, depth: 2 })
 const groups = new Map<string, any[]>()
 for (const row of rows.docs as any[]) { const id = row.subject.subjectId; groups.set(id, [...(groups.get(id) ?? []), row]) }
 const catalog = JSON.parse(await readFile(new URL('../../../../../app/public/packs/catalog.v1.json', import.meta.url), 'utf8'))
 const exam = catalog.exams.find((e: any) => e.available)
 const packs = [...groups].map(([id, docs]) => {
  const subject = exam.subjects.find((s: any) => s.id === id)
  const pack = undefined
  return { subject, docs }
 })
 // Existing pack metadata is the source of truth for title, ID, and next version.
 const output = await Promise.all(packs.map(async ({ subject, docs }) => {
  const current = JSON.parse(await readFile(new URL(`../../../../../app/public${subject.pack}`, import.meta.url), 'utf8'))
  return toPack({ id: current.id, version: current.version + 1, examId: current.examId, title: current.title, kind: 'subject', subjectId: subject.id }, docs)
 }))
 await payload.destroy()
 return Response.json({ catalogVersion: catalog.version, packs: output })
}
