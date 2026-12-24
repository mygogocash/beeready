import {
  DEFAULT_NOTICE_PREFS,
  NUDGE_AFTER_DAYS,
  TRIAL_NOTICE_DAYS,
  addDays,
  bangkokDay,
  channelsFor,
  datesNotice,
  dueDateNotices,
  examCountdown,
  expandMarks,
  inQuietHours,
  minutesOf,
  NOTICE_ART,
  type Notice,
  type NoticeDraft,
  type NoticeKind,
  type NoticePrefs,
  nudgeNotice,
  officialMarks,
  parseNoticePrefs,
  studyNotice,
  suggestPlan,
  trialNotice,
} from '@beeready/shared';

import type { Env } from './env';
import { catalog as staticCatalog } from './kru/content';
import { storeFor } from './kru/routes';
import { activeOfficialDates, activePricing, loadSettings } from './kru/settings';
import { noticeMail, teamMessageMail } from './kru/mail';
import type { UserProgress } from './progress-do';
import { PLACEHOLDER_EMAIL } from './billing';
import { promoConfig } from './promo';

/**
 * Notifications (L, 2026-12-21; words and kinds in packages/shared/src/kru/notices.ts).
 *
 * notify() puts one notice in the learner's inbox (once per `dedupe` key) and sends it on the
 * channels the kind uses and the learner left on: Expo push to their phones, a LINE message from the
 * BeeReady Official Account (only with LINE_MESSAGING_TOKEN and a LINE sign-in), and email (Resend).
 * A channel that fails is logged and skipped: the inbox copy is the record.
 *
 * runNoticeJob() runs every 15 minutes (NOTICE_CRON) and sends the scheduled kinds: the daily study
 * reminder at each learner's time, official dates 7 and 1 days before, the trial's last days and the
 * "come back" nudge. It skips learners in their quiet hours and caps its work per run.
 */

/** Every 15 minutes (cloudflare.config.ts declares the same string). */
export const NOTICE_CRON = '*/15 * * * *';

const BKK = 7 * 3_600_000;
const DAY = 86_400_000;
/** Learners handled per kind per run: keeps one run inside the subrequest budget; the rest go next run. */
const PER_RUN = 150;
/** Scheduled kinds other than the study reminder go out from this Bangkok time. */
const DAILY_FROM_MIN = 8 * 60;
const DAILY_TO_MIN = 21 * 60;
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const LINE_PUSH_URL = 'https://api.line.me/v2/bot/message/push';
const SEND_TIMEOUT_MS = 10_000;

const ROW_COLS = 'id, kind, title, body, go, href, art, created_at, read_at';
type NoticeRow = { id: string; kind: NoticeKind; title: string; body: string; go: string | null; href: string | null; art: string | null; created_at: number; read_at: number | null };

function toNotice(r: NoticeRow): Notice {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    ...(r.go ? { go: r.go } : {}),
    ...(r.href ? { href: r.href } : {}),
    ...(r.art ? { art: r.art } : {}),
    createdAt: r.created_at,
    readAt: r.read_at,
  };
}

// ---- inbox and settings ----------------------------------------------------------------------------

export async function listNotices(db: D1Database, userId: string, limit = 50): Promise<{ items: Notice[]; unread: number }> {
  const [rows, unread] = await Promise.all([
    db.prepare(`SELECT ${ROW_COLS} FROM notice WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`).bind(userId, limit).all<NoticeRow>(),
    db.prepare(`SELECT COUNT(*) AS n FROM notice WHERE user_id = ? AND read_at IS NULL`).bind(userId).first<number>('n'),
  ]);
  return { items: rows.results.map(toNotice), unread: unread ?? 0 };
}

/** Marks the given notices (or all of them) read. */
export async function markRead(db: D1Database, userId: string, ids: string[] | null, now = Date.now()): Promise<void> {
  if (ids === null) {
    await db.prepare(`UPDATE notice SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).bind(now, userId).run();
    return;
  }
  if (!ids.length) return;
  await db.batch(ids.slice(0, 100).map((id) => db.prepare(`UPDATE notice SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL`).bind(now, userId, id)));
}

export async function loadPrefs(db: D1Database, userId: string): Promise<{ prefs: NoticePrefs; saved: boolean }> {
  const row = await db.prepare(`SELECT prefs FROM notice_pref WHERE user_id = ?`).bind(userId).first<{ prefs: string }>();
  if (!row) return { prefs: { ...DEFAULT_NOTICE_PREFS }, saved: false };
  let raw: unknown = null;
  try {
    raw = JSON.parse(row.prefs);
  } catch {
    raw = null;
  }
  const parsed = raw ? parseNoticePrefs(raw) : null;
  return { prefs: parsed?.ok ? parsed.prefs : { ...DEFAULT_NOTICE_PREFS }, saved: true };
}

export async function savePrefs(db: D1Database, userId: string, prefs: NoticePrefs, now = Date.now()): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notice_pref (user_id, prefs, study_on, study_min, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO UPDATE SET prefs = excluded.prefs, study_on = excluded.study_on, study_min = excluded.study_min, updated_at = excluded.updated_at`,
    )
    .bind(userId, JSON.stringify(prefs), prefs.study ? 1 : 0, minutesOf(prefs.studyAt) ?? 0, now)
    .run();
}

/**
 * Saves only the switches in `patch` on top of what is stored, in one statement, so two quick
 * changes (two requests at once) never overwrite each other. `full` is the whole preferences
 * object the patch gives on top of the old ones (used when nothing is stored yet).
 */
export async function patchPrefs(db: D1Database, userId: string, full: NoticePrefs, patch: Partial<NoticePrefs>, now = Date.now()): Promise<void> {
  const study = 'study' in patch ? (patch.study ? 1 : 0) : null;
  const studyMin = 'studyAt' in patch ? (minutesOf(patch.studyAt as string) ?? 0) : null;
  await db
    .prepare(
      `INSERT INTO notice_pref (user_id, prefs, study_on, study_min, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO UPDATE SET prefs = json_patch(notice_pref.prefs, ?6),
         study_on = COALESCE(?7, notice_pref.study_on), study_min = COALESCE(?8, notice_pref.study_min), updated_at = ?5`,
    )
    .bind(userId, JSON.stringify(full), full.study ? 1 : 0, minutesOf(full.studyAt) ?? 0, now, JSON.stringify(patch), study, studyMin)
    .run();
}

const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/;

export function validPushToken(t: unknown): t is string {
  return typeof t === 'string' && EXPO_TOKEN.test(t);
}

export async function savePushToken(db: D1Database, userId: string, token: string, platform: string, now = Date.now()): Promise<void> {
  // A phone moves to the account that signed in last.
  await db
    .prepare(
      `INSERT INTO push_token (token, user_id, platform, updated_at)
       SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
       ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, updated_at = excluded.updated_at`,
    )
    .bind(token, userId, platform === 'android' ? 'android' : 'ios', now)
    .run();
}

export async function deletePushToken(db: D1Database, userId: string, token: string): Promise<void> {
  await db.prepare(`DELETE FROM push_token WHERE token = ? AND user_id = ?`).bind(token, userId).run();
}

// ---- sending ------------------------------------------------------------------------------------------

function appUrl(env: Env, href = '/kru'): string {
  try {
    return new URL(href, env.BETTER_AUTH_URL).toString();
  } catch {
    return '';
  }
}

async function sendPush(env: Env, userId: string, n: NoticeDraft): Promise<number> {
  const tokens = (await env.DB.prepare(`SELECT token FROM push_token WHERE user_id = ?`).bind(userId).all<{ token: string }>()).results.map((r) => r.token);
  if (!tokens.length) return 0;
  const res = await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(tokens.map((to) => ({ to, title: n.title, body: n.body, sound: 'default', data: { href: n.href ?? '/kru/notifications' } }))),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`expo ${res.status}`);
  }
  const out = (await res.json().catch(() => null)) as { data?: { status?: string; details?: { error?: string } }[] } | null;
  // A phone that uninstalled the app: forget its token.
  const gone = (out?.data ?? []).map((t, i) => (t?.details?.error === 'DeviceNotRegistered' ? tokens[i] : null)).filter((t): t is string => !!t);
  if (gone.length) await env.DB.batch(gone.map((t) => env.DB.prepare(`DELETE FROM push_token WHERE token = ?`).bind(t)));
  return tokens.length - gone.length;
}

/** A card like the canvas: the sticker on cream, the title, the line, a cocoa button. */
function lineMessage(env: Env, n: NoticeDraft): unknown {
  const art = n.art ?? NOTICE_ART[n.kind];
  const img = appUrl(env, `/mail/${art}.png`);
  return {
    type: 'flex',
    altText: `${n.title} · ${n.body}`.slice(0, 380),
    contents: {
      type: 'bubble',
      size: 'kilo',
      hero: { type: 'box', layout: 'vertical', backgroundColor: '#FFF1D0', paddingAll: '12px', contents: [{ type: 'image', url: img, size: 'sm', aspectMode: 'fit', aspectRatio: '1:1' }] },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          { type: 'text', text: n.title, weight: 'bold', size: 'lg', color: '#2B1A10', wrap: true },
          { type: 'text', text: n.body, size: 'md', color: '#5B4636', wrap: true },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{ type: 'button', style: 'primary', color: '#4A2C1C', height: 'sm', action: { type: 'uri', label: (n.go ?? 'เปิด BeeReady').slice(0, 20), uri: appUrl(env, n.href ?? '/kru/notifications') } }],
      },
    },
  };
}

async function sendLine(env: Env, userId: string, n: NoticeDraft): Promise<boolean> {
  if (!env.LINE_MESSAGING_TOKEN) return false;
  const acc = await env.DB.prepare(`SELECT account_id FROM account WHERE user_id = ? AND provider_id = 'line' LIMIT 1`).bind(userId).first<{ account_id: string }>();
  if (!acc) return false;
  const res = await fetch(LINE_PUSH_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.LINE_MESSAGING_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: acc.account_id, messages: [lineMessage(env, n)] }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => {});
  // 403 = the learner has not added the Official Account as a friend (or blocked it): nothing to do.
  if (!res.ok && res.status !== 403) throw new Error(`line ${res.status}`);
  return res.ok;
}

async function sendEmail(env: Env, userId: string, n: NoticeDraft, extra?: TeamExtra): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  const u = await env.DB.prepare(`SELECT email, is_anonymous FROM user WHERE id = ?`).bind(userId).first<{ email: string | null; is_anonymous: number | null }>();
  if (!u?.email || u.is_anonymous || !u.email.includes('@') || PLACEHOLDER_EMAIL.test(u.email)) return false;
  if (n.kind === 'team' && extra) await teamMessageMail(env, u.email, extra.message, extra.days, extra.until);
  else await noticeMail(env, u.email, n);
  return true;
}

type TeamExtra = { message: string; days: number; until: number };

export type NotifyResult = { created: boolean; push: number; line: boolean; email: boolean };

/**
 * Puts `n` in the learner's inbox (once per `dedupe`) and sends it on its channels. Returns what was
 * sent. `skipChannels`: inbox only (quiet hours, or a channel the caller already covered).
 */
export async function notify(
  env: Env,
  userId: string,
  n: NoticeDraft,
  opts: { dedupe?: string; now?: number; prefs?: NoticePrefs; inboxOnly?: boolean; team?: TeamExtra } = {},
): Promise<NotifyResult> {
  const now = opts.now ?? Date.now();
  const id = `ntc_${crypto.randomUUID()}`;
  const ins = await env.DB.prepare(
    `INSERT INTO notice (id, user_id, kind, title, body, go, href, art, dedupe, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?2)
     ON CONFLICT (user_id, dedupe) DO NOTHING`,
  )
    .bind(id, userId, n.kind, n.title, n.body, n.go ?? null, n.href ?? null, n.art ?? null, opts.dedupe ?? null, now)
    .run();
  const out: NotifyResult = { created: (ins.meta.changes ?? 0) > 0, push: 0, line: false, email: false };
  if (!out.created || opts.inboxOnly) return out;
  const prefs = opts.prefs ?? (await loadPrefs(env.DB, userId)).prefs;
  for (const ch of channelsFor(prefs, n.kind)) {
    try {
      if (ch === 'push') out.push = await sendPush(env, userId, n);
      else if (ch === 'line') out.line = await sendLine(env, userId, n);
      else out.email = await sendEmail(env, userId, n, opts.team);
    } catch (e) {
      // Counts only in logs: no user id, address or text.
      console.warn(JSON.stringify({ event: 'notice_send_failed', channel: ch, kind: n.kind, error: String(e).slice(0, 120) }));
    }
  }
  return out;
}

// ---- the scheduled job --------------------------------------------------------------------------------

type JobStats = Record<'study' | 'dates' | 'trial' | 'nudge', number>;

async function prefsOf(db: D1Database, ids: string[]): Promise<Map<string, NoticePrefs>> {
  const out = new Map<string, NoticePrefs>();
  if (!ids.length) return out;
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const rows = await db.prepare(`SELECT user_id, prefs FROM notice_pref WHERE user_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<{ user_id: string; prefs: string }>();
    for (const r of rows.results) {
      try {
        const p = parseNoticePrefs(JSON.parse(r.prefs));
        if (p.ok) out.set(r.user_id, p.prefs);
      } catch {
        /* default below */
      }
    }
  }
  return out;
}

/** Today's lesson in the learner's calendar: their own study mark first, else the suggested plan's. */
async function todaysLesson(ns: DurableObjectNamespace<UserProgress>, userId: string, today: string): Promise<{ title: string; id: string; plan: boolean } | null> {
  try {
    const store = storeFor(ns, userId);
    const [own, start] = await Promise.all([store.listMarks(), store.planStart(today)]);
    const official = officialMarks(activeOfficialDates());
    const exam = examCountdown([...official, ...own], today);
    const plan = exam ? suggestPlan(staticCatalog, ['a'], start, exam.day) : [];
    const pick = (marks: typeof own, isPlan: boolean) => {
      const m = expandMarks(marks, today, today).find((x) => x.type === 'study' && x.lessonId);
      const l = m ? staticCatalog.lessons.find((x) => x.id === m.lessonId) : null;
      return l ? { title: l.title, id: l.id, plan: isPlan } : null;
    };
    return pick(own, false) ?? pick(plan, true);
  } catch {
    return null;
  }
}

export async function runNoticeJob(env: Env, ns: DurableObjectNamespace<UserProgress>, now = Date.now()): Promise<JobStats> {
  await loadSettings(env.DB, now).catch(() => undefined);
  const stats: JobStats = { study: 0, dates: 0, trial: 0, nudge: 0 };
  const today = bangkokDay(now);
  const minute = Math.floor(((now + BKK) % DAY) / 60_000);
  const quiet = (p: NoticePrefs) => inQuietHours(p, minute);

  // 1. Study reminders whose time fell in the last hour and were not sent today (a missed run catches up).
  const from = minute - 59;
  const due = await env.DB.prepare(
    `SELECT p.user_id FROM notice_pref p
     WHERE p.study_on = 1 AND p.study_min <= ?1 AND p.study_min > ?2
       AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = p.user_id AND n.dedupe = ?3)
     LIMIT ?4`,
  )
    .bind(minute, from, `study:${today}`, PER_RUN)
    .all<{ user_id: string }>();
  const duePrefs = await prefsOf(env.DB, due.results.map((r) => r.user_id));
  for (const { user_id } of due.results) {
    const prefs = duePrefs.get(user_id) ?? DEFAULT_NOTICE_PREFS;
    if (quiet(prefs)) continue;
    const lesson = await todaysLesson(ns, user_id, today);
    if ((await notify(env, user_id, studyNotice(lesson), { dedupe: `study:${today}`, now, prefs })).created) stats.study++;
  }

  if (minute < DAILY_FROM_MIN || minute >= DAILY_TO_MIN) return stats;

  // 2. Official dates, 7 days and 1 day before: every ครูผู้ช่วย learner.
  for (const [d, n] of dueDateNotices(activeOfficialDates(), today)) {
    const key = `dates:${d.id}:${d.day}:${n}`;
    const rows = await env.DB.prepare(
      `SELECT k.user_id FROM kru_learner k WHERE EXISTS (SELECT 1 FROM user u WHERE u.id = k.user_id) AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = k.user_id AND n.dedupe = ?1) LIMIT ?2`,
    )
      .bind(key, PER_RUN)
      .all<{ user_id: string }>();
    const prefs = await prefsOf(env.DB, rows.results.map((r) => r.user_id));
    for (const { user_id } of rows.results) {
      const p = prefs.get(user_id) ?? DEFAULT_NOTICE_PREFS;
      if (quiet(p)) continue;
      // Switched off: still record it (inbox only), so it is not picked again every run.
      if ((await notify(env, user_id, datesNotice(d, n), { dedupe: key, now, prefs: p, inboxOnly: !p.dates })).created) stats.dates++;
    }
  }

  // 3. The free trial's last days (3 days left, then its last day), unless a pass covers them.
  const { trialDays } = promoConfig(env);
  const price = activePricing();
  for (const left of TRIAL_NOTICE_DAYS) {
    // Trial counts from joining ครูผู้ช่วย (kru_learner.added_at), like trialStatus: last day = start + trialDays - 1.
    const lastDay = addDays(today, left - 1);
    const startDay = addDays(lastDay, -(trialDays - 1));
    const startMs = Date.parse(`${startDay}T00:00:00Z`) - BKK;
    const key = `trial:${lastDay}:${left}`;
    const rows = await env.DB.prepare(
      `SELECT k.user_id FROM kru_learner k
       WHERE k.added_at >= ?1 AND k.added_at < ?2
         AND EXISTS (SELECT 1 FROM user u WHERE u.id = k.user_id)
         AND NOT EXISTS (SELECT 1 FROM pass s WHERE s.user_id = k.user_id AND s.revoked_at IS NULL AND s.expires_at > ?3)
         AND NOT EXISTS (SELECT 1 FROM promo_claim c WHERE c.user_id = k.user_id AND c.kind = 'promo' AND c.expires_at > ?3)
         AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = k.user_id AND n.dedupe = ?4)
       LIMIT ?5`,
    )
      .bind(startMs, startMs + DAY, Date.parse(`${lastDay}T00:00:00Z`) - BKK + DAY, key, PER_RUN)
      .all<{ user_id: string }>();
    const prefs = await prefsOf(env.DB, rows.results.map((r) => r.user_id));
    for (const { user_id } of rows.results) {
      const p = prefs.get(user_id) ?? DEFAULT_NOTICE_PREFS;
      if (quiet(p)) continue;
      if ((await notify(env, user_id, trialNotice(left, lastDay, price), { dedupe: key, now, prefs: p, inboxOnly: !p.trial })).created) stats.trial++;
    }
  }

  // 4. Nudge: practised or read within the last 30 days, but nothing for NUDGE_AFTER_DAYS days (and no nudge in as many days).
  const idleSince = now - NUDGE_AFTER_DAYS * DAY;
  const rows = await env.DB.prepare(
    `WITH act AS (
       SELECT user_id, MAX(t) AS last FROM (SELECT user_id, finished_at AS t FROM set_run UNION ALL SELECT user_id, read_at AS t FROM lesson_read) GROUP BY user_id
     )
     SELECT a.user_id FROM act a
     WHERE a.last < ?1 AND a.last > ?2
       AND EXISTS (SELECT 1 FROM user u WHERE u.id = a.user_id)
       AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = a.user_id AND n.kind = 'nudge' AND n.created_at > ?1)
       AND NOT EXISTS (SELECT 1 FROM notice_pref p WHERE p.user_id = a.user_id AND json_extract(p.prefs, '$.nudge') = 0)
     LIMIT ?3`,
  )
    .bind(idleSince, now - 30 * DAY, PER_RUN)
    .all<{ user_id: string }>();
  const nudgePrefs = await prefsOf(env.DB, rows.results.map((r) => r.user_id));
  for (const { user_id } of rows.results) {
    const p = nudgePrefs.get(user_id) ?? DEFAULT_NOTICE_PREFS;
    if (quiet(p)) continue;
    if ((await notify(env, user_id, nudgeNotice(), { dedupe: `nudge:${today}`, now, prefs: p })).created) stats.nudge++;
  }
  return stats;
}
