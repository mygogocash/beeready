import { redirect } from 'next/navigation.js'

import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { MediaManager } from '@/studio/components/media-manager'
import { Pager } from '@/studio/components/question-table'

export const metadata = { title: 'Media' }

const size = (bytes?: number | null) => (bytes ? (bytes > 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1000)} KB`) : '')

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

export default async function MediaPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const staff = await requireStaff()
  const page = Math.max(1, Math.floor(Number(one((await searchParams).page))) || 1)
  const media = await staff.payload.find({
    collection: 'media',
    sort: '-createdAt',
    page,
    limit: 60,
    depth: 0,
    select: { url: true, alt: true, filename: true, filesize: true, createdAt: true },
    ...as(staff),
  })
  // A page past the end (e.g. after deleting the last image on it) goes to the last page that has images.
  if (!media.docs.length && page > 1) redirect(media.totalPages > 1 ? `/media?page=${media.totalPages}` : '/media')
  return (
    <>
      <PageHeader title="Media" description="Images for lessons and questions." />
      <MediaManager
        canUpload={staff.role === 'admin' || staff.role === 'editor'}
        canDelete={staff.role === 'admin'}
        items={media.docs.map((m) => ({ id: m.id, url: m.url ?? '', alt: m.alt, filename: m.filename ?? '', size: size(m.filesize), createdAt: m.createdAt }))}
      />
      <Pager page={media.page ?? 1} totalPages={media.totalPages} query={{}} />
    </>
  )
}
