'use client'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition } from 'react'

import type { OfficialDate, Pricing, PromoSetting, SessionSetting } from '@beeready/shared'

import type { FullSetTime } from '@/lib/kru-settings'
import { saveSetting } from '@/studio/actions/content'
import { Card, Notice } from '@/studio/components/page'
import { Button } from '@/studio/ui/button'
import { Input } from '@/studio/ui/input'

type Block<T> = { value: T[]; version: string | null; saved: boolean }

/** The official dates and full-set times: one card each, saved on its own. */
export function SettingsForm({ canEdit, dates, sets, pricing, promo, sessions }: { canEdit: boolean; dates: Block<OfficialDate>; sets: Block<FullSetTime>; pricing: { value: Pricing; version: string | null; saved: boolean }; promo: { value: PromoSetting; version: string | null; saved: boolean }; sessions: { value: SessionSetting; version: string | null; saved: boolean } }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<{ tone: 'negative' | 'positive'; text: string } | null>(null)
  const [d, setD] = useState(dates.value)
  const [s, setS] = useState(sets.value)
  const [pr, setPr] = useState(pricing.value)
  const [fp, setFp] = useState(promo.value)
  const [ss, setSs] = useState(sessions.value)

  function save(key: 'official-dates' | 'full-sets' | 'pricing' | 'promo' | 'sessions', version: string | null, value: unknown, label: string) {
    setMsg(null)
    start(async () => {
      let res
      try {
        res = await saveSetting(key, version, value)
      } catch {
        res = { ok: false as const, error: 'The request did not reach the server. Check your connection and try again.', data: undefined }
      }
      if (!res.ok) return setMsg({ tone: 'negative', text: res.error ?? 'Failed.' })
      const pushed = 'pushed' in res ? res.pushed : null
      if (pushed?.state === 'error') return setMsg({ tone: 'negative', text: `${label} saved here, but the app did not get it (${pushed.message}). Save again to retry.` })
      setMsg({ tone: 'positive', text: pushed?.state === 'sent' ? `${label} saved and sent to the app.` : `${label} saved. The app is not connected, so learners still see the built-in values.` })
      router.refresh()
    })
  }

  const patchD = (i: number, p: Partial<OfficialDate>) => setD((rows) => rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const patchS = (i: number, p: Partial<FullSetTime>) => setS((rows) => rows.map((r, j) => (j === i ? { ...r, ...p } : r)))

  return (
    <div className="grid max-w-4xl gap-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!canEdit && <Notice tone="warning">Only an admin can change these settings.</Notice>}
      <Card title="Official dates" action={!dates.saved && <span className="text-xs text-fu-muted">Not saved yet: showing the app&apos;s built-in dates</span>}>
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          {d.map((row, i) => (
            <div key={i} className="grid gap-2 rounded-fu-sm border border-fu-line p-3 sm:grid-cols-6">
              <Input label="Id" value={row.id} onChange={(e) => patchD(i, { id: e.target.value })} />
              <label className="flex flex-col gap-1.5 text-[13px] font-medium text-fu-ink">
                Type
                <select className="h-9 rounded-fu-sm border border-fu-line-strong bg-fu-surface px-2" value={row.type} onChange={(e) => patchD(i, { type: e.target.value as OfficialDate['type'] })}>
                  <option value="apply">Application</option>
                  <option value="exam">Exam</option>
                </select>
              </label>
              <Input label="First day" type="date" value={row.day} onChange={(e) => patchD(i, { day: e.target.value })} />
              <Input label="Last day" type="date" value={row.until ?? ''} onChange={(e) => patchD(i, { until: e.target.value || undefined })} />
              <Input label="Note" className="sm:col-span-2" value={row.note} onChange={(e) => patchD(i, { note: e.target.value })} />
              <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={row.confirmed} onChange={(e) => patchD(i, { confirmed: e.target.checked })} /> Confirmed from the announcement</label>
              <Input label="Source" className="sm:col-span-4" value={row.source ?? ''} onChange={(e) => patchD(i, { source: e.target.value || undefined })} />
              <div className="flex items-end justify-end"><Button type="button" variant="ghost" onClick={() => setD((rows) => rows.filter((_, j) => j !== i))}>Remove</Button></div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setD((rows) => [...rows, { id: '', type: 'exam', day: '', note: '', confirmed: false }])}>Add a date</Button>
            <Button type="button" variant="accent" disabled={!canEdit || pending} onClick={() => save('official-dates', dates.version, d, 'Official dates')}>{pending ? 'Saving…' : 'Save dates'}</Button>
          </div>
        </fieldset>
      </Card>
      <Card title="Full-set times" action={!sets.saved && <span className="text-xs text-fu-muted">Not saved yet</span>}>
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          {s.map((row, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-4">
              <Input label="Set id" value={row.setId} onChange={(e) => patchS(i, { setId: e.target.value })} />
              <Input label="Minutes" type="number" min={1} value={row.minutes || ''} onChange={(e) => patchS(i, { minutes: Number(e.target.value) })} />
              <label className="flex h-9 items-center gap-2 text-[13px]"><input type="checkbox" checked={row.confirmed} onChange={(e) => patchS(i, { confirmed: e.target.checked })} /> Confirmed</label>
              <Button type="button" variant="ghost" onClick={() => setS((rows) => rows.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setS((rows) => [...rows, { setId: '', minutes: 180, confirmed: false }])}>Add a set</Button>
            <Button type="button" variant="accent" disabled={!canEdit || pending} onClick={() => save('full-sets', sets.version, s, 'Full-set times')}>{pending ? 'Saving…' : 'Save times'}</Button>
          </div>
        </fieldset>
      </Card>
      <Card title="Pass prices (baht)" action={!pricing.saved && <span className="text-xs text-fu-muted">Not saved yet: showing the built-in prices</span>}>
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input label="Monthly price" type="number" min={1} value={pr.month || ''} onChange={(e) => setPr((p) => ({ ...p, month: Number(e.target.value) }))} />
            <Input label="Yearly price" type="number" min={1} value={pr.year || ''} onChange={(e) => setPr((p) => ({ ...p, year: Number(e.target.value) }))} />
            <Input label="Yearly crossed-out price" type="number" min={1} value={pr.yearList || ''} onChange={(e) => setPr((p) => ({ ...p, yearList: Number(e.target.value) }))} />
          </div>
          <p className="text-xs text-fu-muted">New checkouts use these prices within about 30 seconds of saving. Passes already bought keep what was paid.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="accent" disabled={!canEdit || pending} onClick={() => save('pricing', pricing.version, pr, 'Prices')}>{pending ? 'Saving…' : 'Save prices'}</Button>
          </div>
        </fieldset>
      </Card>
      <Card title="Free periods" action={!promo.saved && <span className="text-xs text-fu-muted">Not saved yet: showing the built-in numbers</span>}>
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input label="Launch promo spots (first N sign-ups)" type="number" min={0} value={fp.spots} onChange={(e) => setFp((p) => ({ ...p, spots: Number(e.target.value) }))} />
            <Input label="Promo free days" type="number" min={1} value={fp.days || ''} onChange={(e) => setFp((p) => ({ ...p, days: Number(e.target.value) }))} />
            <Input label="Trial days after the spots are gone" type="number" min={1} value={fp.trialDays || ''} onChange={(e) => setFp((p) => ({ ...p, trialDays: Number(e.target.value) }))} />
          </div>
          <p className="text-xs text-fu-muted">Applies to new sign-ups within about 30 seconds. People who already have a free period keep theirs. Page copy that says a number of days is written by hand and is not changed here.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="accent" disabled={!canEdit || pending} onClick={() => save('promo', promo.version, fp, 'Free periods')}>{pending ? 'Saving…' : 'Save free periods'}</Button>
          </div>
        </fieldset>
      </Card>
      <Card title="Sign-in limit" action={!sessions.saved && <span className="text-xs text-fu-muted">Not saved yet: showing the built-in number</span>}>
        <fieldset disabled={!canEdit || pending} className="grid gap-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input label="Devices signed in at once (per account)" type="number" min={1} max={20} value={ss.maxDevices || ''} onChange={(e) => setSs({ maxDevices: Number(e.target.value) })} />
          </div>
          <p className="text-xs text-fu-muted">When one more device signs in, the oldest device is signed out. Takes effect within about 30 seconds; people already signed in are not cut until their next sign-in.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="accent" disabled={!canEdit || pending} onClick={() => save('sessions', sessions.version, ss, 'Sign-in limit')}>{pending ? 'Saving…' : 'Save sign-in limit'}</Button>
          </div>
        </fieldset>
      </Card>
    </div>
  )
}
