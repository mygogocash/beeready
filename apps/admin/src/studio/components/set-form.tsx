'use client'
import { useRouter } from 'next/navigation.js'
import { useEffect, useState, useTransition } from 'react'

import { deleteSet, saveSet } from '@/studio/actions/content'
import { TextArea } from '@/studio/components/fields'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

/** Writes a practice set: its id, title and the ordered question ids. */
export function SetForm(p: { id: number | null; version: string | null; role: string; status: 'draft' | 'published'; setId: string; title: string; questionIds: string[]; isAuthor?: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const [version, setVersion] = useState(p.version)
  useEffect(() => {
    if (p.version !== null) setVersion((cur) => (!cur || p.version! > cur ? p.version : cur))
  }, [p.version])

  const canPublishRole = p.role === 'admin' || p.role === 'reviewer'
  const canEditRole = p.role === 'admin' || p.role === 'editor'
  const editable = p.status === 'draft' && canEditRole
  const canPublish = p.id != null && p.status === 'draft' && canPublishRole && !p.isAuthor
  const canUnpublish = p.id != null && p.status === 'published' && p.role === 'admin'

  function submit(form: HTMLFormElement, status: 'draft' | 'published') {
    const unpublishing = p.status === 'published' && status === 'draft'
    const f = new FormData(form)
    const title = unpublishing || !editable ? p.title : String(f.get('title') ?? '')
    const questionIds = unpublishing || !editable ? p.questionIds : lines(String(f.get('questionIds') ?? ''))
    setMsg(null)
    start(async () => {
      let res
      try {
        res = await saveSet({ id: p.id, version, setId: p.id == null ? String(f.get('setId') ?? '') : p.setId, title, status, questionIds })
      } catch {
        res = { ok: false as const, error: 'The request did not reach the server. Check your connection and try again.', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      if (res.data?.version) setVersion(res.data.version)
      setMsg({ tone: 'positive', text: status === 'published' ? 'Published.' : unpublishing ? 'Unpublished.' : 'Saved.' })
      if (p.id == null && res.data) router.replace(`/sets/${res.data.id}`)
      else router.refresh()
    })
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} className="grid max-w-3xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!editable && (
        <Notice tone="warning">
          {p.status !== 'draft'
            ? 'This set is published. Unpublish it before editing.'
            : 'Only an admin or editor can change a draft.'}
        </Notice>
      )}
      <Card title="Set">
        <fieldset disabled={!editable || pending} className="grid gap-3 sm:grid-cols-2">
          <Input label="Set id" name="setId" defaultValue={p.setId} readOnly={p.id != null} required hint="The catalog id, e.g. a-english-1. It never changes." />
          <Input label="Title" name="title" defaultValue={p.title} required />
        </fieldset>
      </Card>
      <Card title="Questions">
        <fieldset disabled={!editable || pending}>
          <TextArea label="Question ids, in order, one per line" name="questionIds" rows={14} defaultValue={p.questionIds.join('\n')} hint="Publishing needs every question to be published." spellCheck={false} />
        </fieldset>
      </Card>
      {p.id != null && p.status === 'draft' && canPublishRole && p.isAuthor && (
        <p className="text-xs text-fu-muted">You wrote or last edited this set; another reviewer or admin must publish it.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {p.status === 'draft' && (
          <Button type="button" variant="accent" disabled={!editable || pending} onClick={(e) => submit(e.currentTarget.form!, 'draft')}>
            {pending ? 'Saving…' : 'Save as draft'}
          </Button>
        )}
        {canPublish && <Button type="button" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, 'published')}>Publish</Button>}
        {canUnpublish && <Button type="button" variant="danger" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, 'draft')}>Unpublish</Button>}
        {p.role === 'admin' && p.id != null && (
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (!confirm('Delete this set?')) return
              start(async () => {
                let res
                try {
                  res = await deleteSet(p.id!, version!)
                } catch {
                  res = { ok: false as const, error: 'The request did not reach the server. Check your connection and try again.' }
                }
                if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
                router.replace('/sets')
              })
            }}
          >
            Delete
          </Button>
        )}
      </div>
    </form>
  )
}
