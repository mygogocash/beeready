import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { SettingsForm } from '@/studio/components/settings-form'
import { defaultSetting, type FullSetTime, SETTING_KEYS } from '@/lib/kru-settings'
import { KRU_CATALOG, KRU_PART_A_FULL_MINUTES } from '@beeready/shared'
import { workerAdmin } from '@/lib/worker-admin'
import type { LearningSetting, OfficialDate, Pricing, PromoSetting, SessionSetting } from '@beeready/shared'

export const metadata = { title: 'ตั้งค่าธุรกิจ' }

export default async function SettingsPage() {
  const staff = await requireStaff('admin')
  const [rows, usage] = await Promise.all([
    staff.payload.find({ collection: 'kru-settings', pagination: false, depth: 0, ...as(staff) }),
    workerAdmin(
      process.env as Record<string, string | undefined>,
      'promos/usage',
      (b): b is { taken: Record<string, number> } => !!b && typeof b === 'object' && !!(b as { taken?: unknown }).taken && typeof (b as { taken?: unknown }).taken === 'object',
    ),
  ])
  const byKey = new Map(rows.docs.map((r) => [r.key, r]))
  const get = <T,>(key: (typeof SETTING_KEYS)[number]) => ({ value: (byKey.get(key)?.value ?? defaultSetting(key)) as T, version: byKey.get(key)?.updatedAt ?? null, saved: byKey.has(key) })
  const dates = get<OfficialDate[]>('official-dates')
  const savedSets = get<FullSetTime[]>('full-sets')
  const fullSets = KRU_CATALOG.sets.filter((x) => x.kind === 'full')
  // Not saved yet: start from the catalog's full sets and their built-in minutes, so there is something to edit.
  const sets = savedSets.saved
    ? savedSets
    : { ...savedSets, value: fullSets.map((x) => ({ setId: x.id, minutes: x.minutes ?? KRU_PART_A_FULL_MINUTES, confirmed: Boolean(x.minutesConfirmed) })) }
  const fullTitles = Object.fromEntries(fullSets.map((x) => [x.id, x.title]))
  const pricing = get<Pricing>('pricing')
  const promo = get<PromoSetting>('promo')
  const sessions = get<SessionSetting>('sessions')
  const learning = get<LearningSetting>('learning')
  return (
    <>
      <PageHeader icon="sliders" title="ตั้งค่าธุรกิจ" description="ตัวเลขที่ผู้ใช้เห็น แก้ที่นี่ได้เลยไม่ต้องแก้โค้ด ถ้ายังไม่บันทึก แอปใช้ค่าเริ่มต้น" />
      <SettingsForm canEdit={staff.role === 'admin'} dates={dates} sets={sets} pricing={pricing} promo={promo} sessions={sessions} learning={learning} promoTaken={usage.state === 'ok' ? usage.data.taken : {}} fullTitles={fullTitles} />
    </>
  )
}
