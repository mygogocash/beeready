import { DEFAULT_SESSIONS, isSessionSetting, type SessionSetting, DEFAULT_PRICING, DEFAULT_PROMO, isPricing, isPromoSetting, type PromoSetting, MAX_PRICE, MAX_SET_MINUTES, OFFICIAL_DATES, type OfficialDate, type Pricing } from '@beeready/shared'

/** The two settings records: the official exam dates, and the real time of each full set. */
export const SETTING_KEYS = ['official-dates', 'full-sets', 'pricing', 'promo', 'sessions'] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

export type FullSetTime = { setId: string; minutes: number; confirmed: boolean }

const DAY = /^\d{4}-\d{2}-\d{2}$/
const validDay = (d: unknown): d is string => typeof d === 'string' && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d)

/** Problems in the official dates (empty when fine). */
export function officialDateProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The official dates must be a list.']
  const problems: string[] = []
  const ids = new Set<string>()
  for (const [i, raw] of value.entries()) {
    const d = raw as Partial<OfficialDate>
    const at = `date ${i + 1}`
    if (!d.id || typeof d.id !== 'string') problems.push(`${at}: missing id`)
    else if (ids.has(d.id)) problems.push(`${at}: id ${d.id} is repeated`)
    else ids.add(d.id)
    if (d.type !== 'apply' && d.type !== 'exam') problems.push(`${at}: type must be apply or exam`)
    if (!validDay(d.day)) problems.push(`${at}: day must be a real date (YYYY-MM-DD)`)
    if (d.until !== undefined && d.until !== '') {
      if (!validDay(d.until)) problems.push(`${at}: until must be a real date (YYYY-MM-DD)`)
      else if (validDay(d.day) && d.until < d.day) problems.push(`${at}: until is before the first day`)
    }
    if (!d.note?.trim()) problems.push(`${at}: missing note`)
    if (typeof d.confirmed !== 'boolean') problems.push(`${at}: confirmed must be yes or no`)
  }
  return problems
}

/** Problems in the full-set times (empty when fine). */
export function fullSetProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The full-set times must be a list.']
  const problems: string[] = []
  const ids = new Set<string>()
  for (const [i, raw] of value.entries()) {
    const t = raw as Partial<FullSetTime>
    const at = `set ${i + 1}`
    if (!t.setId || typeof t.setId !== 'string') problems.push(`${at}: missing set id`)
    else if (ids.has(t.setId)) problems.push(`${at}: ${t.setId} is repeated`)
    else ids.add(t.setId)
    if (!Number.isInteger(t.minutes) || (t.minutes as number) < 1 || (t.minutes as number) > MAX_SET_MINUTES) problems.push(`${at}: minutes must be a whole number from 1 to ${MAX_SET_MINUTES}`)
    if (typeof t.confirmed !== 'boolean') problems.push(`${at}: confirmed must be yes or no`)
  }
  return problems
}

/** Problems in the pass prices (empty when fine). */
export function pricingProblems(value: unknown): string[] {
  if (isPricing(value)) return []
  const p = value as Partial<Pricing> | null
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_PRICE
  const problems: string[] = []
  if (!p || typeof p !== 'object') return ['The prices are missing.']
  for (const [k, label] of [['month', 'Monthly price'], ['year', 'Yearly price'], ['yearList', 'Yearly crossed-out price']] as const) {
    if (!whole(p[k])) problems.push(`${label} must be a whole number of baht from 1 to ${MAX_PRICE}`)
  }
  if (!problems.length) problems.push('The crossed-out yearly price must be at least the yearly price')
  return problems
}

/** Problems in the free-period numbers (empty when fine). */
export function promoProblems(value: unknown): string[] {
  if (isPromoSetting(value)) return []
  const p = (value ?? {}) as Partial<PromoSetting>
  const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  const problems: string[] = []
  if (!whole(p.spots, 0, 1_000_000)) problems.push('Promo spots must be a whole number from 0 to 1,000,000')
  if (!whole(p.days, 1, 3650)) problems.push('Promo days must be a whole number from 1 to 3650')
  if (!whole(p.trialDays, 1, 3650)) problems.push('Trial days must be a whole number from 1 to 3650')
  return problems.length ? problems : ['The free-period numbers are invalid']
}

/** Problems in the sign-in limit (empty when fine). */
export function sessionProblems(value: unknown): string[] {
  return isSessionSetting(value) ? [] : ['Devices at once must be a whole number from 1 to 20']
}

export const settingProblems = (key: unknown, value: unknown) =>
  key === 'official-dates' ? officialDateProblems(value) : key === 'full-sets' ? fullSetProblems(value) : key === 'pricing' ? pricingProblems(value) : key === 'promo' ? promoProblems(value) : key === 'sessions' ? sessionProblems(value) : ['Unknown setting.']

/** What the app uses today (shared constants), for a setting that has no record yet. */
export const defaultSetting = (key: SettingKey): unknown => (key === 'official-dates' ? OFFICIAL_DATES : key === 'pricing' ? DEFAULT_PRICING : key === 'promo' ? DEFAULT_PROMO : key === 'sessions' ? DEFAULT_SESSIONS : [])
