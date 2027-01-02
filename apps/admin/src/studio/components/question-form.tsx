'use client'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useMemo, useRef, useState, useTransition } from 'react'

import { deleteQuestion, moveQuestion, saveQuestion, type QuestionField, type QuestionInput } from '@/studio/actions/questions'
import { NativeSelect, TextArea } from '@/studio/components/fields'
import { Card, Notice } from '@/studio/components/page'
import { StatusBadge } from '@/studio/components/status-badge'
import { DIFFICULTY_TH } from '@/studio/labels'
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

const OFFLINE = 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง สิ่งที่แก้ยังอยู่ครบ'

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
  const [storedQuestionId, setStoredQuestionId] = useState(initial.questionId)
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
    if (!v.questionId.trim()) return 'ใส่รหัสข้อ'
    if (!v.stem.trim()) return 'เขียนโจทย์'
    if (v.choices.length < 2) return 'ใส่ตัวเลือกอย่างน้อย 2 ข้อ'
    if (v.choices.some((c) => !c.text.trim())) return 'ทุกตัวเลือกต้องมีข้อความ'
    if (!v.exam || !v.subject || !v.topic) return 'เลือกสนามสอบ วิชา และบทเรียน'
    if (v.table.trim()) {
      try {
        JSON.parse(v.table)
      } catch {
        return 'ตารางไม่ใช่ JSON ที่ถูกต้อง'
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
      const sentQuestionId = v.questionId.trim()
      const res = await saveQuestion(id, v, sent, shown)
      if (!res.ok) return setError(res.error ?? OFFLINE)
      const newId = res.data!.id as number
      const created = id == null
      setId(newId)
      setShown(res.data!.version as string)
      if (created || sent.includes('questionId')) setStoredQuestionId(sentQuestionId)
      const stillCurrent = edits.current === sentAt
      if (stillCurrent) {
        changed.current.clear()
        setDirty(false)
      }
      if (then) {
        if (!stillCurrent) return setError('มีการแก้ระหว่างบันทึก กดบันทึกอีกครั้งก่อน')
        await then(newId, res.data!.version as string)
      } else {
        setSaved(stillCurrent ? 'บันทึกแล้ว' : 'บันทึกแล้ว แต่ส่วนที่แก้ล่าสุดยังไม่ได้บันทึก')
        if (created) router.replace(`/questions/${newId}`)
        else router.refresh()
      }
    })
  }

  function move(to: Status) {
    const go = async (qid: number, at: string) => {
      const res = await moveQuestion(qid, to, at)
      if (!res.ok) return setError(res.error ?? OFFLINE)
      setShown((res.data as { version?: string } | undefined)?.version ?? null)
      setSaved(to === 'in-review' ? 'ส่งตรวจแล้ว' : to === 'published' ? 'เผยแพร่แล้ว' : 'กลับเป็นฉบับร่างแล้ว')
      router.refresh()
    }
    if (editable && (dirty || id == null)) return save(go)
    attempt(() => go(id!, shown ?? ''))
  }

  function remove() {
    attempt(async () => {
      const res = await deleteQuestion(id!, storedQuestionId, shown ?? '')
      if (!res.ok) return setError(res.error ?? OFFLINE)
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
              ? 'ผู้เขียนและแอดมินเท่านั้นที่แก้ฉบับร่างได้'
              : status === 'in-review'
                ? 'ข้อนี้รอตรวจอยู่ เนื้อหาจึงล็อกไว้ ผู้ตรวจจะอนุมัติหรือส่งกลับมาแก้'
                : 'ข้อนี้เผยแพร่แล้ว เนื้อหาจึงล็อกไว้ แอดมินเลิกเผยแพร่เพื่อแก้ได้'}
          </Notice>
        )}
        <Card title="โจทย์">
          <div className="flex flex-col gap-4">
            <Input label="รหัสข้อ" value={v.questionId} onChange={(e) => set('questionId', e.target.value)} disabled={!open} placeholder="เช่น kru-a-law-0123" />
            <TextArea
              label="โจทย์"
              rows={4}
              value={v.stem}
              onChange={(e) => set('stem', e.target.value)}
              disabled={!open || stemLocked}
              hint={
                stemLocked
                  ? 'โจทย์นี้มีรูปแบบที่หน้านี้แก้ไม่ได้ (เช่น รายการหรือลิงก์) จึงอ่านได้อย่างเดียว แก้ได้ที่ /admin'
                  : 'บรรทัดละย่อหน้า ครอบคำสำคัญด้วย **ดอกจันคู่** เพื่อทำตัวหนา'
              }
            />
            <TextArea label="บทอ่าน (ถ้ามี)" rows={3} value={v.passage} onChange={(e) => set('passage', e.target.value)} disabled={!open} hint="ข้อความที่แสดงเหนือโจทย์" />
          </div>
        </Card>

        <Card title="ตัวเลือก" action={<span className="text-xs text-fu-muted">เลือกคำตอบที่ถูก 1 ข้อ</span>}>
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
                    aria-label={`ข้อ ${LETTERS[i]} ถูก`}
                  />
                  {LETTERS[i]}
                </label>
                <input
                  value={c.text}
                  disabled={!open}
                  onChange={(e) => set('choices', v.choices.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                  aria-label={`ตัวเลือก ${LETTERS[i]}`}
                  className="h-9 min-w-0 flex-1 rounded-fu-sm border border-fu-line-strong bg-fu-surface px-2.5 text-sm text-fu-ink outline-none focus:border-fu-accent disabled:bg-transparent disabled:border-transparent"
                />
                {editable && v.choices.length > 2 && (
                  <button type="button" aria-label={`ลบตัวเลือก ${LETTERS[i]}`} onClick={() => set('choices', v.choices.filter((_, j) => j !== i))} className="rounded-fu-xs p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-negative-text">
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </li>
            ))}
          </ol>
          {editable && v.choices.length < LETTERS.length && (
            <Button type="button" variant="ghost" size="sm" className="mt-2" leading={<Icon name="plus" size={14} />} onClick={() => set('choices', [...v.choices, { text: '', correct: false }])}>
              เพิ่มตัวเลือก
            </Button>
          )}
          {correct < 0 && <p className="mt-2 text-xs text-fu-warning-text">ยังไม่ได้เลือกคำตอบที่ถูก ต้องมีก่อนส่งตรวจ</p>}
        </Card>

        <Card title="เฉลย">
          <div className="flex flex-col gap-4">
            <TextArea label="คำอธิบาย" rows={4} value={v.explanation} onChange={(e) => set('explanation', e.target.value)} disabled={!open} hint="ต้องมีก่อนส่งตรวจ ผู้เรียนเห็นหลังตอบ" />
            <TextArea label="คำใบ้ (ถ้ามี)" rows={2} value={v.hint} onChange={(e) => set('hint', e.target.value)} disabled={!open} />
            <TextArea
              label="ตาราง (ถ้ามี, JSON)"
              rows={3}
              value={v.table}
              onChange={(e) => set('table', e.target.value)}
              disabled={!open}
              inputClassName="font-fu-mono text-[13px]"
              hint='สำหรับข้อที่มีข้อมูล เช่น {"header":["ปี","จำนวน"],"rows":[["2566","120"]]}'
            />
          </div>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        <Card title="สถานะ" action={<StatusBadge status={status} />}>
          <div className="flex flex-col gap-2">
            {error && <Notice tone="negative">{error}</Notice>}
            {saved && !error && <Notice tone="positive">{saved}</Notice>}
            {editable && (
              <Button type="button" variant="primary" onClick={() => save()} disabled={pending || (!dirty && id != null)}>
                {pending ? 'กำลังบันทึก…' : id == null ? 'สร้างฉบับร่าง' : dirty ? 'บันทึกฉบับร่าง' : 'บันทึกแล้ว'}
              </Button>
            )}
            {id != null &&
              moves.map((m) => (
                <Button key={m.to} type="button" variant={m.tone} disabled={pending} onClick={() => move(m.to)}>
                  {m.label}
                </Button>
              ))}
            {status === 'in-review' && isAuthor && role !== 'editor' && <p className="text-xs text-fu-muted">คุณเขียนข้อนี้เอง ผู้ตรวจหรือแอดมินคนอื่นต้องเป็นคนอนุมัติ</p>}
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="text-fu-muted">ผู้เขียน</dt>
              <dd className="text-fu-body">{authorLabel ?? 'นำเข้าจากชุดข้อสอบ'}</dd>
              {reported > 0 && (
                <>
                  <dt className="text-fu-muted">แจ้งปัญหา</dt>
                  <dd className="text-fu-negative-text">{reported} ครั้ง</dd>
                </>
              )}
            </dl>
          </div>
        </Card>

        <Card title="หมวดหมู่">
          <div className="flex flex-col gap-3">
            <NativeSelect
              label="สนามสอบ"
              value={v.exam == null ? '' : String(v.exam)}
              disabled={!open}
              onChange={(e) => {
                const exam = e.target.value ? Number(e.target.value) : null
                setV((p) => ({ ...p, exam, subject: null, topic: null }))
                touch('exam', 'subject', 'topic')
              }}
              options={[{ value: '', label: 'เลือกสนามสอบ' }, ...catalog.exams.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="วิชา"
              value={v.subject == null ? '' : String(v.subject)}
              disabled={!open}
              onChange={(e) => {
                const subject = e.target.value ? Number(e.target.value) : null
                setV((p) => ({ ...p, subject, topic: null }))
                touch('subject', 'topic')
              }}
              options={[{ value: '', label: 'เลือกวิชา' }, ...subjects.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="บทเรียน"
              value={v.topic == null ? '' : String(v.topic)}
              disabled={!open}
              onChange={(e) => set('topic', e.target.value ? Number(e.target.value) : null)}
              options={[{ value: '', label: 'เลือกบทเรียน' }, ...topics.map((x) => ({ value: String(x.id), label: x.label }))]}
            />
            <NativeSelect
              label="ความยาก"
              value={v.difficulty}
              disabled={!open}
              onChange={(e) => set('difficulty', e.target.value as QuestionInput['difficulty'])}
              options={DIFFICULTIES.map((d) => ({ value: d, label: DIFFICULTY_TH[d] ?? d }))}
            />
            <NativeSelect
              label="ชุดจำลองสอบ"
              value={v.mock}
              disabled={!open}
              onChange={(e) => set('mock', e.target.value)}
              options={[{ value: '', label: 'ไม่มี (ข้อฝึก)' }, ...catalog.mocks]}
            />
            <Input
              label="แท็ก"
              value={v.tags}
              disabled={!open || tagsLocked}
              onChange={(e) => set('tags', e.target.value)}
              hint={tagsLocked ? 'มีแท็กที่มีจุลภาค จึงอ่านได้อย่างเดียว แก้ได้ที่ /admin' : 'คั่นด้วยจุลภาค'}
            />
            <label className="flex items-center gap-2 text-[13px] text-fu-body">
              <input type="checkbox" checked={v.sample} disabled={!open} onChange={(e) => set('sample', e.target.checked)} className="size-4 accent-[var(--fu-accent)]" />
              เนื้อหาตัวอย่าง (ไม่ใช่ข้อสอบจริง)
            </label>
          </div>
        </Card>

        {role === 'admin' && id != null && (
          <Dialog
            trigger={
              <Button type="button" variant="ghost" className="text-fu-negative-text" leading={<Icon name="trash" size={15} />}>
                ลบข้อนี้
              </Button>
            }
            title="ลบข้อนี้?"
            description="ลบออกจากคลังแอดมิน ถ้าเผยแพร่แล้ว ข้อนี้ยังอยู่ในแอปจนกว่าจะส่งออกครั้งถัดไป"
            footer={
              <Button type="button" variant="danger" onClick={remove} disabled={pending}>
                ลบ
              </Button>
            }
          />
        )}
        <Link href="/questions" className="inline-flex items-center gap-1.5 px-1 text-[13px] font-medium text-fu-muted hover:text-fu-ink">
          <Icon name="arrow-left" size={14} /> ข้อสอบทั้งหมด
        </Link>
      </div>
    </div>
  )
}
