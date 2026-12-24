import { exportPreview } from '@/lib/export-preview'
import { kruExportPreview } from '@/lib/kru-content'
import { ExportError } from '@/lib/packs'
import { requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'

export const metadata = { title: 'ส่งออก' }

/** Admin-only preview of what an export would change in content/packs. It writes nothing. */
export default async function ExportPage() {
  const staff = await requireStaff('admin')
  const [packResult, kru] = await Promise.all([
    exportPreview(staff.payload, staff.user)
      .then((data) => ({ data, problem: null as string | null }))
      .catch((error) => {
        if (!(error instanceof ExportError)) throw error
        return { data: null as Awaited<ReturnType<typeof exportPreview>> | null, problem: error.message }
      }),
    kruExportPreview(staff.payload, staff.user),
  ])
  const preview = packResult.data
  const problem = packResult.problem
  return (
    <>
      <PageHeader
        icon="download"
        title="ส่งออก"
        description="ข้อสอบที่เผยแพร่แล้วจะเปลี่ยนชุดข้อสอบในแอปอย่างไร หน้านี้ยังไม่เขียนอะไร ทีมพัฒนาเป็นคนส่งออกแล้วอัปเดตแอป"
      />
      {problem && <Notice tone="negative">ส่งออกไม่ได้: {problem}</Notice>}
      <div className="flex flex-col gap-4">
        {preview && (
          <>
            <Card title="ชุดที่จะเปลี่ยน" count={preview.packs.length} action={<span className="text-xs text-fu-muted">แคตตาล็อกเวอร์ชัน {preview.catalogVersion}</span>}>
              {preview.packs.length ? (
                <Table head={['ชุดใหม่', 'แทนที่', 'ข้อ']}>
                  {preview.packs.map((p) => (
                    <tr key={p.path} className="border-t border-fu-line">
                      <td className="py-2.5 pl-4 font-fu-mono text-xs text-fu-ink">{p.path}</td>
                      <td className="py-2.5 font-fu-mono text-xs text-fu-muted">{p.replaces}</td>
                      <td className="py-2.5 pr-4 tabular-nums">
                        <Badge tone="accent">{p.pack.questions.length}</Badge>
                      </td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <p className="text-[13px] text-fu-muted">{preview.published ? 'ไม่มีชุดที่ต้องเปลี่ยน' : 'ยังไม่มีข้อสอบที่เผยแพร่ให้เทียบ'}</p>
              )}
            </Card>
            <Card title="ไม่เปลี่ยน" count={preview.unchanged.length}>
              <ul className="grid gap-1 font-fu-mono text-xs text-fu-muted sm:grid-cols-2">
                {preview.unchanged.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Card>
          </>
        )}
        <Card title={`บทเรียน ${kru.lessons.length} บท · ชุดฝึก ${Object.keys(kru.sets.file.sets).length} ชุด`}>
          <p className="mb-2 text-[13px] text-fu-muted">บทเรียนและชุดฝึกที่เผยแพร่แล้ว การส่งออกเดียวกันจะเขียนลงไฟล์เหล่านี้</p>
          <ul className="grid gap-1 font-fu-mono text-xs text-fu-muted sm:grid-cols-2">
            {kru.lessons.map((l) => (
              <li key={l.path}>{l.path}</li>
            ))}
            <li>{kru.sets.path}</li>
            <li>{kru.settings.path}</li>
          </ul>
        </Card>
      </div>
    </>
  )
}
