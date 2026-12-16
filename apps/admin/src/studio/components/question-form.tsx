'use client'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useMemo, useRef, useState, useTransition } from 'react'

import { deleteQuestion, moveQuestion, saveQuestion, type QuestionField, type QuestionInput } from '@/studio/actions/questions'
import { NativeSelect, TextArea } from '@/studio/components/fields'
import { Card, Notice } from '@/studio/components/page'
import { StatusBadge } from '@/studio/components/status-badge'
import { DIFFICULTIES, MOVES, canEditContent, type Status } from '@/studio/questions'
import type { Role } from '@/access'
import { Button } from '@/studio/ui/button'
import { cx } from '@/studio/ui/cx'
import { Dialog } from '@/studio/ui/dialog'
import { Icon } from '@/studio/ui/icons'
import { Input } from '@/studio/ui/input'

type Option = { value: string; label: string }
export type Catalog = {
  exams: { id: number; label: string }[]
  subjects: { id: number; label: string; exam: number | null }[]
  topics: { id: number; label: string; subject: number | null }[]
  mocks: Option[]
}
export type QuestionFormProps = {
  id: number | null
  status: Status
  role: Role
  isAuthor: boolean
  authorLabel: string | null
  reported: number
  initial: QuestionInput
  catalog: Catalog
  /** The stored `updatedAt`: moves are refused if the question changed after this. */
  version: string | null
  /** The stored stem or tags cannot be shown exactly here, so they stay read-only. */
  stemLocked?: boolean
  tagsLocked?: boolean
}

const OFFLINE = 'The request did not reach the server. Check your connection and try again; your changes are still here.'

const LETTERS = 'ABCDEFGH'

export function QuestionForm({ id: initialId, status, role, isAuthor, authorLabel, reported, initial, catalog, version, stemLocked, tagsLocked }: QuestionFormProps) {
  const router = useRouter()
  const [v, setV] = useState<QuestionInput>(initial)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, start] = useTransition()
  // Set as soon as a new question is created, so a later step (or a retry) works on that draft
  // instead of creating another one.
  const [id, setId] = useState(initialId)
  // The version of the content on screen. It changes only with this form's own saves and moves,
  // never with a refresh (which does not replace what the form shows), so a move cannot carry
  // the version of content this user has not seen.
  const [shown, setShown] = useState(version)
  // Fields changed since the last save, and a counter of edits: a save only counts as complete
  // for the edits it actually sent, so typing while it runs keeps the form unsaved.
  const changed = useRef(new Set<QuestionField>())
  const edits = useRef(0)
  const editable = canEditContent(role, status)
  // While a new draft is being created the fields are read-only: the page then moves to the new
  // question's own address, and nothing typed meanwhile could be carried over.
  const open = editable && !(pending && id == null)
  const touch = (...keys: QuestionField[]) => {
    keys.forEach((k) => changed.current.add(k))
    edits.current += 1
    setDirty(true)
    setSaved(null)
  }
  const set = <K extends QuestionField>(key: K, value: QuestionInput[K]) => {
    setV((prev) => ({ ...prev, [key]: value }))
    touch(key)
  }

  const subjects = useMemo(() => catalog.subjects.filter((s) => v.exam == null || s.exam === v.exam), [catalog.subjects, v.exam])
  const topics = useMemo(() => catalog.topics.filter((t) => v.subject == null || t.subject === v.subject), [catalog.topics, v.subject])
  const moves = MOVES[status].filter((m) => m.roles.includes(role) && !(m.to === 'published' && isAuthor))

  function localProblem(): string | null {
    if (!v.questionId.trim()) return 'Give the question an id.'
    if (!v.stem.trim()) return 'Write the question (stem).'
    if (v.choices.length < 2) return 'Add at least two choices.'
    if (v.choices.some((c) => !c.text.trim())) return 'Every choice needs text.'
    if (!v.exam || !v.subject || !v.topic) return 'Choose the exam, subject and topic.'
    if (v.table.trim()) {
      try {
        JSON.parse(v.table)
      } catch {
        return 'The table is not valid JSON.'
      }
    }
    return null
  }

  /** Runs a server action; a request that never completes shows an error and keeps the input. */
  const attempt = (work: () => Promise<void>) => {
    setError(null)
    setSaved(null)
    start(async () => {
      try {
        await work()
      } catch {
        setError(OFFLINE)
      }
    })
  }

  function save(then?: (newId: number, newVersion: string) => Promise<void>) {
    const problem = localProblem()
    if (problem) return setError(problem)
    attempt(async () => {
      const sentAt = edits.current
      const sent = [...changed.current]
      const res = await saveQuestion(id, v, sent, shown)
      if (!res.ok) return setError(res.error)
      const newId = res.data!.id as number
      const created = id == null
      setId(newId)
      setShown(res.data!.version as string)
      const stillCurrent = edits.current === sentAt
      if (stillCurrent) {
        changed.current.clear()
        setDirty(false)
      }
      if (then) {
        if (!stillCurrent) return setError('You changed the question while it was saving. Save it again first.')
        await then(newId, res.data!.version as string)
      } else {
        setSaved(stillCurrent ? 'Saved.' : 'Saved, but your newest changes are not saved yet.')
        if (created) router.replace(`/questions/${newId}`)
        else router.refresh()
      }
    })
  }

  function move(to: Status) {
    const go = async (qid: number, at: string) => {
      const res = await moveQuestion(qid, to, at)
      if (!res.ok) return setError(res.error)
      setShown((res.data as { version?: string } | undefined)?.version ?? null)
      setSaved(to === 'in-review' ? 'Sent for review.' : to === 'published' ? 'Published.' : 'Moved back to draft.')
      router.refresh()
    }
    if (editable && (dirty || id == null)) return save(go)
    attempt(() => go(id!, shown ?? ''))
  }

  function remove() {
    attempt(async () => {
      const res = await deleteQuestion(id!, initial.questionId, shown ?? '')
      if (!res.ok) return setError(res.error)
      router.replace('/questions')
      router.refresh()
    })
  }

  const correct = v.choices.findIndex((c) => c.correct)

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
      <div className="flex min-w-0 flex-col gap-4">
        {!editable && (
          <Notice>
            {status === 'draft'
              ? 'Only editors and admins can change a draft.'
              : status === 'in-review'
                ? 'This question is in review, so its content is locked. A reviewer approves it or sends it back to draft for changes.'
                : 'This question is published, so its content is locked. An admin can unpublish it to revise it.'}
          </Notice>
        )}
        <Card title="Question">
          <div className="flex flex-col gap-4">
            <Input label="Question id" value={v.questionId} onChange={(e) => set('questionId', e.target.value)} disabled={!open} placeholder="e.g. kru-a-law-0123" />
            <TextArea
              label="Stem"
              rows={4}
              value={v.stem}
              onChange={(e) => set('stem', e.target.value)}
              disabled={!open || stemLocked}
              hint={
                stemLocked
                  ? 'This stem has formatting the studio cannot edit (for example a list or a link), so it is read-only here. Edit it in the classic panel at /admin.'
                  : 'One paragraph per line. Wrap a key term in **double stars** to make it bold.'
              }
            />
            <TextArea label="Passage (optional)" rows={3} value={v.passage} onChange={(e) => set('passage', e.target.value)} disabled={!open} hint="Reading text shown above the question." />
          </div>
        </Card>

        <Card title="Choices" action={<span className="text-xs text-fu-muted">Pick exactly one correct answer</span>}>
          <ol className="flex flex-col gap-2">
            {v.choices.map((c, i) => (
              <li key={i} className={cx('flex items-center gap-2 rounded-fu-md border p-2', c.correct ? 'border-fu-positive bg-fu-positive-soft' : 'border-fu-line')}>
                <label className="flex shrink-0 cursor-pointer items-center gap-2 pl-1 text-[13px] font-medium text-fu-ink">
                  <input
                    type="radio"
                    name="correct"
                    checked={c.correct}
                    disabled={!open}
                    onChange={() => set('choices', v.choices.map((x, j) => ({ ...x, correct: j === i })))}
                    className="size-4 accent-[var(--fu-positive)]"
                    aria-label={`Choice ${LETTERS[i]} is correct`}
                  />
                  {LETTERS[i]}
                </label>
                <input
                  value={c.text}
                  disabled={!open}
                  onChange={(e) => set('choices', v.choices.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  aria-label={`Choice ${LETTERS[i]}`}
                  className="h-9 min-w-0 flex-1 rounded-fu-sm border border-fu-line-strong bg-fu-surface px-2.5 text-sm text-fu-ink outline-none focus:border-fu-accent disabled:bg-transparent disabled:border-transparent"
                />
                {editable && v.choices.length > 2 && (
                  <button type="button" aria-label={`Remove choice ${LETTERS[i]}`} onClick={() => set('choices', v.choices.filter((_, j) => j !== i))} className="rounded-fu-xs p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-negative-text">
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </li>
            ))}
          </ol>
          {editable && v.choices.length < LETTERS.length && (
            <Button type="button" variant="ghost" size="sm" className="mt-2" leading={<Icon name="plus" size={14} />} onClick={() => set('choices', [...v.choices, { text: '', correct: false }])}>
              Add choice
            </Button>
          )}
          {correct < 0 && <p className="mt-2 text-xs text-fu-warning-text">No correct answer is marked yet. It is needed before review.</p>}
        </Card>

        <Card title="Answer explanation (เฉลย)">
          <div className="flex flex-col gap-4">
            <TextArea label="Explanation" rows={4} value={v.explanation} onChange={(e) => set('explanation', e.target.value)} disabled={!open} hint="Required before review. Learners see it after they answer." />
            <TextArea label="Hint (optional)" rows={2} value={v.hint} onChange={(e) => set('hint', e.target.value)} disabled={!open} />
            <TextArea
              label="Table (optional, JSON)"
              rows={3}
              value={v.table}
              onChange={(e) => set('table', e.target.value)}
              disabled={!open}
              inputClassName="font-fu-mono text-[13px]"
              hint='For data questions, e.g. {"headers":["ปี","จำนวน"],"rows":[["2566","120"]]}'
            />
          </div>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <Card title="Status" action={<StatusBadge status={status} />}>
          <div className="flex flex-col gap-2">
            {error && <Notice tone="negative">{error}</Notice>}
            {saved && !error && <Notice tone="positive">{saved}</Notice>}
            {editable && (
              <Button type="button" variant="primary" onClick={() => save()} disabled={pending || (!dirty && id != null)}>
                {pending ? 'Saving…' : id == null ? 'Create draft' : dirty ? 'Save draft' : 'Saved'}
              </Button>
            )}
            {id != null &&
              moves.map((m) => (
                <Button key={m.to} type="button" variant={m.tone} disabled={pending} onClick={() => move(m.to)}>
                  {m.label}
                </Button>
              ))}
            {status === 'in-review' && isAuthor && role !== 'editor' && <p className="text-xs text-fu-muted">You wrote this question, so another reviewer or admin must approve it.</p>}
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="text-fu-muted">Writer</dt>
              <dd className="text-fu-body">{authorLabel ?? 'Imported from packs'}</dd>
              {reported > 0 && (
                <>
                  <dt className="text-fu-muted">Reports</dt>
                  <dd className="text-fu-negative-text">{reported} from learners</dd>
                </>
              )}
            </dl>
          </div>
        </Card>

        <Card title="Placement">
          <div className="flex flex-col gap-3">
            <NativeSelect
              label="Exam"
              value={v.exam == null ? '' : String(v.exam)}
              disabled={!open}
              onChange={(e) => {
                const exam = e.target.value ? Number(e.target.value) : null
                setV((p) => ({ ...p, exam, subject: null, topic: null }))
                touch('exam', 'subject', 'topic')
              }}
              options={[{ value: '', label: 'Choose an exam' }, ...catalog.exams.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="Subject"
              value={v.subject == null ? '' : String(v.subject)}
              disabled={!open}
              onChange={(e) => {
                const subject = e.target.value ? Number(e.target.value) : null
                setV((p) => ({ ...p, subject, topic: null }))
                touch('subject', 'topic')
              }}
              options={[{ value: '', label: 'Choose a subject' }, ...subjects.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="Topic"
              value={v.topic == null ? '' : String(v.topic)}
              disabled={!open}
              onChange={(e) => set('topic', e.target.value ? Number(e.target.value) : null)}
              options={[{ value: '', label: 'Choose a topic' }, ...topics.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="Difficulty"
              value={v.difficulty}
              disabled={!open}
              onChange={(e) => set('difficulty', e.target.value as QuestionInput['difficulty'])}
              options={DIFFICULTIES.map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) }))}
            />
            <NativeSelect
              label="Mock exam"
              value={v.mock}
              disabled={!open}
              onChange={(e) => set('mock', e.target.value)}
              options={[{ value: '', label: 'None (practice question)' }, ...catalog.mocks]}
            />
            <Input
              label="Tags"
              value={v.tags}
              disabled={!open || tagsLocked}
              onChange={(e) => set('tags', e.target.value)}
              hint={tagsLocked ? 'A tag here contains a comma, so tags are read-only in the studio. Edit them in the classic panel at /admin.' : 'Separate with commas.'}
            />
            <label className="flex items-center gap-2 text-[13px] text-fu-body">
              <input type="checkbox" checked={v.sample} disabled={!open} onChange={(e) => set('sample', e.target.checked)} className="size-4 accent-[var(--fu-accent)]" />
              Sample content (not from a real exam)
            </label>
          </div>
        </Card>

        {role === 'admin' && id != null && (
          <Dialog
            trigger={
              <Button type="button" variant="ghost" className="text-fu-negative-text" leading={<Icon name="trash" size={15} />}>
                Delete question
              </Button>
            }
            title="Delete this question?"
            description="It is removed from the CMS. A published question stays in the app's packs until the next export."
            footer={
              <Button type="button" variant="danger" onClick={remove} disabled={pending}>
                Delete
              </Button>
            }
          />
        )}
        <Link href="/questions" className="inline-flex items-center gap-1.5 px-1 text-[13px] font-medium text-fu-muted hover:text-fu-ink">
          <Icon name="arrow-left" size={14} /> All questions
        </Link>
      </div>
    </div>
  )
}
