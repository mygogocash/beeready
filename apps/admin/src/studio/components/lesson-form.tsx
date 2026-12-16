'use client'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition } from 'react'

import { LESSON_QUIZ_SIZE, type LessonDoc, validateLesson } from '@beeready/shared'

import { deleteLesson, saveLesson } from '@/studio/actions/content'
import { Card, Notice } from '@/studio/components/page'
import { TextArea } from '@/studio/components/fields'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

export type LessonFormProps = {
  id: number | null
  version: string | null
  role: string
  status: 'draft' | 'published'
  lessonId: string
  doc: Partial<LessonDoc>
}

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

/** Writes a lesson: the header fields, the sections as JSON (the blocks of lesson.ts) and the quiz ids. */
export function LessonForm(p: LessonFormProps) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const canPublish = p.role === 'admin' || p.role === 'reviewer'
  const editable = p.status === 'draft' || canPublish

  function build(f: FormData): { doc?: LessonDoc; error?: string } {
    let sections: unknown
    try {
      sections = JSON.parse(String(f.get('sections') ?? '[]'))
    } catch {
      return { error: 'The sections are not valid JSON.' }
    }
    const doc: LessonDoc = {
      id: p.id == null ? String(f.get('lessonId') ?? '').trim() : p.lessonId,
      version: (p.doc.version ?? 0) + (p.id == null ? 1 : 0),
      title: String(f.get('title') ?? ''),
      subtitle: String(f.get('subtitle') ?? ''),
      kicker: String(f.get('kicker') ?? '') || undefined,
      sections: sections as LessonDoc['sections'],
      quiz: lines(String(f.get('quiz') ?? '')),
      practiceSetId: String(f.get('practiceSetId') ?? '').trim() || undefined,
      nextLessonId: String(f.get('nextLessonId') ?? '').trim() || undefined,
    }
    return { doc }
  }

  function submit(form: HTMLFormElement, status: 'draft' | 'published') {
    const built = build(new FormData(form))
    if (built.error || !built.doc) return setMsg({ tone: 'negative', text: built.error ?? 'Failed.' })
    if (status === 'published') {
      const problems = validateLesson(built.doc)
      if (problems.length) return setMsg({ tone: 'negative', text: `Cannot publish yet: ${problems.join('; ')}.` })
    }
    setMsg(null)
    start(async () => {
      let res
      try {
        res = await saveLesson({ id: p.id, version: p.version, lessonId: built.doc!.id, status, doc: built.doc })
      } catch {
        res = { ok: false as const, error: 'The request did not reach the server. Check your connection and try again.', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      setMsg({ tone: 'positive', text: status === 'published' ? 'Published.' : 'Saved.' })
      if (p.id == null && res.data) router.replace(`/lessons/${res.data.id}`)
      else router.refresh()
    })
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} className="grid max-w-4xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!editable && <Notice tone="warning">This lesson is published. Only an admin or reviewer can change it.</Notice>}
      <Card title="Header">
        <fieldset disabled={!editable || pending} className="grid gap-3 sm:grid-cols-2">
          <Input label="Lesson id" name="lessonId" defaultValue={p.lessonId} readOnly={p.id != null} required hint="The catalog id, e.g. a-an-math. It never changes." />
          <Input label="Kicker" name="kicker" defaultValue={p.doc.kicker ?? ''} hint="Small label above the title" />
          <Input label="Title" name="title" defaultValue={p.doc.title ?? ''} required />
          <Input label="Subtitle" name="subtitle" defaultValue={p.doc.subtitle ?? ''} />
          <Input label="Practice set after the lesson" name="practiceSetId" defaultValue={p.doc.practiceSetId ?? ''} />
          <Input label="Next lesson id" name="nextLessonId" defaultValue={p.doc.nextLessonId ?? ''} />
        </fieldset>
      </Card>
      <Card title="Sections">
        <fieldset disabled={!editable || pending}>
          <TextArea
            label="Sections (JSON)"
            name="sections"
            rows={18}
            defaultValue={JSON.stringify(p.doc.sections ?? [{ id: 'intro', title: '', blocks: [{ type: 'paragraph', text: '' }] }], null, 2)}
            hint="Blocks: paragraph, example, formula, table, tip, list. Use **bold** for emphasis."
            spellCheck={false}
            inputClassName="font-mono text-xs"
          />
        </fieldset>
      </Card>
      <Card title={`Quiz (${LESSON_QUIZ_SIZE} questions)`}>
        <fieldset disabled={!editable || pending}>
          <TextArea label="Question ids, one per line" name="quiz" rows={6} defaultValue={(p.doc.quiz ?? []).join('\n')} hint={`Exactly ${LESSON_QUIZ_SIZE} ids from the question bank. A draft may be unfinished; publishing needs all ${LESSON_QUIZ_SIZE}.`} spellCheck={false} />
        </fieldset>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="accent" disabled={!editable || pending} onClick={(e) => submit(e.currentTarget.form!, 'draft')}>
          {pending ? 'Saving…' : 'Save as draft'}
        </Button>
        {canPublish && (
          <Button type="button" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, 'published')}>
            Publish
          </Button>
        )}
        {p.role === 'admin' && p.id != null && (
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (!confirm('Delete this lesson?')) return
              start(async () => {
                const res = await deleteLesson(p.id!, p.version!)
                if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
                router.replace('/lessons')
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
