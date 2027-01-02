/**
 * Official dates and full-set times set in the admin. The admin pushes them (PUT
 * /api/admin/kru-settings); the Worker keeps them in D1 and, per isolate, for 30 seconds. Without
 * a row the built-in values in @beeready/shared apply.
 */
import {
  DEFAULT_LEARNING,
  DEFAULT_PRICING,
  DEFAULT_PROMO,
  DEFAULT_SESSIONS,
  MAX_SET_MINUTES,
  OFFICIAL_DATES,
  isDayKey,
  isLearningSetting,
  isPricing,
  isPromoSetting,
  isSafeHttpsUrl,
  isSessionSetting,
  type KruSetInfo,
  type LearningSetting,
  type OfficialDate,
  type Pricing,
  type PromoSetting,
  type SessionSetting,
  type SetRules,
  isSetRules,
} from '@beeready/shared';

export const SETTING_KEYS = ['official-dates', 'full-sets', 'pricing', 'promo', 'sessions', 'learning', 'set-rules'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export type FullSetTime = { setId: string; minutes: number; confirmed: boolean };

/** The parsed value, or null when it is not a valid value for the key. */
export function parseSetting(
  key: string,
  value: unknown,
): OfficialDate[] | FullSetTime[] | Pricing | PromoSetting | SessionSetting | LearningSetting | SetRules | null {
  if (key === 'set-rules') return isSetRules(value) ? value : null;
  if (key === 'pricing') return isPricing(value) ? value : null;
  if (key === 'promo') return isPromoSetting(value) ? value : null;
  if (key === 'sessions') return isSessionSetting(value) ? value : null;
  if (key === 'learning') return isLearningSetting(value) ? value : null;
  if (!Array.isArray(value) || value.length > 100) return null;
  if (key === 'official-dates') {
    const ids = new Set<string>();
    for (const d of value as Partial<OfficialDate>[]) {
      if (!d || typeof d.id !== 'string' || !d.id || ids.has(d.id)) return null;
      ids.add(d.id);
      if ((d.type !== 'apply' && d.type !== 'exam') || !isDayKey(d.day) || typeof d.note !== 'string' || !d.note.trim() || typeof d.confirmed !== 'boolean') return null;
      if (d.until !== undefined && d.until !== '' && (!isDayKey(d.until) || d.until < d.day)) return null;
      if (d.source !== undefined && d.source !== '' && !isSafeHttpsUrl(d.source)) return null;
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

interface SettingsSnapshot {
  readonly dates: readonly OfficialDate[] | null;
  readonly fullSets: ReadonlyMap<string, FullSetTime>;
  readonly pricing: Pricing | null;
  readonly promo: PromoSetting | null;
  readonly sessions: SessionSetting | null;
  readonly learning: LearningSetting | null;
}

const EMPTY_SNAPSHOT: SettingsSnapshot = Object.freeze({
  dates: null,
  fullSets: new Map<string, FullSetTime>(),
  pricing: null,
  promo: null,
  sessions: null,
  learning: null,
});

let snapshot: SettingsSnapshot = EMPTY_SNAPSHOT;
let loadedAt = 0;
let settingsGen = 0;
let settingsRev = 0;
const TTL_MS = 30_000;

/**
 * Reads the settings (at most every 30 s per isolate). A failed read keeps what was loaded.
 * Never coalesce in-flight D1 promises at module scope: Cloudflare Workers reject awaiting
 * another request's I/O context ("Cannot perform I/O on behalf of a different request").
 */
export async function loadSettings(db: D1Database, now = Date.now()) {
  if (now - loadedAt < TTL_MS) return;
  const gen = settingsGen;
  try {
    const { results } = await db.prepare(`SELECT key, value FROM kru_setting`).all<{ key: string; value: string }>();
    let nextDates: OfficialDate[] | null = null;
    let nextSets = new Map<string, FullSetTime>();
    let nextPricing: Pricing | null = null;
    let nextPromo: PromoSetting | null = null;
    let nextSessions: SessionSetting | null = null;
    let nextLearning: LearningSetting | null = null;
    for (const row of results) {
      let raw: unknown;
      try {
        raw = JSON.parse(row.value);
      } catch {
        continue;
      }
      const parsed = parseSetting(row.key, raw);
      if (!parsed) continue;
      if (row.key === 'official-dates') nextDates = parsed as OfficialDate[];
      else if (row.key === 'promo') nextPromo = parsed as PromoSetting;
      else if (row.key === 'sessions') nextSessions = parsed as SessionSetting;
      else if (row.key === 'learning') nextLearning = parsed as LearningSetting;
      else if (row.key === 'pricing') nextPricing = parsed as Pricing;
      else if (row.key === 'full-sets') nextSets = new Map((parsed as FullSetTime[]).map((t) => [t.setId, t]));
    }
    if (gen === settingsGen) {
      snapshot = Object.freeze({
        dates: nextDates,
        fullSets: nextSets,
        pricing: nextPricing,
        promo: nextPromo,
        sessions: nextSessions,
        learning: nextLearning,
      });
      loadedAt = now;
      settingsRev++;
    }
  } catch {
    if (gen === settingsGen) loadedAt = now - TTL_MS + 5_000; // try again in 5 s
  }
}

export const forgetSettings = () => {
  settingsGen++;
  settingsRev++;
  loadedAt = 0;
};

/** Monotonic generation incremented on every settings snapshot reload or invalidation (for cache/ETag keys). */
export const getSettingsGen = (): number => settingsRev;

/** The free-period numbers saved in the admin, or null (then the Worker's own variables apply). */
export const savedPromo = (): PromoSetting | null => snapshot.promo;
export { DEFAULT_PROMO, DEFAULT_SESSIONS, DEFAULT_LEARNING };

/** The pass prices set in the admin (the built-in ones until then). */
export const activePricing = (): Pricing => snapshot.pricing ?? DEFAULT_PRICING;

/** How many devices may be signed in to one account at once (admin setting, built-in 2). */
export const maxDevices = (): number => (snapshot.sessions ?? DEFAULT_SESSIONS).maxDevices;

/** Daily practice size and per-subject pass thresholds set in the admin (built-in defaults until then). */
export const activeLearning = (): LearningSetting => snapshot.learning ?? DEFAULT_LEARNING;

/**
 * Only dates the team has confirmed from an official announcement (L, 2026-12-22: "only launch based on
 * the official announcement"). Draft or placeholder dates stay in the admin and never reach learners:
 * the calendar, the countdown, the reminders and the landing page all read this.
 */
export const activeOfficialDates = (): OfficialDate[] => (snapshot.dates ?? OFFICIAL_DATES).filter((d) => d.confirmed);

/** A full set's time as set in the admin (the catalog's own for a set with no setting). */
export function withSetting(info: KruSetInfo): KruSetInfo {
  const t = info.kind === 'full' ? snapshot.fullSets.get(info.id) : undefined;
  return t ? { ...info, minutes: t.minutes, minutesConfirmed: t.confirmed } : info;
}

export async function saveSetting(db: D1Database, key: SettingKey, value: unknown, now = Date.now()) {
  await db
    .prepare(`INSERT INTO kru_setting (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(key, JSON.stringify(value), now)
    .run();
  forgetSettings();
}
