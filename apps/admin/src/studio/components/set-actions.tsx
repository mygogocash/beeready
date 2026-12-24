'use client'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useEffect, useState, useTransition } from 'react'

import { saveSet } from '@/studio/actions/content'
import { Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Dialog } from '@/studio/ui/dialog'

type Group = { title: string; items: { id: string; n: number; reported: boolean }[] }
type Candidate = { id: string; prompt: string; topic: string; sameTopic: boolean }

/** The sticky "ไปที่ข้อ" frame: jump grid by subject (picked = cocoa, reported = red) and every set action. */
export function SetActions({
  setDoc,
  setId,
  title,
  ids,
  groups,
  picked,
  candidates,
  canWrite,
  canRetire,
}: {
  /** The admin's copy of the set; null = a set from the app's bank only (view, no edits here). */
  setDoc: { id: number; version: string; status?: 'draft' | 'published'; questionIds?: string[] } | null
  setId: string
  title: string
  ids: string[]
  groups: Group[]
  picked: { id: string; n: number; editId: number | null } | null
  candidates: Candidate[]
  canWrite: boolean
  canRetire: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const [swap, setSwap] = useState(false)
  const [choice, setChoice] = useState<string | null>(null)
  const [retire, setRetire] = useState(false)
  const [version, setVersion] = useState<string | null>(setDoc?.version ?? null)
  useEffect(() => {
    if (setDoc?.version) setVersion((cur) => (!cur || setDoc.version > cur ? setDoc.version : cur))
  }, [setDoc?.version])
  const isPublished = setDoc?.status === 'published'

  const save = (questionIds: string[], status: 'published' | 'draft', done: string, then?: () => void) =>
    start(async () => {
      if (!setDoc) return
      let r
      try {
        r = await saveSet({ id: setDoc.id, version: version ?? setDoc.version, setId, title, status, questionIds })
      } catch {
        r = { ok: false as const, error: 'ส่งไม่ถึงระบบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', data: undefined }
      }
      if (!r.ok) return setMsg({ tone: 'negative', text: r.error ?? 'บันทึกไม่ได้' })
      if (r.data?.version) setVersion(r.data.version)
      setMsg({ tone: 'positive', text: done })
      then?.()
      router.refresh()
    })

  return (
    <aside className="sticky top-4 rounded-fu-xl border border-fu-line bg-fu-surface px-5 py-4">
      <h2 className="text-[16px] font-bold text-fu-ink">ไปที่ข้อ</h2>
      <p className="text-[12px] text-fu-muted">กดเลขเพื่อเลือกข้อ · สีแดง = มีคนแจ้งปัญหา</p>
      <div className="mt-3 flex flex-col gap-3">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="mb-1.5 text-[13px] font-medium text-fu-ink">{g.title}</div>
            <div className="grid grid-cols-6 gap-1.5">
              {g.items.map((x) => (
                <Link
                  key={x.id}
                  href={`/questions/sets/${setId}?pick=${x.id}#q-${x.id}`}
                  scroll={false}
                  className={`br-press grid h-8 place-items-center rounded-fu-md text-[13px] font-medium tabular-nums ${
                    picked?.id === x.id ? 'bg-fu-accent text-white' : x.reported ? 'bg-fu-negative-soft text-fu-negative-text' : 'bg-fu-sunken text-fu-ink hover:bg-fu-hover'
                  }`}
                >
                  {String(x.n).padStart(2, '0')}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
      {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <div className="mt-4 flex flex-col gap-2 border-t border-fu-line pt-4">
        <div className="text-[13px] text-fu-muted">{picked ? `ข้อที่เลือก: ${String(picked.n).padStart(2, '0')} · ${picked.id}` : 'ยังไม่ได้เลือกข้อ'}</div>
        {picked?.editId != null && canWrite ? (
          <Link href={`/questions/${picked.editId}`} className="br-press inline-flex h-9 items-center justify-center rounded-fu-md border border-fu-line-strong px-3.5 text-[14px] font-medium text-fu-ink hover:bg-fu-hover">แก้ข้อนี้</Link>
        ) : (
          <Button variant="secondary" disabled>แก้ข้อนี้</Button>
        )}
        {setDoc ? (
          <>
            <Button variant="secondary" disabled={!picked || !canWrite || isPublished || pending} onClick={() => (setChoice(null), setSwap(true))}>สลับข้อนี้</Button>
            {isPublished && canWrite && <p className="text-[12px] text-fu-muted">ชุดนี้เผยแพร่อยู่ ต้องปลดชุดนี้ก่อนจึงจะสลับข้อได้</p>}
            <Button variant="danger" disabled={!canRetire || pending} onClick={() => setRetire(true)}>ปลดชุดนี้</Button>
          </>
        ) : (
          <p className="text-[12px] text-fu-muted">ชุดนี้มาจากคลังในแอป สลับข้อและปลดชุดทำได้ตอนอัปโหลดคลังรอบถัดไป</p>
        )}
      </div>

      <Dialog
        open={swap}
        onOpenChange={setSwap}
        width={640}
        title={picked ? `สลับข้อ ${String(picked.n).padStart(2, '0')}` : 'สลับข้อ'}
        description="เลือกข้อจากคลังในวิชาเดียวกันที่ยังไม่อยู่ในชุดนี้ ข้อในบทเดียวกันอยู่บนสุด"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSwap(false)}>ยกเลิก</Button>
            <Button
              variant="accent"
              disabled={!choice || isPublished || pending}
              onClick={() => {
                if (isPublished) return setMsg({ tone: 'negative', text: 'ชุดนี้เผยแพร่อยู่ ต้องปลดชุดนี้ก่อนจึงจะสลับข้อได้' })
                if (picked && choice) save(ids.map((x) => (x === picked.id ? choice : x)), 'draft', `สลับข้อ ${picked.id} เป็น ${choice} แล้ว`, () => (setSwap(false), router.push(`/questions/sets/${setId}?pick=${choice}#q-${choice}`)))
              }}
            >
              สลับข้อ
            </Button>
          </>
        }
      >
        {!candidates.length ? (
          <p className="text-fu-muted">ยังไม่มีข้อในวิชานี้ที่อยู่นอกชุด</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {candidates.map((c) => (
              <li key={c.id}>
                <label className={`flex cursor-pointer gap-3 rounded-fu-lg border px-4 py-2.5 ${choice === c.id ? 'border-fu-series-2 bg-fu-selected' : 'border-fu-line hover:bg-fu-hover'}`}>
                  <input type="radio" name="swap" checked={choice === c.id} onChange={() => setChoice(c.id)} className="mt-1 accent-[var(--fu-accent)]" />
                  <span className="min-w-0">
                    <span className="block text-[12px] text-fu-muted"><span className="font-fu-mono">{c.id}</span> · {c.topic}</span>
                    <span className="block text-fu-ink">{c.prompt}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </Dialog>

      <Dialog
        open={retire}
        onOpenChange={setRetire}
        title="ปลดชุดนี้"
        description="ผู้เรียนจะไม่เห็นชุดนี้ในแอปหลังส่งออกครั้งถัดไป ผลที่ทำไปแล้วยังอยู่ เปิดกลับได้ที่หน้าชุดเดิม"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRetire(false)}>ยกเลิก</Button>
            <Button variant="danger" disabled={pending} onClick={() => save(setDoc?.questionIds ?? ids, 'draft', 'ปลดชุดแล้ว', () => (setRetire(false), router.push('/questions')))}>ปลดชุด</Button>
          </>
        }
      >
        <p className="text-fu-body">{title} · {ids.length} ข้อ</p>
      </Dialog>
    </aside>
  )
}
