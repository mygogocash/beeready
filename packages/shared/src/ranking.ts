import type { AttemptKind } from './scoring';

/**
 * The weekly XP league (tab อันดับ).
 *
 * A league week is a Bangkok week: Monday 00:00 to Sunday 23:59:59.999 in Asia/Bangkok (UTC+7 all
 * year, no daylight saving), so it starts at Sunday 17:00 UTC. Weeks are named by their ISO 8601
 * week, "2026-W50"; the ISO year can differ from the calendar year around 1 January (2026-12-28 is
 * in 2026-W53, 2027-01-04 starts 2027-W01).
 *
 * Ranked XP is computed on the server only, from accepted attempts, and the week and the day of an
 * attempt are the server's clock when it accepts the set, never the client's finishedAt: a client
 * can backdate a set by up to 7 days (offline queue), which would otherwise let it fill several
 * days' caps at once or change a week that has already ended.
 */

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

/**
 * Ranked XP per Bangkok day. A full day of honest practice is the 30-question daily goal (about
 * 300 XP) plus a mock exam (150 XP at most); 500 leaves room for that and stops a script that
 * replays known answers from filling the board. The cap applies to the board only: the XP on the
 * learner's own stats is never capped.
 */
export const RANKING_DAILY_XP_CAP = 500;

/** Rows in GET /api/ranking's `top`. */
export const RANKING_TOP = 50;

/**
 * A week's board settles this long after the week ends: until then it still takes XP queued
 * before the end (a set accepted at 23:59 whose delta is retried) and moves of a guest's XP to
 * their account. After it, the board takes no more XP and its standings are final.
 */
export const RANKING_SETTLE_MS = 60 * 60 * 1000;

const WEEK_ID = /^(\d{4})-W(\d{2})$/;

/** Midnight UTC of the Monday of the Bangkok week that contains `ms`, on the Bangkok wall clock. */
function localMonday(ms: number): number {
  const local = ms + BANGKOK_OFFSET_MS;
  const midnight = Math.floor(local / DAY_MS) * DAY_MS;
  const dow = (new Date(midnight).getUTCDay() + 6) % 7; // Monday 0 .. Sunday 6
  return midnight - dow * DAY_MS;
}

/** Wall-clock Monday (UTC midnight) of ISO week 1 of `year`: the week that contains 4 January. */
function isoWeekOneMonday(year: number): number {
  const jan4 = Date.UTC(year, 0, 4);
  const dow = (new Date(jan4).getUTCDay() + 6) % 7;
  return jan4 - dow * DAY_MS;
}

/** ISO week ID ("2026-W50") of the Bangkok week that contains the instant `ms`. */
export function weekIdOf(ms: number): string {
  const monday = localMonday(ms);
  const year = new Date(monday + 3 * DAY_MS).getUTCFullYear(); // the week's Thursday decides the year
  const week = 1 + Math.round((monday - isoWeekOneMonday(year)) / WEEK_MS);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** First instant of the week (Monday 00:00 Bangkok), or null for a malformed or impossible ID. */
export function weekStart(id: string): number | null {
  const m = WEEK_ID.exec(id);
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  if (week < 1 || week > 53) return null;
  const start = isoWeekOneMonday(year) + (week - 1) * WEEK_MS - BANGKOK_OFFSET_MS;
  // Week 53 exists only in some years.
  return weekIdOf(start) === id ? start : null;
}

export function isWeekId(id: unknown): id is string {
  return typeof id === 'string' && weekStart(id) !== null;
}

export interface WeekRange {
  id: string;
  /** Monday 00:00 Bangkok, inclusive. */
  start: number;
  /** The next Monday 00:00 Bangkok, exclusive: the week's last instant is Sunday 23:59:59.999. */
  end: number;
}

export function weekRange(id: string): WeekRange {
  const start = weekStart(id);
  if (start === null) throw new Error(`invalid week id: ${id}`);
  return { id, start, end: start + WEEK_MS };
}

/** The week that contains `ms`. */
export function weekOf(ms: number): WeekRange {
  return weekRange(weekIdOf(ms));
}

/** The week before `id`. */
export function previousWeekId(id: string): string {
  return weekIdOf(weekRange(id).start - 1);
}

/** True once the week's board has settled (RANKING_SETTLE_MS after the week ends). */
export function weekFinal(id: string, nowMs: number): boolean {
  return nowMs >= weekRange(id).end + RANKING_SETTLE_MS;
}

/** Milliseconds until the current week ends (0 at the boundary). */
export function msLeftInWeek(ms: number): number {
  return Math.max(0, weekOf(ms).end - ms);
}

/**
 * "เหลือ 2 วัน 5 ชม." style countdown for the league header. Days and hours while a day or more
 * is left, then hours and minutes, then minutes.
 */
export function formatTimeLeft(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} วัน ${hours} ชม.` : `${days} วัน`;
  if (hours > 0) return mins > 0 ? `${hours} ชม. ${mins} นาที` : `${hours} ชม.`;
  return minutes > 0 ? `${mins} นาที` : 'ไม่ถึง 1 นาที';
}

/**
 * XP an accepted attempt adds to the weekly board.
 * - Only the first attempt of each mock exam counts: a submitted mock reveals its answers, so a
 *   retake can score 100% (owner decision). Retakes still earn XP on the learner's own stats.
 * - At most RANKING_DAILY_XP_CAP per Bangkok day (the server's day at acceptance).
 */
export function rankedXp(input: {
  kind: AttemptKind;
  /** The attempt's XP (xpFor), as scored on the server. */
  xp: number;
  /** True when this user already has an attempt of the same mock exam. */
  mockTakenBefore: boolean;
  /** Ranked XP already counted for the user on the same Bangkok day. */
  rankedToday: number;
  cap?: number;
}): number {
  const cap = input.cap ?? RANKING_DAILY_XP_CAP;
  if (input.kind === 'mock' && input.mockTakenBefore) return 0;
  const room = Math.max(0, cap - Math.max(0, input.rankedToday));
  return Math.max(0, Math.min(Math.floor(input.xp), room));
}

// ---- nicknames -------------------------------------------------------------------------------------

const NICK_WORDS = ['ขยัน', 'ตั้งใจ', 'นักสู้', 'คนเก่ง', 'ใจสู้', 'มุ่งมั่น', 'ว่องไว', 'อดทน'] as const;

/** 32-bit FNV-1a over the UTF-16 code units of `s`. */
function fnv1a(s: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The generated name of a user who has not chosen a display name, such as "ผึ้งขยัน 1234". It is
 * derived from the user ID with a hash, so it is stable across devices and needs no storage, and
 * the four digits and the word reveal nothing usable about the ID.
 */
export function nicknameFor(userId: string): string {
  const word = NICK_WORDS[fnv1a(userId, 0x9e3779b9) % NICK_WORDS.length]!;
  const digits = 1000 + (fnv1a(userId) % 9000);
  return `ผึ้ง${word} ${digits}`;
}

// ---- API shapes ------------------------------------------------------------------------------------

export const RANKING_WEEKS = ['current', 'previous'] as const;
export type RankingWeekParam = (typeof RANKING_WEEKS)[number];

/** One row of the board. Never carries a user ID: `me` is worked out on the server. */
export interface RankingRow {
  rank: number;
  name: string;
  xp: number;
  me: boolean;
}

/** GET /api/ranking?week=current|previous */
export interface RankingResponse {
  week: {
    id: string;
    /** Monday 00:00 Bangkok (ms). */
    startsAt: number;
    /** The next Monday 00:00 Bangkok (ms, exclusive). */
    endsAt: number;
    /** True once the week has ended and its board has settled (weekFinal). */
    final: boolean;
  };
  /** Milliseconds left in the week when the server answered; 0 for a week that has ended. */
  msLeft: number;
  /** RANKING_DAILY_XP_CAP, for the rules line. */
  dailyCap: number;
  /** Learners with XP on this week's board. */
  players: number;
  /** The top RANKING_TOP, best first. Ties keep the order in which the XP was reached. */
  top: RankingRow[];
  /** The caller, even when outside the top: rank is null with no XP this week. */
  me: { rank: number | null; xp: number; name: string; inTop: boolean };
}

/** PUT /api/display-name: { name } sets it, { name: null } goes back to the generated nickname. */
export interface DisplayNameRequest {
  name: string | null;
}

export interface DisplayNameResponse {
  displayName: string | null;
  nickname: string;
}
