import {
  DEFAULT_LEARNING,
  DEFAULT_PRICING,
  DEFAULT_PROMO,
  DEFAULT_SESSIONS,
  DEFAULT_SET_RULES,
  isSetRules,
  type LearningSetting,
  MAX_PRICE,
  MAX_SET_MINUTES,
  OFFICIAL_DATES,
  type OfficialDate,
  type Pricing,
  type PromoSetting,
  type SessionSetting,
  isDayKey,
  isLearningSetting,
  isPricing,
  isPromoSetting,
  isSafeHttpsUrl,
  isSessionSetting,
} from '@beeready/shared'

/** The settings records stored in `kru-settings`. */
export const SETTING_KEYS = ['official-dates', 'full-sets', 'pricing', 'promo', 'sessions', 'learning', 'set-rules'] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

/** Stable numeric write-lock ID per setting key (works before the row exists). */
export const settingLockId = (key: unknown): number => {
  const idx = SETTING_KEYS.indexOf(key as SettingKey)
  return idx >= 0 ? idx + 1 : 0
}

export type FullSetTime = { setId: string; minutes: number; confirmed: boolean }

const MAX_SETTING_ITEMS = 100

/** Problems in the official dates (empty when fine). */
export function officialDateProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The official dates must be a list.']
  if (value.length > MAX_SETTING_ITEMS) return [`At most ${MAX_SETTING_ITEMS} official dates are allowed.`]
  const problems: string[] = []
  const ids = new Set<string>()
  for (const [i, raw] of value.entries()) {
    const at = `date ${i + 1}`
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`${at}: must be an object`)
      continue
    }
    const d = raw as Partial<OfficialDate>
    if (!d.id || typeof d.id !== 'string') problems.push(`${at}: missing id`)
    else if (ids.has(d.id)) problems.push(`${at}: id ${d.id} is repeated`)
    else ids.add(d.id)
    if (d.type !== 'apply' && d.type !== 'exam') problems.push(`${at}: type must be apply or exam`)
    if (!isDayKey(d.day)) problems.push(`${at}: day must be a real date (YYYY-MM-DD)`)
    if (d.until !== undefined && d.until !== '') {
      if (!isDayKey(d.until)) problems.push(`${at}: until must be a real date (YYYY-MM-DD)`)
      else if (isDayKey(d.day) && d.until < d.day) problems.push(`${at}: until is before the first day`)
    }
    if (typeof d.note !== 'string' || !d.note.trim()) problems.push(`${at}: missing note`)
    if (typeof d.confirmed !== 'boolean') problems.push(`${at}: confirmed must be yes or no`)
    if (d.source !== undefined && d.source !== '' && !isSafeHttpsUrl(d.source)) {
      problems.push(`${at}: source must be an https URL`)
    }
  }
  return problems
}

/** Problems in the full-set times (empty when fine). */
export function fullSetProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The full-set times must be a list.']
  if (value.length > MAX_SETTING_ITEMS) return [`At most ${MAX_SETTING_ITEMS} full-set times are allowed.`]
  const problems: string[] = []
  const ids = new Set<string>()
  for (const [i, raw] of value.entries()) {
    const at = `set ${i + 1}`
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      problems.push(`${at}: must be an object`)
      continue
    }
    const t = raw as Partial<FullSetTime>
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
  const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 10 && (n as number) <= MAX_PRICE
  const problems: string[] = []
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['The prices are missing.']
  for (const [k, label] of [['month', 'Monthly price'], ['year', 'Yearly price'], ['yearList', 'Yearly crossed-out price']] as const) {
    if (!whole(p[k])) problems.push(`${label} must be a whole number of baht from 10 to ${MAX_PRICE}`)
  }
  if (!problems.length) problems.push('The crossed-out yearly price must be at least the yearly price')
  return problems
}

/** Problems in the free-period numbers (empty when fine). */
export function promoProblems(value: unknown): string[] {
  if (isPromoSetting(value)) return []
  const p = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Partial<PromoSetting>
  const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  const problems: string[] = []
  if (!whole(p.spots, 0, 1_000_000)) problems.push('Promo spots must be a whole number from 0 to 1,000,000')
  if (!whole(p.days, 1, 3650)) problems.push('Promo days must be a whole number from 1 to 3650')
  if (!whole(p.trialDays, 1, 3650)) problems.push('Trial days must be a whole number from 1 to 3650')
  if (p.promos !== undefined) problems.push('Each promo needs a name, dates, spots and days, and promo periods must not overlap')
  return problems.length ? problems : ['The free-period numbers are invalid']
}

/** Problems in the sign-in device limit (empty when fine). */
export function sessionProblems(value: unknown): string[] {
  if (isSessionSetting(value)) return []
  const p = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Partial<SessionSetting>
  if (!Number.isInteger(p.maxDevices) || (p.maxDevices as number) < 1 || (p.maxDevices as number) > 20) {
    return ['Max devices must be a whole number from 1 to 20']
  }
  return ['The sign-in limit is invalid']
}

/** Problems in the learning plan and per-subject pass lines (empty when fine). */
export function learningProblems(value: unknown): string[] {
  if (isLearningSetting(value)) return []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['The learning settings must be an object']
  const p = value as Partial<LearningSetting>
  const problems: string[] = []
  if (!Number.isInteger(p.dailyPlanSize) || (p.dailyPlanSize as number) < 1 || (p.dailyPlanSize as number) > 50) {
    problems.push('Daily plan size must be a whole number from 1 to 50')
  }
  const sp = p.subjectPassPct
  if (!sp || typeof sp !== 'object' || Array.isArray(sp)) {
    problems.push('Per-subject pass lines must be an object')
  } else {
    const entries = Object.entries(sp)
    if (entries.length > 50) problems.push('At most 50 subject pass lines are allowed')
    for (const [k, v] of entries) {
      if (!/^[a-z0-9-]+$/.test(k)) problems.push(`Subject id "${k}" is invalid`)
      if (!Number.isInteger(v) || v < 1 || v > 100) problems.push(`Pass line for ${k} must be a whole number from 1 to 100`)
    }
  }
  return problems.length ? problems : ['The learning settings are invalid']
}

export const settingProblems = (key: unknown, value: unknown) =>
  key === 'official-dates'
    ? officialDateProblems(value)
    : key === 'full-sets'
      ? fullSetProblems(value)
      : key === 'pricing'
        ? pricingProblems(value)
        : key === 'promo'
          ? promoProblems(value)
          : key === 'sessions'
            ? sessionProblems(value)
            : key === 'learning'
              ? learningProblems(value)
              : key === 'set-rules'
                ? isSetRules(value)
                  ? []
                  : ['Set rules: subject counts, minutes and the difficulty mix (adding up to 100%) must be whole numbers in range']
                : ['Unknown setting.']

/** What the app uses today (shared constants), for a setting that has no record yet. */
export const defaultSetting = (key: SettingKey): unknown =>
  key === 'official-dates'
    ? OFFICIAL_DATES
    : key === 'pricing'
      ? DEFAULT_PRICING
      : key === 'promo'
        ? DEFAULT_PROMO
        : key === 'sessions'
          ? DEFAULT_SESSIONS
          : key === 'learning'
            ? DEFAULT_LEARNING
            : key === 'set-rules'
              ? DEFAULT_SET_RULES
              : []
