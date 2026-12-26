'use client'
import { Dialog as D } from '@base-ui/react/dialog'
import { useRouter } from 'next/navigation.js'

import type { Insights } from '@/lib/insights'
import { Notice } from '@/studio/components/page'
import { PLAN_TH } from '@/studio/labels'
import { formatDay, formatTHB } from '@/studio/questions'
import { cx } from '@/studio/ui/cx'
import { Icon } from '@/studio/ui/icons'

const METHOD_TH: Record<string, string> = { promptpay: 'พร้อมเพย์', card: 'บัตร' }
const HEAD = ['เริ่มข้อสอบฟรี', 'ทำจบ', 'เปิดหน้าสมัคร']

/** What we did ourselves, kept out of the insight numbers. */
export function InsightTests({ tests, closeHref }: { tests: Insights['tests']; closeHref: string }) {
  const router = useRouter()
  const total = tests.taps + tests.payments.length

  return (
    <D.Root open onOpenChange={(open) => !open && router.push(closeHref, { scroll: false })}>
      <D.Portal>
        <D.Backdrop className="br-scrim fixed inset-0 z-40 bg-fu-scrim" />
        <D.Popup className="br-panel fixed inset-y-2 right-2 z-50 flex w-[min(600px,calc(100vw-16px))] flex-col overflow-hidden rounded-fu-xl border border-fu-line bg-fu-surface text-[14px] shadow-fu-overlay outline-none max-sm:inset-0 max-sm:w-full max-sm:rounded-none max-sm:border-0">
          <header className="flex items-start justify-between gap-3 border-b border-fu-line px-5 py-4">
            <div>
              <D.Title className="text-[20px] font-bold leading-7 text-fu-ink">รายการทดสอบของทีม</D.Title>
              <p className="text-[12px] text-fu-faint">{total.toLocaleString('en-US')} รายการ ไม่รวมในตัวเลขหน้าอินไซต์</p>
            </div>
            <D.Close aria-label="ปิด" className="br-press rounded-fu-md p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink focus-visible:outline-2 focus-visible:outline-fu-series-2">
              <Icon name="x" size={18} />
            </D.Close>
          </header>
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
            <Notice>เวลาทดสอบ ให้เปิด beeready.ing/?ref=br-test ก่อน แท็กที่มีคำว่า test จะมาอยู่ที่นี่เอง ไม่ปนกับตัวเลขจริง</Notice>
            <section>
              <h3 className="mb-2 text-[16px] font-bold text-fu-ink">ลิงก์ที่มีคำว่า test · {tests.taps.toLocaleString('en-US')} ครั้ง</h3>
              {tests.tags.length ? (
                <div className="overflow-hidden rounded-fu-xl border border-fu-line">
                  <table className="w-full text-left text-[14px]">
                    <thead className="bg-fu-sunken text-[12px] text-fu-muted">
                      <tr>
                        <th className="py-2.5 pl-4 pr-1 font-normal">แท็ก</th>
                        {HEAD.map((h, i) => (
                          <th key={h} className={cx('whitespace-nowrap px-1.5 py-2.5 text-right font-normal sm:px-2', i === 2 && 'pr-4')}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tests.tags.map((t) => (
                        <tr key={t.ref} className="border-t border-fu-line">
                          <th scope="row" className="break-all py-2.5 pl-4 pr-1 font-medium text-fu-ink">{t.ref}</th>
                          {[t.freeStart, t.freeDone, t.registerStart].map((v, i) => (
                            <td key={i} className={cx('px-2 py-2.5 text-right text-[16px] tabular-nums', i === 2 && 'pr-4', v ? 'font-bold text-fu-ink' : 'text-fu-faint')}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[14px] text-fu-muted">ไม่มีในช่วงที่เลือก</p>
              )}
            </section>
            <section>
              <h3 className="mb-2 text-[16px] font-bold text-fu-ink">การจ่ายเงิน · {tests.payments.length} รายการ</h3>
              {tests.payments.length ? (
                <ul className="overflow-hidden rounded-fu-xl border border-fu-line [&>li+li]:border-t [&>li+li]:border-fu-line">
                  {tests.payments.map((p, i) => (
                    <li key={i} className="px-4 py-3">
                      <b className="block text-[14px] font-medium text-fu-ink">{PLAN_TH[p.plan] ?? p.plan} {formatTHB(p.amount)}</b>
                      <span className="text-[12px] text-fu-faint">{[formatDay(p.at), p.method && (METHOD_TH[p.method] ?? p.method), 'ทดสอบจ่ายเงินจริง'].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[14px] text-fu-muted">ไม่มีในช่วงที่เลือก</p>
              )}
            </section>
          </div>
        </D.Popup>
      </D.Portal>
    </D.Root>
  )
}
