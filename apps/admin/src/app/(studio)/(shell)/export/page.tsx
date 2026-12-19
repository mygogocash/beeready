import { exportPreview } from '@/lib/export-preview'
import { kruExportPreview } from '@/lib/kru-content'
import { ExportError } from '@/lib/packs'
import { requireStaff } from '@/studio/server'
import { Card, Notice, PageHeader, Table } from '@/studio/components/page'
import { Badge } from '@/studio/ui/badge'
import { Icon } from '@/studio/ui/icons'

export const metadata = { title: 'Export packs' }

/** Admin-only preview of what an export would change in content/packs. It writes nothing. */
export default async function ExportPage() {
  const staff = await requireStaff('admin')
  let preview: Awaited<ReturnType<typeof exportPreview>> | null = null
  let problem: string | null = null
  try {
    preview = await exportPreview(staff.payload, staff.user)
  } catch (error) {
    if (!(error instanceof ExportError)) throw error
    problem = error.message
  }
  const kru = await kruExportPreview(staff.payload, staff.user)
  return (
    <>
      <PageHeader
        title="Export packs"
        description="What the published questions would change in the app's question packs. Nothing is written here: a developer runs the export, then the app is deployed."
        actions={
          <a
            href="/api/export"
            target="_blank"
            rel="noopener"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-fu-line-strong bg-fu-surface px-4 text-sm font-medium text-fu-ink hover:bg-fu-hover"
          >
            <Icon name="download" size={15} /> Open as JSON
          </a>
        }
      />
      {problem && <Notice tone="negative">The export cannot run: {problem}</Notice>}
      {preview && (
        <div className="flex flex-col gap-4">
          <Card title={`Packs that change (${preview.packs.length})`} action={<span className="text-xs text-fu-muted">Catalog version {preview.catalogVersion}</span>}>
            {preview.packs.length ? (
              <Table head={['New pack', 'Replaces', 'Questions']}>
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
              <p className="text-[13px] text-fu-muted">{preview.published ? 'No pack changes are planned.' : 'No published questions to compare yet.'}</p>
            )}
          </Card>
          <Card title={`Unchanged (${preview.unchanged.length})`}>
            <ul className="grid gap-1 font-fu-mono text-xs text-fu-muted sm:grid-cols-2">
              {preview.unchanged.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Card>
          <Card title={`Lessons and sets (${kru.lessons.length} lessons, ${Object.keys(kru.sets.file.sets).length} sets)`}>
            <p className="mb-2 text-[13px] text-fu-muted">Published lessons and practice sets, written to these files by the same export.</p>
            <ul className="grid gap-1 font-fu-mono text-xs text-fu-muted sm:grid-cols-2">
              {kru.lessons.map((l) => (
                <li key={l.path}>{l.path}</li>
              ))}
              <li>{kru.sets.path}</li>
              <li>{kru.settings.path}</li>
            </ul>
          </Card>
        </div>
      )}
    </>
  )
}
