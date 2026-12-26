'use client'
import { useState } from 'react'

import { LINK_CHANNELS, LINK_PAGES, type LinkChannel, type LinkPage, taggedLink } from '@/lib/insights'
import { Button } from '@/studio/ui/button'
import { cx } from '@/studio/ui/cx'
import { Dialog } from '@/studio/ui/dialog'
import { Icon } from '@/studio/ui/icons'

function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[14px] font-medium text-fu-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            aria-pressed={o.key === value}
            onClick={() => onChange(o.key)}
            className={cx(
              'br-press inline-flex h-11 items-center rounded-fu-md border px-3.5 text-[14px] text-fu-ink focus-visible:outline-2 focus-visible:outline-fu-series-2 sm:h-9',
              o.key === value ? 'border-(--fu-sel-line) bg-fu-selected font-bold' : 'border-fu-line-strong bg-fu-surface hover:bg-fu-hover',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** Makes a link with a tag, so the insight page can say which post brought people. */
export function InsightLink({ className }: { className?: string }) {
  const [channel, setChannel] = useState<LinkChannel>('fb')
  const [page, setPage] = useState<LinkPage>('/free')
  const [name, setName] = useState('')
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  const link = taggedLink(channel, page, name)

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
  }
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    setCopied(null)
    set(v)
  }

  return (
    <Dialog
      width={560}
      fullOnPhone
      title="สร้างลิงก์ติดตาม"
      description="เอาไปใส่ในโพสต์ แล้วจะเห็นว่าโพสต์นั้นพาคนมากี่ครั้ง"
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setCopied(null)
      }}
      trigger={
        <Button className={className} leading={<Icon name="link" size={16} />}>
          สร้างลิงก์ติดตาม
        </Button>
      }
      footer={
        <>
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setOpen(false)}>
            ปิด
          </Button>
          <Button className="h-11 w-full sm:h-9 sm:w-auto" disabled={!link} onClick={copy} leading={<Icon name={copied === 'yes' ? 'check' : 'copy'} size={16} />}>
            {copied === 'yes' ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
          </Button>
        </>
      }
    >
      <Chips label="ลงที่ไหน" options={LINK_CHANNELS} value={channel} onChange={change(setChannel)} />
      <Chips label="กดแล้วไปหน้าไหน" options={LINK_PAGES.map((p) => ({ key: p.path, label: p.label }))} value={page} onChange={change(setPage)} />
      <label className="block">
        <span className="mb-1.5 block text-[14px] font-medium text-fu-ink">ชื่อโพสต์</span>
        <input
          value={name}
          onChange={(e) => change(setName)(e.target.value)}
          placeholder="new-year"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          className="h-11 w-full rounded-fu-md border border-fu-line-strong bg-fu-surface px-3 text-[16px] text-fu-ink outline-none placeholder:text-fu-faint focus:border-fu-series-2 sm:h-9 sm:text-[14px]"
        />
        <span className="mt-1.5 block text-[12px] leading-4 text-fu-faint">ใช้ a-z ตัวเลข และขีดกลาง ตั้งให้จำได้ว่าเป็นโพสต์ไหน</span>
      </label>
      <div className="rounded-fu-lg border border-[#ecdfd6] bg-[#fcf8f6] px-3.5 py-3" aria-live="polite">
        <div className="text-[12px] leading-4 text-fu-muted">ลิงก์ของคุณ</div>
        {link ? <b className="block select-all break-all text-[16px] font-bold leading-6 text-fu-ink">{link}</b> : <span className="block text-[14px] leading-6 text-fu-muted">ใส่ชื่อโพสต์ก่อน</span>}
      </div>
      {copied === 'failed' && <p role="alert" className="text-[14px] text-fu-negative-text">คัดลอกไม่ได้ กดค้างที่ลิงก์แล้วเลือกคัดลอก</p>}
      <p className="text-[12px] leading-4 text-fu-faint">ถ้าคนหนึ่งกดหลายลิงก์ ระบบนับให้ลิงก์แรก ส่วนเพจ Facebook ใส่ลิงก์ได้ 8 โพสต์ต่อเดือน</p>
    </Dialog>
  )
}
