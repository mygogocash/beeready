'use client'
import { useRouter } from 'next/navigation.js'
import { type FormEvent, useState, useTransition } from 'react'

import { deleteMedia, updateAlt } from '@/studio/actions/media'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { EmptyState } from '@/studio/ui/empty-state'
import { Icon } from '@/studio/ui/icons'
import { Input } from '@/studio/ui/input'

type Item = { id: number; url: string; alt: string; filename: string; size: string; createdAt: string }

/**
 * Uploads go to Payload's REST endpoint (POST /api/media), so the raster-only checks of the Media
 * collection run on the file's bytes exactly as before. Alt text edits and deletes are server actions.
 */
export function MediaManager({ items, canUpload, canDelete }: { items: Item[]; canUpload: boolean; canDelete: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)

  function onUpload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    const file = f.get('file')
    const alt = String(f.get('alt') ?? '').trim()
    if (!(file instanceof File) || !file.size) return setMsg({ tone: 'negative', text: 'Choose an image file.' })
    if (!alt) return setMsg({ tone: 'negative', text: 'Describe the image (alt text).' })
    const body = new FormData()
    body.append('file', file)
    body.append('_payload', JSON.stringify({ alt }))
    setMsg(null)
    start(async () => {
      const res = await fetch('/api/media', { method: 'POST', body, credentials: 'same-origin' }).catch((): null => null)
      if (!res?.ok) {
        const json = (await res?.json().catch((): null => null)) as { errors?: { message?: string }[] } | null
        return setMsg({ tone: 'negative', text: json?.errors?.[0]?.message ?? 'Upload failed.' })
      }
      setMsg({ tone: 'positive', text: 'Uploaded.' })
      form.reset()
      router.refresh()
    })
  }

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) => {
    setMsg(null)
    start(async () => {
      let res: { ok: boolean; error?: string }
      try {
        res = await fn()
      } catch {
        res = { ok: false, error: 'The request did not reach the server. Check your connection and try again.' }
      }
      setMsg(res.ok ? { tone: 'positive', text: done } : { tone: 'negative', text: res.error ?? 'Failed.' })
      if (res.ok) router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {canUpload && (
        <Card title="Upload an image">
          <form onSubmit={onUpload} className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-fu-ink">Image</span>
              <input
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="h-9 rounded-fu-sm border border-fu-line-strong bg-fu-surface px-2 py-1.5 text-[13px] text-fu-body file:mr-3 file:rounded-full file:border-0 file:bg-fu-hover file:px-3 file:text-[13px] file:font-medium file:text-fu-ink"
              />
            </label>
            <Input label="Alt text" name="alt" placeholder="What the image shows" />
            <Button type="submit" variant="accent" disabled={pending} leading={<Icon name="upload" size={15} />}>
              Upload
            </Button>
          </form>
          <p className="mt-2 text-xs text-fu-muted">PNG, JPEG, WebP or GIF only.</p>
        </Card>
      )}
      {items.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((m) => (
            <li key={`${m.id}:${m.createdAt}`} className="flex flex-col overflow-hidden rounded-fu-lg border border-fu-line bg-fu-surface shadow-fu-card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.url} alt={m.alt} loading="lazy" className="aspect-[4/3] w-full bg-fu-sunken object-contain" />
              <div className="flex flex-col gap-2 p-2.5">
                <p className="truncate font-fu-mono text-[11px] text-fu-muted" title={m.filename}>
                  {m.filename} · {m.size}
                </p>
                <input
                  defaultValue={m.alt}
                  aria-label={`Alt text of ${m.filename}`}
                  disabled={!canUpload || pending}
                  onBlur={(e) => e.target.value.trim() !== m.alt && run(() => updateAlt(m.id, m.filename, m.createdAt, e.target.value), 'Alt text saved.')}
                  className="h-8 rounded-fu-sm border border-fu-line bg-fu-surface px-2 text-[13px] text-fu-ink outline-none focus:border-fu-accent disabled:bg-transparent"
                />
                {canDelete && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => window.confirm(`Delete ${m.filename}?`) && run(() => deleteMedia(m.id, m.filename, m.createdAt), 'Image deleted.')}
                    className="self-start text-[12px] font-medium text-fu-negative-text hover:underline"
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon="image" title="No images yet" description="Images uploaded here can be used in lessons and questions." />
      )}
    </div>
  )
}
