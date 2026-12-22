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
      return { error: 'ส่วนเนื้อหาไม่ใช่ JSON ที่ถูกต้อง' }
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
      // The form has no field for references yet: keep the ones the lesson already has.
      sources: p.doc.sources,
    }
    return { doc }
  }

  function submit(form: HTMLFormElement, status: 'draft' | 'published') {
    const built = build(new FormData(form))
    if (built.error || !built.doc) return setMsg({ tone: 'negative', text: built.error ?? 'ไม่สำเร็จ' })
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
        res = { ok: false as const, error: 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'ไม่สำเร็จ' })
      setMsg({ tone: 'positive', text: status === 'published' ? 'เผยแพร่แล้ว' : 'บันทึกแล้ว' })
      if (p.id == null && res.data) router.replace(`/lessons/${res.data.id}`)
      else router.refresh()
    })
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} className="grid max-w-4xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!editable && <Notice tone="warning">บทนี้เผยแพร่แล้ว แอดมินหรือผู้ตรวจเท่านั้นที่แก้ได้</Notice>}
      <Card title="หัวบท">
        <fieldset disabled={!editable || pending} className="grid gap-3 sm:grid-cols-2">
          <Input label="รหัสบท" name="lessonId" defaultValue={p.lessonId} readOnly={p.id != null} required hint="รหัสในแคตตาล็อก เช่น a-an-math เปลี่ยนไม่ได้" />
          <Input label="ป้ายเล็ก" name="kicker" defaultValue={p.doc.kicker ?? ''} hint="ข้อความเล็กเหนือชื่อบท" />
          <Input label="ชื่อบท" name="title" defaultValue={p.doc.title ?? ''} required />
          <Input label="คำโปรย" name="subtitle" defaultValue={p.doc.subtitle ?? ''} />
          <Input label="ชุดฝึกหลังเรียน" name="practiceSetId" defaultValue={p.doc.practiceSetId ?? ''} />
          <Input label="รหัสบทถัดไป" name="nextLessonId" defaultValue={p.doc.nextLessonId ?? ''} />
        </fieldset>
      </Card>
      <Card title="เนื้อหา">
        <fieldset disabled={!editable || pending}>
          <TextArea
            label="หัวข้อ (JSON)"
            name="sections"
            rows={18}
            defaultValue={JSON.stringify(p.doc.sections ?? [{ id: 'intro', title: '', blocks: [{ type: 'paragraph', text: '' }] }], null, 2)}
            hint="บล็อก: paragraph, example, formula, table, tip, list ใช้ **ตัวหนา** เพื่อเน้น"
            spellCheck={false}
            inputClassName="font-mono text-xs"
          />
        </fieldset>
      </Card>
      <Card title={`ลองทำ ${LESSON_QUIZ_SIZE} ข้อ`}>
        <fieldset disabled={!editable || pending}>
          <TextArea label="รหัสข้อ บรรทัดละข้อ" name="quiz" rows={6} defaultValue={(p.doc.quiz ?? []).join('\n')} hint={`รหัสจากคลังข้อสอบ ${LESSON_QUIZ_SIZE} ข้อพอดี ฉบับร่างยังไม่ครบได้ แต่เผยแพร่ต้องครบ`} spellCheck={false} />
        </fieldset>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="accent" disabled={!editable || pending} onClick={(e) => submit(e.currentTarget.form!, 'draft')}>
          {pending ? 'กำลังบันทึก…' : 'บันทึกฉบับร่าง'}
        </Button>
        {canPublish && (
          <Button type="button" disabled={pending} onClick={(e) => submit(e.currentTarget.form!, 'published')}>
            เผยแพร่
          </Button>
        )}
        {p.role === 'admin' && p.id != null && (
          <Button
            type="button"
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (!confirm('ลบบทเรียนนี้?')) return
              start(async () => {
                const res = await deleteLesson(p.id!, p.version!)
                if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'ไม่สำเร็จ' })
                router.replace('/lessons')
              })
            }}
          >
            ลบ
          </Button>
        )}
      </div>
    </form>
  )
}
