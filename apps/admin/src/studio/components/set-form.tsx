'use client'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition } from 'react'

import { deleteSet, saveSet } from '@/studio/actions/content'
import { TextArea } from '@/studio/components/fields'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

/** Writes a practice set: its id, title and the ordered question ids. */
export function SetForm(p: { id: number | null; version: string | null; role: string; status: 'draft' | 'published'; setId: string; title: string; questionIds: string[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const canPublish = p.role === 'admin' || p.role === 'reviewer'
  const editable = p.status === 'draft' || canPublish

  function submit(form: HTMLFormElement, status: 'draft' | 'published') {
    const f = new FormData(form)
    setMsg(null)
    start(async () => {
      let res
      try {
        res = await saveSet({ id: p.id, version: p.version, setId: p.id == null ? String(f.get('setId') ?? '') : p.setId, title: String(f.get('title') ?? ''), status, questionIds: lines(String(f.get('questionIds') ?? '')) })
      } catch {
        res = { ok: false as const, error: 'The request did not reach the server. Check your connection and try again.', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      setMsg({ tone: 'positive', text: status === 'published' ? 'Published.' : 'Saved.' })
      if (p.id == null && res.data) router.replace(`/sets/${res.data.id}`)
      else router.refresh()
    })
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} className="grid max-w-3xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!editable && <Notice tone="warning">This set is published. Only an admin or reviewer can change it.</Notice>}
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
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="accent" disabled={!editable || pending} onClick={(e) => submit(e.currentTarget.form!, 'draft')}>{pending ? 'Saving…' : 'Save as draft'}</Button>
        {canPublish && <Button type="button" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, 'published')}>Publish</Button>}
        {p.role === 'admin' && p.id != null && (
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (!confirm('Delete this set?')) return
              start(async () => {
                const res = await deleteSet(p.id!, p.version!)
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
