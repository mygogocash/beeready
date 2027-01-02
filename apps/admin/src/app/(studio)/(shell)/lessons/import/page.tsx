import { sql } from '@payloadcms/db-d1-sqlite/drizzle'

import { KRU_CATALOG } from '@beeready/shared'

import { requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { LessonImport, type StoredLesson } from '@/studio/components/lesson-import'

export const metadata = { title: 'นำเข้าบทเรียน' }

type Drizzle = { all: (query: unknown) => Promise<Record<string, unknown>[]> }

/** Imports a whole lesson written elsewhere as one JSON file (the lesson guide's format). */
export default async function ImportLessonPage() {
  const staff = await requireStaff('admin', 'editor')
  const drizzle = (staff.payload.db as unknown as { drizzle: Drizzle }).drizzle
  const rows = await drizzle.all(
    sql`SELECT \`id\`, \`lesson_id\` AS \`lessonId\`, \`status\`, \`updated_at\` AS \`updatedAt\`,
               CASE WHEN json_valid(\`doc\`) THEN json_extract(\`doc\`, '$.version') ELSE NULL END AS \`docVersion\`
        FROM \`lessons\``,
  )
  const stored: StoredLesson[] = rows.map((l) => ({
    id: Number(l.id),
    version: String(l.updatedAt ?? ''),
    lessonId: String(l.lessonId ?? ''),
    status: l.status === 'published' ? 'published' : 'draft',
    docVersion: Number(l.docVersion) || 0,
  }))
  const catalog = KRU_CATALOG.lessons.map((l) => ({ id: l.id, title: l.title }))
  return (
    <>
      <PageHeader icon="book" title="นำเข้าบทเรียน" description="เขียนบทเต็มเป็นไฟล์เดียวตามคู่มือ แล้วนำเข้าที่นี่ ระบบตรวจไฟล์ก่อนบันทึก" />
      <LessonImport role={staff.role} stored={stored} catalog={catalog} />
    </>
  )
}
