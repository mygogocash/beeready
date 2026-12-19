import { as, requireStaff } from '@/studio/server'
import { PageHeader } from '@/studio/components/page'
import { SettingsForm } from '@/studio/components/settings-form'
import { defaultSetting, type FullSetTime, SETTING_KEYS } from '@/lib/kru-settings'
import type { LearningSetting, OfficialDate, Pricing, PromoSetting, SessionSetting } from '@beeready/shared'

export const metadata = { title: 'Exam settings' }

export default async function SettingsPage() {
  const staff = await requireStaff()
  const rows = await staff.payload.find({ collection: 'kru-settings', pagination: false, depth: 0, ...as(staff) })
  const byKey = new Map(rows.docs.map((r) => [r.key, r]))
  const get = <T,>(key: (typeof SETTING_KEYS)[number]) => ({ value: (byKey.get(key)?.value ?? defaultSetting(key)) as T, version: byKey.get(key)?.updatedAt ?? null, saved: byKey.has(key) })
  const dates = get<OfficialDate[]>('official-dates')
  const sets = get<FullSetTime[]>('full-sets')
  const pricing = get<Pricing>('pricing')
  const promo = get<PromoSetting>('promo')
  const sessions = get<SessionSetting>('sessions')
  const learning = get<LearningSetting>('learning')
  return (
    <>
      <PageHeader title="Exam settings" description="The official dates, full-set times, pass prices, free periods, sign-in limit, and learning settings." />
      <SettingsForm canEdit={staff.role === 'admin'} dates={dates} sets={sets} pricing={pricing} promo={promo} sessions={sessions} learning={learning} />
    </>
  )
}
