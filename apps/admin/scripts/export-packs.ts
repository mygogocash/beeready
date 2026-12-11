import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { getPayload } from 'payload'
import config from '../src/payload.config'
import { toPack } from '../src/lib/packs'
const payload = await getPayload({ config })
try {
 const questions = await payload.find({ collection: 'questions', where: { status: { equals: 'published' } }, limit: 1000, depth: 2 })
 const bySubject = new Map<string, any[]>()
 for (const q of questions.docs as any[]) { const key = q.subject.subjectId; bySubject.set(key, [...(bySubject.get(key) ?? []), q]) }
 const catalogPath = new URL('../../app/public/packs/catalog.v1.json', import.meta.url)
 const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
 const exam = catalog.exams.find((e: any) => e.available)
 for (const [subjectId, docs] of bySubject) {
  const subject = exam.subjects.find((s: any) => s.id === subjectId)
  if (!subject) throw new Error(`Unknown subject ${subjectId}`)
  const current = JSON.parse(await readFile(new URL(`../../app/public${subject.pack}`, import.meta.url), 'utf8'))
  const pack = toPack({ id: current.id, version: current.version + 1, examId: current.examId, title: current.title, kind: 'subject', subjectId }, docs)
  const folder = subject.pack.slice(0, subject.pack.lastIndexOf('/') + 1)
  const filename = `${subjectId}.v${pack.version}.json`
  await mkdir(new URL(`../../app/public${folder}`, import.meta.url), { recursive: true })
  await writeFile(new URL(`../../app/public${folder}${filename}`, import.meta.url), JSON.stringify(pack, null, 2) + '\n')
  subject.pack = `${folder}${filename}`
 }
 await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n')
} finally { await payload.destroy() }
