'use client'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition } from 'react'

import { LESSON_QUIZ_SIZE, type LessonDoc, validateLesson } from '@beeready/shared'

import { saveLesson } from '@/studio/actions/content'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Icon } from '@/studio/ui/icons'

export type StoredLesson = { id: number; version: string; lessonId: string; status: 'draft' | 'published'; docVersion: number }
type Check = { ok: boolean; text: string }

/** Reads the file, runs the app's lesson rules, and lists what passed and what must be fixed. */
function checkFile(raw: string, catalog: { id: string; title: string }[]): { doc?: LessonDoc; checks: Check[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { checks: [{ ok: false, text: 'อ่านไฟล์ไม่ได้: ไม่ใช่ JSON ที่ถูกต้อง' }] }
  }
  const doc = (parsed && typeof parsed === 'object' && 'doc' in parsed ? (parsed as { doc: unknown }).doc : parsed) as LessonDoc
  const checks: Check[] = [{ ok: true, text: 'อ่านไฟล์ได้' }]
  const info = catalog.find((l) => l.id === doc?.id)
  checks.push(info ? { ok: true, text: `รหัสบท ${doc.id} ตรงกับบท "${info.title}"` } : { ok: false, text: `ไม่มีบทรหัส ${String(doc?.id ?? '(ว่าง)')} ในโครงสร้างวิชา` })
  const sections = Array.isArray(doc?.sections) ? doc.sections.length : 0
  const quiz = Array.isArray(doc?.quiz) ? doc.quiz.length : 0
  checks.push({ ok: sections > 0, text: `${sections} หัวข้อ` })
  checks.push({ ok: quiz === LESSON_QUIZ_SIZE, text: quiz === LESSON_QUIZ_SIZE ? `ลองทำ ${quiz} ข้อ` : `ลองทำมี ${quiz} ข้อ ต้องมี ${LESSON_QUIZ_SIZE}` })
  const problems = validateLesson(doc)
  for (const p of problems) checks.push({ ok: false, text: p })
  if (!problems.length) checks.push({ ok: true, text: 'ผ่านกฎเดียวกับที่แอปใช้' })
  return { doc, checks }
}

export function LessonImport({ stored, catalog }: { role: string; stored: StoredLesson[]; catalog: { id: string; title: string }[] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [name, setName] = useState('')
  const [result, setResult] = useState<{ doc?: LessonDoc; checks: Check[] } | null>(null)
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)

  const doc = result?.doc
  const ready = !!doc && !!result && result.checks.every((c) => c.ok)
  const current = doc ? stored.find((s) => s.lessonId === doc.id) : undefined
  // Published lessons cannot be overwritten in place; staff must unpublish first.
  const blocked = current?.status === 'published'
  const nextStatus = 'draft'

  async function onFile(file: File | undefined) {
    setMsg(null)
    if (!file) return
    setName(file.name)
    setResult(checkFile(await file.text(), catalog))
  }

  function save() {
    if (!doc || !ready || blocked) return
    start(async () => {
      let res
      try {
        res = await saveLesson({ id: current?.id ?? null, version: current?.version ?? null, lessonId: doc.id, status: nextStatus, doc })
      } catch {
        res = { ok: false as const, error: 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'บันทึกไม่ได้' })
      router.push(`/lessons/${res.data!.id}`)
    })
  }

  return (
    <div className="br-panel grid gap-4">
      <Card title="1 เลือกไฟล์" description="ไฟล์ .json หนึ่งบท รูปแบบเดียวกับ content/kru/lessons">
        <label className="flex cursor-pointer items-center gap-3 rounded-fu-lg border border-dashed border-fu-line bg-fu-sunken px-4 py-5 text-[14px] text-fu-body hover:border-fu-accent">
          <Icon name="upload" size={18} />
          <span>{name || 'กดเพื่อเลือกไฟล์บทเรียน'}</span>
          <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </Card>

      {result && (
        <Card title="2 ตรวจไฟล์">
          <ul className="grid gap-2 text-[14px]">
            {result.checks.map((c, i) => (
              <li key={i} className={c.ok ? 'flex items-center gap-2 text-fu-body' : 'flex items-center gap-2 text-fu-negative'}>
                <Icon name={c.ok ? 'check' : 'x'} size={16} />
                {c.text}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {doc && ready && (
        <Card
          title="3 ดูก่อนบันทึก"
          description={current ? `ฉบับในระบบ ${current.docVersion} · ไฟล์นี้ ${doc.version}` : 'บทใหม่ บันทึกเป็นฉบับร่าง รอผู้ตรวจเผยแพร่'}
        >
          <div className="rounded-fu-lg bg-[#F3EFE9] p-5">
            {doc.kicker && <p className="text-[13px] text-fu-muted">{doc.kicker}</p>}
            <h3 className="text-[20px] font-bold text-fu-ink">{doc.title}</h3>
            <p className="mt-1 text-[14px] text-fu-body">{doc.subtitle}</p>
            <ol className="mt-4 grid gap-1.5 text-[14px] text-fu-body">
              {doc.sections.map((s, i) => (
                <li key={s.id}>
                  <span className="mr-2 font-fu-mono text-fu-faint">{String(i + 1).padStart(2, '0')}</span>
                  {s.title}
                  <span className="ml-2 text-[12px] text-fu-faint">{s.blocks?.length ?? 0} ส่วน</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-[13px] text-fu-muted">ลองทำ: {doc.quiz.join(', ')}</p>
          </div>
          {blocked && <div className="mt-4"><Notice tone="warning">บทนี้เผยแพร่อยู่ ต้องเลิกเผยแพร่ก่อนจึงจะนำเข้าฉบับใหม่ได้</Notice></div>}
        </Card>
      )}

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div className="flex justify-end gap-2">
        <Link href="/lessons"><Button variant="secondary">ยกเลิก</Button></Link>
        <Button className="br-press" disabled={!ready || blocked || pending} onClick={save}>
          {current ? 'แทนฉบับเดิม' : 'นำเข้า'}
        </Button>
      </div>
    </div>
  )
}
