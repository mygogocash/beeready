/**
 * Calendar days in Thailand. Asia/Bangkok is UTC+7 all year (no daylight saving), so a fixed offset
 * gives the same answer as Intl on every runtime, including workerd and old Android WebViews.
 * Day keys are "YYYY-MM-DD" strings in Gregorian years (the UI converts to Buddhist Era for display).
 */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" of the Bangkok calendar day that contains `ms`. */
export function bangkokDay(ms: number): string {
  return new Date(ms + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole days from day key `a` to day key `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Day key `n` days after `day` (n may be negative). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function isDayKey(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/**
 * Days left until the exam, counted in Bangkok calendar days: 0 on exam day, negative afterwards,
 * null when no date is set.
 */
export function daysUntilExam(examDate: string | null | undefined, nowMs: number): number | null {
  if (!examDate || !isDayKey(examDate)) return null;
  return daysBetween(bangkokDay(nowMs), examDate);
}

const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** "27 มี.ค. 2570" for "2027-03-27" (Buddhist Era year). */
export function formatThaiDate(day: string): string {
  if (!isDayKey(day)) return day;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${d} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
}
