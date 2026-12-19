/**
 * Official dates and full-set times set in the admin. The admin pushes them (PUT
 * /api/admin/kru-settings); the Worker keeps them in D1 and, per isolate, for 30 seconds. Without
 * a row the built-in values in @beeready/shared apply.
 */
import { DEFAULT_SESSIONS, isSessionSetting, type SessionSetting, DEFAULT_PRICING, DEFAULT_PROMO, isPricing, isPromoSetting, type PromoSetting, OFFICIAL_DATES, type KruSetInfo, type OfficialDate, type Pricing, MAX_SET_MINUTES } from '@beeready/shared';

export const SETTING_KEYS = ['official-dates', 'full-sets', 'pricing', 'promo', 'sessions'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export type FullSetTime = { setId: string; minutes: number; confirmed: boolean };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d: unknown): d is string => typeof d === 'string' && DAY.test(d) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** The parsed value, or null when it is not a valid list for the key. */
export function parseSetting(key: string, value: unknown): OfficialDate[] | FullSetTime[] | Pricing | PromoSetting | SessionSetting | null {
  if (key === 'pricing') return isPricing(value) ? value : null;
  if (key === 'promo') return isPromoSetting(value) ? value : null;
  if (key === 'sessions') return isSessionSetting(value) ? value : null;
  if (!Array.isArray(value) || value.length > 100) return null;
  if (key === 'official-dates') {
    const ids = new Set<string>();
    for (const d of value as Partial<OfficialDate>[]) {
      if (!d || typeof d.id !== 'string' || !d.id || ids.has(d.id)) return null;
      ids.add(d.id);
      if ((d.type !== 'apply' && d.type !== 'exam') || !validDay(d.day) || typeof d.note !== 'string' || !d.note.trim() || typeof d.confirmed !== 'boolean') return null;
      if (d.until !== undefined && d.until !== '' && (!validDay(d.until) || d.until < d.day)) return null;
    }
    return value as OfficialDate[];
  }
  if (key === 'full-sets') {
    const ids = new Set<string>();
    for (const t of value as Partial<FullSetTime>[]) {
      if (!t || typeof t.setId !== 'string' || !t.setId || ids.has(t.setId)) return null;
      ids.add(t.setId);
      if (!Number.isInteger(t.minutes) || t.minutes! < 1 || t.minutes! > MAX_SET_MINUTES || typeof t.confirmed !== 'boolean') return null;
    }
    return value as FullSetTime[];
  }
  return null;
}

let dates: OfficialDate[] | null = null;
let fullSets: Map<string, FullSetTime> = new Map();
let pricing: Pricing | null = null;
let promo: PromoSetting | null = null;
let sessions: SessionSetting | null = null;
let loadedAt = 0;
const TTL_MS = 30_000;

/** Reads the settings (at most every 30 s per isolate). A failed read keeps what was loaded. */
export async function loadSettings(db: D1Database, now = Date.now()) {
  if (now - loadedAt < TTL_MS) return;
  try {
    const { results } = await db.prepare(`SELECT key, value FROM kru_setting`).all<{ key: string; value: string }>();
    let nextDates: OfficialDate[] | null = null;
    let nextSets = new Map<string, FullSetTime>();
    let nextPricing: Pricing | null = null;
    let nextPromo: PromoSetting | null = null;
    let nextSessions: SessionSetting | null = null;
    for (const row of results) {
      const parsed = parseSetting(row.key, JSON.parse(row.value));
      if (!parsed) continue;
      if (row.key === 'official-dates') nextDates = parsed as OfficialDate[];
      else if (row.key === 'promo') nextPromo = parsed as PromoSetting;
      else if (row.key === 'sessions') nextSessions = parsed as SessionSetting;
      else if (row.key === 'pricing') nextPricing = parsed as Pricing;
      else nextSets = new Map((parsed as FullSetTime[]).map((t) => [t.setId, t]));
    }
    dates = nextDates;
    fullSets = nextSets;
    pricing = nextPricing;
    promo = nextPromo;
    sessions = nextSessions;
    loadedAt = now;
  } catch {
    loadedAt = now - TTL_MS + 5_000; // try again in 5 s
  }
}

export const forgetSettings = () => {
  loadedAt = 0;
};

/** The free-period numbers saved in the admin, or null (then the Worker's own variables apply). */
export const savedPromo = (): PromoSetting | null => promo;
export { DEFAULT_PROMO };

/** The pass prices set in the admin (the built-in ones until then). */
export const activePricing = (): Pricing => pricing ?? DEFAULT_PRICING;

/** How many devices may be signed in to one account at once (admin setting, built-in 2). */
export const maxDevices = (): number => (sessions ?? DEFAULT_SESSIONS).maxDevices;

export const activeOfficialDates = (): OfficialDate[] => dates ?? OFFICIAL_DATES;

/** A full set's time as set in the admin (the catalog's own for a set with no setting). */
export function withSetting(info: KruSetInfo): KruSetInfo {
  const t = info.kind === 'full' ? fullSets.get(info.id) : undefined;
  return t ? { ...info, minutes: t.minutes, minutesConfirmed: t.confirmed } : info;
}

export async function saveSetting(db: D1Database, key: SettingKey, value: unknown, now = Date.now()) {
  await db
    .prepare(`INSERT INTO kru_setting (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(key, JSON.stringify(value), now)
    .run();
  forgetSettings();
}
