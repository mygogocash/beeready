import { addDays, daysBetween, isDayKey } from '../dates';
import type { KruCatalog, KruPartId } from './catalog';

/**
 * The Home calendar: a month grid with marks, an exam countdown and an upcoming list.
 *
 * Marks come from three places:
 * - 'official': the application and exam dates from the real announcement (OFFICIAL_DATES), the
 *   same for everyone;
 * - 'plan': a suggested study plan (suggestPlan), drawn with a dashed border ("ขอบประ = แผนแนะนำ");
 * - 'user': what the learner adds in the popup (4 rows: date; type; one field by type; time + repeat).
 */

export const MARK_TYPES = ['apply', 'exam', 'study', 'practice', 'todo'] as const;
export type MarkType = (typeof MARK_TYPES)[number];

export const MARK_TYPE_TEXT: Record<MarkType, string> = {
  apply: 'สมัครสอบ',
  exam: 'วันสอบ',
  study: 'เรียน',
  practice: 'ฝึกทำโจทย์',
  todo: 'สิ่งที่ต้องทำ',
};

export const REPEATS = ['none', 'daily', 'weekly'] as const;
export type Repeat = (typeof REPEATS)[number];
export const REPEAT_TEXT: Record<Repeat, string> = { none: 'ไม่ซ้ำ', daily: 'ทุกวัน', weekly: 'ทุกสัปดาห์' };

export type MarkSource = 'official' | 'plan' | 'user';

export interface CalendarMark {
  id: string;
  source: MarkSource;
  day: string;
  type: MarkType;
  /** 'study' marks: the lesson. */
  lessonId?: string;
  /** 'practice' marks: the set. */
  setId?: string;
  /** Other types: free text ("รายละเอียด (ไม่บังคับ)"). Official marks: what the date is. */
  note?: string;
  /** "HH:MM" (Bangkok), optional. */
  time?: string;
  repeat: Repeat;
  /** Repeats stop after this day (inclusive). Defaults to REPEAT_HORIZON_DAYS after `day`. */
  until?: string;
}

/** A mark the learner adds or edits (the popup's fields). */
export type MarkInput = Pick<CalendarMark, 'day' | 'type' | 'lessonId' | 'setId' | 'note' | 'time' | 'repeat' | 'until'>;

export const NOTE_MAX = 100;
export const REPEAT_HORIZON_DAYS = 180;
export const MAX_USER_MARKS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_UNTIL_YEAR = 9998;
const MAX_UNTIL_DAYS = 5 * 365 + 2; // 5 calendar years including up to 2 leap days
const MAX_SPAN_EPOCH = Math.round(Date.parse('9999-12-31T00:00:00Z') / DAY_MS);

function dayToEpoch(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

function epochToDay(epochDay: number): string {
  return new Date(epochDay * DAY_MS).toISOString().slice(0, 10);
}

/** Checks the popup's fields. Returns the cleaned mark or a Thai message per field. */
export function parseMarkInput(
  input: unknown,
  catalog: KruCatalog,
): { ok: true; mark: MarkInput } | { ok: false; errors: Partial<Record<keyof MarkInput, string>> } {
  const o = (input ?? {}) as Record<string, unknown>;
  const errors: Partial<Record<keyof MarkInput, string>> = {};
  if (!isDayKey(o.day)) errors.day = 'เลือกวันที่';
  const type = o.type as MarkType;
  if (!MARK_TYPES.includes(type)) errors.type = 'เลือกประเภท';
  const repeat = (o.repeat ?? 'none') as Repeat;
  if (!REPEATS.includes(repeat)) errors.repeat = 'เลือกการทำซ้ำ';
  const time = o.time === undefined || o.time === null || o.time === '' ? undefined : String(o.time);
  if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) errors.time = 'เวลาไม่ถูกต้อง';
  const until = o.until === undefined || o.until === null || o.until === '' ? undefined : o.until;
  if (until !== undefined) {
    if (
      !isDayKey(until) ||
      Number(until.slice(0, 4)) > MAX_UNTIL_YEAR ||
      (isDayKey(o.day) && (until < o.day || daysBetween(o.day, until) > MAX_UNTIL_DAYS))
    ) {
      errors.until = 'วันสิ้นสุดไม่ถูกต้อง';
    }
  }

  const mark: MarkInput = { day: o.day as string, type, repeat };
  if (time) mark.time = time;
  if (until) mark.until = until as string;
  if (type === 'study') {
    if (!catalog.lessons.some((l) => l.id === o.lessonId)) errors.lessonId = 'เลือกบทเรียน';
    else mark.lessonId = o.lessonId as string;
  } else if (type === 'practice') {
    if (!catalog.sets.some((s) => s.id === o.setId)) errors.setId = 'เลือกชุดฝึก';
    else mark.setId = o.setId as string;
  } else {
    const note = typeof o.note === 'string' ? o.note.replace(/\s+/g, ' ').trim() : '';
    if ([...note].length > NOTE_MAX) errors.note = `เขียนได้ไม่เกิน ${NOTE_MAX} ตัวอักษร`;
    else if (note) mark.note = note;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, mark };
}

/** One mark on one day, after repeats are expanded. */
export interface DayMark extends CalendarMark {
  /** The day this occurrence falls on (differs from `day` for repeats). */
  on: string;
}

interface SortKey {
  onEpoch: number;
  time: string;
  rank: number;
  order: number;
}

const typeRank = (t: MarkType) => MARK_TYPES.indexOf(t);

function compareKeys(a: SortKey, b: SortKey): number {
  if (a.onEpoch !== b.onEpoch) return a.onEpoch - b.onEpoch;
  if (a.time < b.time) return -1;
  if (a.time > b.time) return 1;
  if (a.rank !== b.rank) return a.rank - b.rank;
  return a.order - b.order;
}

/** A mark's repeat window within [fromEpoch, toEpoch], clamped against 4-digit year overflow. */
function spanEpochs(m: CalendarMark, fromEpoch: number, toEpoch: number): { first: number; last: number; step: number } | null {
  if (!isDayKey(m.day)) return null;
  const start = dayToEpoch(m.day);
  if (m.repeat === 'none') {
    return start >= fromEpoch && start <= toEpoch ? { first: start, last: start, step: 1 } : null;
  }
  const step = m.repeat === 'daily' ? 1 : 7;
  const rawEnd = m.until && isDayKey(m.until) ? dayToEpoch(m.until) : Math.min(MAX_SPAN_EPOCH, start + REPEAT_HORIZON_DAYS);
  const last = Math.min(rawEnd, toEpoch, MAX_SPAN_EPOCH);
  let first = start;
  if (first < fromEpoch) first = start + Math.ceil((fromEpoch - start) / step) * step;
  return first <= last ? { first, last, step } : null;
}

/** Every occurrence of `marks` between `from` and `to` (inclusive), by day then time. */
export function expandMarks(marks: CalendarMark[], from: string, to: string): DayMark[] {
  if (!isDayKey(from) || !isDayKey(to)) return [];
  const fromEpoch = dayToEpoch(from);
  const toEpoch = Math.min(MAX_SPAN_EPOCH, dayToEpoch(to));
  if (fromEpoch > toEpoch) return [];
  const entries: (SortKey & { mark: CalendarMark })[] = [];
  for (let order = 0; order < marks.length; order++) {
    const m = marks[order]!;
    const w = spanEpochs(m, fromEpoch, toEpoch);
    if (!w) continue;
    const time = m.time ?? '99:99';
    const rank = typeRank(m.type);
    for (let d = w.first; d <= w.last; d += w.step) {
      entries.push({ mark: m, onEpoch: d, time, rank, order });
    }
  }
  entries.sort(compareKeys);
  const dayCache = new Map<number, string>();
  return entries.map(({ mark, onEpoch }) => {
    let on = dayCache.get(onEpoch);
    if (on === undefined) {
      on = epochToDay(onEpoch);
      dayCache.set(onEpoch, on);
    }
    return { ...mark, on };
  });
}

/** The earliest occurrence of `marks` between `from` and `to`, without expanding the rest. */
export function firstOccurrence(marks: CalendarMark[], from: string, to: string): DayMark | null {
  if (!isDayKey(from) || !isDayKey(to)) return null;
  const fromEpoch = dayToEpoch(from);
  const toEpoch = Math.min(MAX_SPAN_EPOCH, dayToEpoch(to));
  if (fromEpoch > toEpoch) return null;
  let best: (SortKey & { mark: CalendarMark }) | null = null;
  for (let order = 0; order < marks.length; order++) {
    const m = marks[order]!;
    const w = spanEpochs(m, fromEpoch, toEpoch);
    if (!w) continue;
    const candidate = { mark: m, onEpoch: w.first, time: m.time ?? '99:99', rank: typeRank(m.type), order };
    if (!best || compareKeys(candidate, best) < 0) best = candidate;
  }
  return best ? { ...best.mark, on: epochToDay(best.onEpoch) } : null;
}

/** The month grid: weeks starting on Sunday (อา), with day keys or null for padding. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const dow = new Date(`${first}T00:00:00Z`).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(dow).fill(null)];
  for (let i = 0; i < days; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** "นับถอยหลังวันสอบ": the next exam mark on or after today, and the days to it. */
export function examCountdown(marks: CalendarMark[], today: string): { day: string; days: number; note?: string } | null {
  if (!isDayKey(today)) return null;
  const endDay = epochToDay(Math.min(MAX_SPAN_EPOCH, dayToEpoch(today) + 3 * 365));
  const next = firstOccurrence(
    marks.filter((m) => m.type === 'exam'),
    today,
    endDay,
  );
  return next ? { day: next.on, days: daysBetween(today, next.on), note: next.note } : null;
}

/** "ที่กำลังจะมาถึง": the next `limit` occurrences from today, via an earliest-occurrence cursor. */
export function upcoming(marks: CalendarMark[], today: string, limit = 5, horizonDays = 60): DayMark[] {
  if (limit <= 0 || !isDayKey(today) || !Number.isFinite(horizonDays) || horizonDays < 0) return [];
  const fromEpoch = dayToEpoch(today);
  const toEpoch = Math.min(MAX_SPAN_EPOCH, fromEpoch + Math.floor(horizonDays));
  const cursors: (SortKey & { mark: CalendarMark; last: number; step: number })[] = [];
  for (let order = 0; order < marks.length; order++) {
    const m = marks[order]!;
    const w = spanEpochs(m, fromEpoch, toEpoch);
    if (!w) continue;
    cursors.push({ mark: m, onEpoch: w.first, last: w.last, step: w.step, time: m.time ?? '99:99', rank: typeRank(m.type), order });
  }
  const out: DayMark[] = [];
  while (out.length < limit && cursors.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < cursors.length; i++) {
      if (compareKeys(cursors[i]!, cursors[bestIdx]!) < 0) bestIdx = i;
    }
    const best = cursors[bestIdx]!;
    out.push({ ...best.mark, on: epochToDay(best.onEpoch) });
    best.onEpoch += best.step;
    if (best.onEpoch > best.last) {
      cursors[bestIdx] = cursors[cursors.length - 1]!;
      cursors.pop();
    }
  }
  return out;
}

/** The line under a mark: the lesson or set title, else the note, else the type. */
export function markLabel(m: CalendarMark, catalog: KruCatalog): string {
  if (m.type === 'study' && m.lessonId) {
    const l = catalog.lessons.find((x) => x.id === m.lessonId);
    if (l) return `เรียน ${l.title}`;
  }
  if (m.type === 'practice' && m.setId) {
    const s = catalog.sets.find((x) => x.id === m.setId);
    if (s) return s.title;
  }
  return m.note || MARK_TYPE_TEXT[m.type];
}

/**
 * Official dates for the ครูผู้ช่วย exam. PLACEHOLDERS until the next round is announced
 * (`confirmed: false` makes the UI say "รอประกาศ"). Update them from the announcement, not by
 * guessing; the FAQ says the dates come from the official announcement.
 */
export interface OfficialDate {
  id: string;
  type: Extract<MarkType, 'apply' | 'exam'>;
  /** First day; an application window also has `until`. */
  day: string;
  until?: string;
  note: string;
  confirmed: boolean;
  source?: string;
}

export const OFFICIAL_DATES: OfficialDate[] = [
  { id: 'kru-2570-apply', type: 'apply', day: '2027-01-05', until: '2027-01-11', note: 'รับสมัครสอบครูผู้ช่วย (รอประกาศ)', confirmed: false },
  { id: 'kru-2570-exam', type: 'exam', day: '2027-01-24', note: 'สอบภาค ก และ ข (รอประกาศ)', confirmed: false },
];

/** Official dates as calendar marks (an application window becomes a daily repeat). */
export function officialMarks(dates: OfficialDate[] = OFFICIAL_DATES): CalendarMark[] {
  return dates.map((d) => ({
    id: d.id,
    source: 'official',
    day: d.day,
    type: d.type,
    note: d.note,
    repeat: d.until ? 'daily' : 'none',
    ...(d.until ? { until: d.until } : {}),
  }));
}

/**
 * A suggested study plan from `from` until the day before the exam: one lesson a day in the part's
 * "Overall" order (only lessons that are ready), a subject set every second day once lessons have
 * started, and a full set every 7th day. Days with nothing left stay empty. Marks are 'plan' marks
 * with stable ids, so the plan can be regenerated without duplicates.
 */
export function suggestPlan(
  catalog: KruCatalog,
  partIds: KruPartId[],
  from: string,
  examDay: string,
  options: { maxDays?: number } = {},
): CalendarMark[] {
  const days = Math.min(daysBetween(from, examDay), options.maxDays ?? 60);
  if (days <= 0) return [];
  const lessons = catalog.lessons.filter((l) => partIds.includes(l.partId) && l.ready).sort((a, b) => a.partId.localeCompare(b.partId) || a.order - b.order);
  const subjectSets = catalog.sets.filter((s) => partIds.includes(s.partId) && s.kind === 'subject');
  const fullSets = catalog.sets.filter((s) => partIds.includes(s.partId) && s.kind === 'full');
  const out: CalendarMark[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    const lesson = lessons[i];
    if (lesson) out.push({ id: `plan-${day}-study`, source: 'plan', day, type: 'study', lessonId: lesson.id, repeat: 'none' });
    if ((i + 1) % 7 === 0 && fullSets.length) {
      const set = fullSets[Math.floor(i / 7) % fullSets.length]!;
      out.push({ id: `plan-${day}-full`, source: 'plan', day, type: 'practice', setId: set.id, repeat: 'none' });
    } else if (i % 2 === 1 && subjectSets.length) {
      const set = subjectSets[Math.floor(i / 2) % subjectSets.length]!;
      out.push({ id: `plan-${day}-set`, source: 'plan', day, type: 'practice', setId: set.id, repeat: 'none' });
    }
  }
  return out;
}
