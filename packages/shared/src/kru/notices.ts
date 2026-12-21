import { addDays, formatThaiDate } from '../dates';

/**
 * Notifications of the ครูผู้ช่วย app (L, 2026-12-21, canvas "3 การแจ้งเตือน").
 *
 * Every notice lands in the in-app inbox ("การแจ้งเตือน": a bell in the website header, a tab in the
 * phone app and the LINE mini app). Some also go out on other channels, per kind (CHANNELS):
 * - study: daily study reminder at the learner's time            -> phone push
 * - dates: official application / exam dates, 7 days and 1 day before -> push, LINE
 * - trial: free trial ends in 3 days and 1 day                   -> push, LINE, email
 * - slip:  the team approved or rejected a PromptPay slip (always on) -> push, LINE, email
 * - team:  the team's message to the learner (admin "ข้อความถึงผู้เรียน") -> email
 * - nudge: no practice for 3 days, at most once every 3 days     -> push
 * The learner switches kinds and channels off on the settings page; quiet hours hold back the
 * scheduled ones (study, dates, trial, nudge).
 */
export type NoticeKind = 'study' | 'dates' | 'trial' | 'slip' | 'team' | 'nudge';
export type NoticeChannel = 'push' | 'line' | 'email';

export const NOTICE_KINDS: readonly NoticeKind[] = ['study', 'dates', 'trial', 'slip', 'team', 'nudge'];

export const CHANNELS: Record<NoticeKind, readonly NoticeChannel[]> = {
  study: ['push'],
  dates: ['push', 'line'],
  trial: ['push', 'line', 'email'],
  slip: ['push', 'line', 'email'],
  team: ['email'],
  nudge: ['push'],
};

/** The sticker beside each kind (apps/app/assets/kru/stickers, and PNGs under /mail for LINE and email). */
export const NOTICE_ART: Record<NoticeKind, string> = {
  study: 'prop-alarm-clock',
  dates: 'bee-study-plan',
  trial: 'bee-hourglass',
  slip: 'bee-thumbs-up',
  team: 'bee-contact-envelope',
  nudge: 'bee-wave',
};

/** One notice as the app shows it. `href` is an app path; `art` overrides the kind's sticker. */
export interface Notice {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** Text of the small link under the body ("ไปเรียน"), with `href`. */
  go?: string;
  href?: string;
  art?: string;
  createdAt: number;
  readAt: number | null;
}

export type NoticeDraft = Omit<Notice, 'id' | 'createdAt' | 'readAt'>;

export interface KruNoticesResponse {
  items: Notice[];
  unread: number;
}

/** The learner's settings. Times are "HH:MM" in Bangkok time. */
export interface NoticePrefs {
  study: boolean;
  studyAt: string;
  dates: boolean;
  trial: boolean;
  team: boolean;
  nudge: boolean;
  push: boolean;
  line: boolean;
  email: boolean;
  quiet: boolean;
  quietFrom: string;
  quietTo: string;
}

export const DEFAULT_NOTICE_PREFS: NoticePrefs = {
  study: true,
  studyAt: '19:30',
  dates: true,
  trial: true,
  team: true,
  nudge: true,
  push: true,
  line: true,
  email: true,
  quiet: true,
  quietFrom: '21:00',
  quietTo: '08:00',
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "19:30" -> 1170 (minutes after midnight), or null. */
export function minutesOf(hhmm: string): number | null {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Normalises what the learner typed ("9.5", "930", "9:30") to "09:30", or null. */
export function normaliseTime(input: string): string | null {
  const s = input.trim().replace(/[.\s]/g, ':');
  let m = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m && /^\d{3,4}$/.test(s)) m = /^(\d{1,2})(\d{2})$/.exec(s);
  if (!m && /^\d{1,2}$/.test(s)) m = [s, s, '0'] as unknown as RegExpExecArray;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Settings from a request body over the current ones; unknown or bad fields keep the current value. */
export function parseNoticePrefs(body: unknown, base: NoticePrefs = DEFAULT_NOTICE_PREFS): { ok: true; prefs: NoticePrefs } | { ok: false; field: string } {
  if (!body || typeof body !== 'object') return { ok: false, field: 'body' };
  const b = body as Record<string, unknown>;
  const out: NoticePrefs = { ...base };
  for (const k of ['study', 'dates', 'trial', 'team', 'nudge', 'push', 'line', 'email', 'quiet'] as const) {
    if (k in b) {
      if (typeof b[k] !== 'boolean') return { ok: false, field: k };
      out[k] = b[k] as boolean;
    }
  }
  for (const k of ['studyAt', 'quietFrom', 'quietTo'] as const) {
    if (k in b) {
      const t = typeof b[k] === 'string' ? normaliseTime(b[k] as string) : null;
      if (!t) return { ok: false, field: k };
      out[k] = t;
    }
  }
  return { ok: true, prefs: out };
}

/** Whether `minute` (minutes after midnight, Bangkok) falls in the quiet hours (which may wrap midnight). */
export function inQuietHours(prefs: NoticePrefs, minute: number): boolean {
  if (!prefs.quiet) return false;
  const from = minutesOf(prefs.quietFrom) ?? 0;
  const to = minutesOf(prefs.quietTo) ?? 0;
  if (from === to) return false;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** Whether the learner gets `kind` at all (slip notices cannot be switched off). */
export function kindOn(prefs: NoticePrefs, kind: NoticeKind): boolean {
  return kind === 'slip' ? true : prefs[kind];
}

/** The channels `kind` goes out on for this learner, besides the inbox. */
export function channelsFor(prefs: NoticePrefs, kind: NoticeKind): NoticeChannel[] {
  if (!kindOn(prefs, kind)) return [];
  return CHANNELS[kind].filter((ch) => prefs[ch]);
}

// ---- the notices' words (approved on the canvas) -------------------------------------------------

/** Daily study reminder; `lesson` = today's lesson in the learner's calendar (own mark or suggested plan). */
export function studyNotice(lesson?: { title: string; id: string; plan: boolean } | null): NoticeDraft {
  return lesson
    ? {
        kind: 'study',
        title: 'ได้เวลาเรียนแล้ว',
        body: `วันนี้เรียน ${lesson.title}${lesson.plan ? ' (แผนแนะนำ)' : ''} เก่งขึ้นวันละ 1%`,
        go: 'ไปเรียน',
        href: `/kru/lesson?id=${encodeURIComponent(lesson.id)}`,
      }
    : { kind: 'study', title: 'ได้เวลาเรียนแล้ว', body: 'แผนวันนี้รออยู่ในปฏิทิน เก่งขึ้นวันละ 1%', go: 'ดูในปฏิทิน', href: '/kru' };
}

/**
 * Official date coming up: an application window ("อีก 7 วันเปิดรับสมัครสอบ") or the exam ("อีก 7 วันสอบ").
 * `note` is the date's own text from the announcement settings ("รับสมัครสอบครูผู้ช่วย (รอประกาศ)").
 */
export function datesNotice(d: { type: 'apply' | 'exam'; day: string; until?: string; note: string }, daysBefore: number): NoticeDraft {
  const when = daysBefore === 1 ? 'พรุ่งนี้' : `อีก ${daysBefore} วัน`;
  const what = d.type === 'apply' ? 'เปิดรับสมัครสอบ' : 'สอบ';
  const sameMonth = d.until && d.until.slice(0, 7) === d.day.slice(0, 7);
  const start = sameMonth ? String(Number(d.day.slice(8))) : formatThaiDate(d.day).replace(/ \d{4}$/, '');
  const range = d.until ? `${start}–${formatThaiDate(d.until)}` : formatThaiDate(d.day);
  // "รับสมัครสอบครูผู้ช่วย (รอประกาศ)" -> "รับสมัครสอบครูผู้ช่วย 5–11 ม.ค. 2570 (รอประกาศ)"
  const pending = / ?\(รอประกาศ\)$/.test(d.note);
  const base = d.note.replace(/ ?\(รอประกาศ\)$/, '');
  return { kind: 'dates', title: `${when}${what}`, body: `${base} ${range}${pending ? ' (รอประกาศ)' : ''}`, go: 'ดูในปฏิทิน', href: '/kru' };
}

/** Free trial has `daysLeft` days left (as the header pill counts them: 3, then 1 = its last day) and ends on `endDay`. */
export function trialNotice(daysLeft: number, endDay: string, price: { year: number; month: number; yearList: number }): NoticeDraft {
  return {
    kind: 'trial',
    title: daysLeft === 1 ? 'วันนี้วันสุดท้ายของทดลองฟรี' : `ทดลองฟรีเหลืออีก ${daysLeft} วัน`,
    body: `ใช้ต่อรายปี ${price.year} บาท (จาก ${price.yearList}) ไม่ถึงวันละ 1 บาท หรือรายเดือน ${price.month} บาท · หมด ${formatThaiDate(endDay)}`,
    go: 'ดูแพ็กเกจ',
    href: '/kru/plans',
    art: 'bee-hourglass',
  };
}

const PLAN_TEXT = { month: 'รายเดือน', year: 'รายปี' } as const;

/** The team approved a slip. */
export function slipOkNotice(plan: 'month' | 'year' | string, amount: number, untilDay: string | null, orderId?: string): NoticeDraft {
  const p = PLAN_TEXT[plan as 'month' | 'year'] ?? '';
  return {
    kind: 'slip',
    title: 'สลิปถูกต้อง',
    body: `แพ็กเกจ${p} ${amount} บาท${untilDay ? ` ใช้ได้ถึง ${formatThaiDate(untilDay)}` : ''}`,
    go: 'ดูใบเสร็จ',
    href: orderId ? `/kru/receipt?id=${encodeURIComponent(orderId)}` : '/kru/profile',
    art: 'bee-thumbs-up',
  };
}

/** Why a slip did not pass (same words as the checkout page). */
export const SLIP_REASON_TEXT: Record<string, string> = {
  amount: 'ยอดไม่ตรง',
  receiver: 'โอนไปบัญชีอื่น',
  too_old: 'สลิปเก่าเกินไป',
  duplicate: 'สลิปซ้ำ',
  unreadable: 'อ่านสลิปไม่ได้',
  not_slip: 'ไม่ใช่สลิป',
  incomplete: 'การโอนยังไม่สำเร็จ',
  refunded: 'คืนเงินแล้ว',
};

/** The team rejected a slip. */
export function slipBadNotice(reason: string, amount: number): NoticeDraft {
  const why = SLIP_REASON_TEXT[reason] ?? 'ตรวจไม่ผ่าน';
  const body =
    reason === 'amount'
      ? `ยอดในสลิปไม่ตรงกับ ${amount} บาท ทักไลน์ทีมงานเพื่อโอนเพิ่มหรือรับเงินคืน`
      : reason === 'refunded'
        ? `ทีมงานโอนคืน ${amount} บาทให้แล้ว`
        : 'แนบสลิปใหม่ได้เลย';
  return { kind: 'slip', title: `สลิปไม่ผ่าน · ${why}`, body, go: reason === 'refunded' ? undefined : 'แนบสลิปใหม่', href: reason === 'refunded' ? undefined : '/kru/plans', art: 'bee-try-again' };
}

/** The team's message (admin learner page, with added days). */
export function teamNotice(message: string, days: number, untilDay: string): NoticeDraft {
  return { kind: 'team', title: 'ข้อความจากทีม BeeReady', body: `${message} · เพิ่มให้ ${days} วัน ใช้ได้ถึง ${formatThaiDate(untilDay)}`, art: 'bee-contact-envelope' };
}

/** No practice for a few days. */
export function nudgeNotice(): NoticeDraft {
  return { kind: 'nudge', title: 'คิดถึงนะ กลับมาฝึกกัน', body: 'วันละนิดก็พอ เก่งขึ้นวันละ 1%', go: 'ไปฝึก', href: '/kru', art: 'bee-wave' };
}

/** Days before an official date when its notice goes out. */
export const DATE_NOTICE_DAYS = [7, 1] as const;
/** Trial days left (header pill count) when its notice goes out. */
export const TRIAL_NOTICE_DAYS = [3, 1] as const;
/** No practice for this many days -> a nudge (and no second nudge within as many days). */
export const NUDGE_AFTER_DAYS = 3;

/** The official dates whose notice is due on `today`: [date, days before]. */
export function dueDateNotices<T extends { day: string }>(dates: T[], today: string): [T, number][] {
  const out: [T, number][] = [];
  for (const d of dates) for (const n of DATE_NOTICE_DAYS) if (addDays(d.day, -n) === today) out.push([d, n]);
  return out;
}

/** Inbox group heading: "วันนี้ · 29 ธ.ค. 2569", "เมื่อวาน", else the date. */
export function noticeGroup(day: string, today: string): string {
  if (day === today) return `วันนี้ · ${formatThaiDate(day)}`;
  if (day === addDays(today, -1)) return 'เมื่อวาน';
  return formatThaiDate(day);
}
