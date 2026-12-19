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
  if (until !== undefined && (!isDayKey(until) || (isDayKey(o.day) && until < o.day))) errors.until = 'วันสิ้นสุดไม่ถูกต้อง';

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

/** A mark's repeat window within [from, to]: its first occurrence there, last day and step. */
function spanOf(m: CalendarMark, from: string, to: string): { first: string; last: string; step: number } | null {
  if (m.repeat === 'none') return m.day >= from && m.day <= to ? { first: m.day, last: m.day, step: 1 } : null;
  const step = m.repeat === 'daily' ? 1 : 7;
  const last = [m.until ?? addDays(m.day, REPEAT_HORIZON_DAYS), to].sort()[0]!;
  let first = m.day;
  if (first < from) first = addDays(m.day, Math.ceil(daysBetween(m.day, from) / step) * step);
  return first <= last ? { first, last, step } : null;
}

const occurrenceOrder = (m: DayMark) => `${m.on} ${m.time ?? '99:99'} ${MARK_TYPES.indexOf(m.type)}`;

/** Every occurrence of `marks` between `from` and `to` (inclusive), by day then time. */
export function expandMarks(marks: CalendarMark[], from: string, to: string): DayMark[] {
  const out: DayMark[] = [];
  for (const m of marks) {
    const w = spanOf(m, from, to);
    if (!w) continue;
    for (let d = w.first; d <= w.last; d = addDays(d, w.step)) out.push({ ...m, on: d });
  }
  return out.sort((a, b) => occurrenceOrder(a).localeCompare(occurrenceOrder(b)));
}

/** The earliest occurrence of `marks` between `from` and `to`, without expanding the rest. */
export function firstOccurrence(marks: CalendarMark[], from: string, to: string): DayMark | null {
  let best: DayMark | null = null;
  for (const m of marks) {
    const w = spanOf(m, from, to);
    if (!w) continue;
    const d: DayMark = { ...m, on: w.first };
    if (!best || occurrenceOrder(d) < occurrenceOrder(best)) best = d;
  }
  return best;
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
  const next = firstOccurrence(
    marks.filter((m) => m.type === 'exam'),
    today,
    addDays(today, 3 * 365),
  );
  return next ? { day: next.on, days: daysBetween(today, next.on), note: next.note } : null;
}

/** "ที่กำลังจะมาถึง": the next `limit` occurrences from today. */
export function upcoming(marks: CalendarMark[], today: string, limit = 5, horizonDays = 60): DayMark[] {
  return expandMarks(marks, today, addDays(today, horizonDays)).slice(0, limit);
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
