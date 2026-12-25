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
  const [rowsRes, unreadRes] = await db.batch([
    db.prepare(`SELECT ${ROW_COLS} FROM notice WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`).bind(userId, limit),
    db.prepare(`SELECT COUNT(*) AS n FROM notice WHERE user_id = ? AND read_at IS NULL`).bind(userId),
  ]);
  const unread = (unreadRes!.results[0] as { n: number } | undefined)?.n ?? 0;
  return { items: (rowsRes!.results as NoticeRow[]).map(toNotice), unread };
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

export function parseStoredPrefs(rawJson: string | null | undefined): { prefs: NoticePrefs; saved: boolean } {
  if (!rawJson) return { prefs: { ...DEFAULT_NOTICE_PREFS }, saved: false };
  let raw: unknown = null;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    raw = null;
  }
  const parsed = raw ? parseNoticePrefs(raw) : null;
  return { prefs: parsed?.ok ? parsed.prefs : { ...DEFAULT_NOTICE_PREFS }, saved: true };
}

export async function loadPrefs(db: D1Database, userId: string): Promise<{ prefs: NoticePrefs; saved: boolean }> {
  const row = await db.prepare(`SELECT prefs FROM notice_pref WHERE user_id = ?`).bind(userId).first<{ prefs: string }>();
  return parseStoredPrefs(row?.prefs);
}

export async function savePrefs(db: D1Database, userId: string, prefs: NoticePrefs, now = Date.now()): Promise<void> {
  const quietFromMin = minutesOf(prefs.quietFrom) ?? 0;
  const quietToMin = minutesOf(prefs.quietTo) ?? 0;
  await db
    .prepare(
      `INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO UPDATE SET
         prefs = excluded.prefs,
         study_on = excluded.study_on,
         study_min = excluded.study_min,
         quiet_on = excluded.quiet_on,
         quiet_from_min = excluded.quiet_from_min,
         quiet_to_min = excluded.quiet_to_min,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, JSON.stringify(prefs), prefs.study ? 1 : 0, minutesOf(prefs.studyAt) ?? 0, prefs.quiet ? 1 : 0, quietFromMin, quietToMin, now)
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
  const quiet = 'quiet' in patch ? (patch.quiet ? 1 : 0) : null;
  const quietFromMin = 'quietFrom' in patch ? (minutesOf(patch.quietFrom as string) ?? 0) : null;
  const quietToMin = 'quietTo' in patch ? (minutesOf(patch.quietTo as string) ?? 0) : null;
  await db
    .prepare(
      `INSERT INTO notice_pref (user_id, prefs, study_on, study_min, quiet_on, quiet_from_min, quiet_to_min, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM user WHERE id = ?1)
       ON CONFLICT (user_id) DO UPDATE SET prefs = json_patch(notice_pref.prefs, ?9),
         study_on = COALESCE(?10, notice_pref.study_on), study_min = COALESCE(?11, notice_pref.study_min),
         quiet_on = COALESCE(?12, notice_pref.quiet_on), quiet_from_min = COALESCE(?13, notice_pref.quiet_from_min),
         quiet_to_min = COALESCE(?14, notice_pref.quiet_to_min), updated_at = ?8`,
    )
    .bind(
      userId,
      JSON.stringify(full),
      full.study ? 1 : 0,
      minutesOf(full.studyAt) ?? 0,
      full.quiet ? 1 : 0,
      minutesOf(full.quietFrom) ?? 0,
      minutesOf(full.quietTo) ?? 0,
      now,
      JSON.stringify(patch),
      study,
      studyMin,
      quiet,
      quietFromMin,
      quietToMin,
    )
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

type ChannelTargets = {
  tokens: string[];
  lineAccountId: string | null;
  emailUser: { email: string | null; is_anonymous: number | null } | null;
};

function appUrl(env: Env, href = '/kru'): string {
  try {
    return new URL(href, env.BETTER_AUTH_URL).toString();
  } catch {
    return '';
  }
}

async function sendPush(env: Env, userId: string, n: NoticeDraft, preloadedTokens?: string[]): Promise<number> {
  const tokens =
    preloadedTokens ??
    (await env.DB.prepare(`SELECT token FROM push_token WHERE user_id = ?`).bind(userId).all<{ token: string }>()).results.map((r) => r.token);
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

async function sendLine(env: Env, userId: string, n: NoticeDraft, preloadedAccountId?: string | null): Promise<boolean> {
  if (!env.LINE_MESSAGING_TOKEN) return false;
  const accountId =
    preloadedAccountId !== undefined
      ? preloadedAccountId
      : ((await env.DB.prepare(`SELECT account_id FROM account WHERE user_id = ? AND provider_id = 'line' LIMIT 1`).bind(userId).first<{ account_id: string }>())?.account_id ?? null);
  if (!accountId) return false;
  const res = await fetch(LINE_PUSH_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.LINE_MESSAGING_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: accountId, messages: [lineMessage(env, n)] }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => {});
  // 403 = the learner has not added the Official Account as a friend (or blocked it): nothing to do.
  if (!res.ok && res.status !== 403) throw new Error(`line ${res.status}`);
  return res.ok;
}

async function sendEmail(
  env: Env,
  userId: string,
  n: NoticeDraft,
  extra?: TeamExtra,
  preloadedUser?: { email: string | null; is_anonymous: number | null } | null,
): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  const u =
    preloadedUser !== undefined
      ? preloadedUser
      : await env.DB.prepare(`SELECT email, is_anonymous FROM user WHERE id = ?`).bind(userId).first<{ email: string | null; is_anonymous: number | null }>();
  if (!u?.email || u.is_anonymous || !u.email.includes('@') || PLACEHOLDER_EMAIL.test(u.email)) return false;
  if (n.kind === 'team' && extra) await teamMessageMail(env, u.email, extra.message, extra.days, extra.until);
  else await noticeMail(env, u.email, n);
  return true;
}

type TeamExtra = { message: string; days: number; until: number };

export type NotifyResult = { created: boolean; push: number; line: boolean; email: boolean };

/**
 * Puts `n` in the learner's inbox (once per `dedupe`) and sends it on its channels. Returns what was
 * sent. `inboxOnly`: inbox only (quiet hours, or a channel the caller already covered).
 */
export async function notify(
  env: Env,
  userId: string,
  n: NoticeDraft,
  opts: { dedupe?: string; now?: number; prefs?: NoticePrefs; inboxOnly?: boolean; team?: TeamExtra; targets?: ChannelTargets } = {},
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
      if (ch === 'push') out.push = await sendPush(env, userId, n, opts.targets?.tokens);
      else if (ch === 'line') out.line = await sendLine(env, userId, n, opts.targets?.lineAccountId);
      else out.email = await sendEmail(env, userId, n, opts.team, opts.targets?.emailUser);
    } catch (e) {
      // Counts only in logs: no user id, address or text.
      console.warn(JSON.stringify({ event: 'notice_send_failed', channel: ch, kind: n.kind, error: String(e).slice(0, 120) }));
    }
  }
  return out;
}

// ---- the scheduled job --------------------------------------------------------------------------------

type JobStats = Record<'study' | 'dates' | 'trial' | 'nudge', number>;

/** Conservative ceiling keeping one cron run well under Cloudflare's 1,000 subrequest limit. */
const MAX_CRON_SUBREQUESTS = 600;
const CHANNEL_CHUNK = 80;

/** SQL predicate: true when a non-null `notice_pref p` row is NOT in quiet hours at `minParam`. */
const notQuietSql = (minParam: string) =>
  `(p.quiet_on = 0
    OR p.quiet_from_min = p.quiet_to_min
    OR (p.quiet_from_min < p.quiet_to_min AND (${minParam} < p.quiet_from_min OR ${minParam} >= p.quiet_to_min))
    OR (p.quiet_from_min > p.quiet_to_min AND (${minParam} >= p.quiet_to_min AND ${minParam} < p.quiet_from_min)))`;

/** SQL predicate for a `LEFT JOIN notice_pref p`, falling back to `DEFAULT_NOTICE_PREFS` when absent. */
const notQuietJoinSql = (minParam: string, defaultAllowedParam: string) =>
  `((p.user_id IS NULL AND ${defaultAllowedParam} = 1) OR (p.user_id IS NOT NULL AND ${notQuietSql(minParam)}))`;

async function loadChannelTargets(env: Env, userIds: string[]): Promise<{ map: Map<string, ChannelTargets>; queries: number }> {
  const map = new Map<string, ChannelTargets>();
  if (!userIds.length) return { map, queries: 0 };
  for (const id of userIds) map.set(id, { tokens: [], lineAccountId: null, emailUser: null });
  let queries = 0;
  for (let i = 0; i < userIds.length; i += CHANNEL_CHUNK) {
    const chunk = userIds.slice(i, i + CHANNEL_CHUNK);
    const ph = chunk.map(() => '?').join(',');
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(`SELECT user_id, token FROM push_token WHERE user_id IN (${ph})`).bind(...chunk),
    ];
    if (env.LINE_MESSAGING_TOKEN) {
      stmts.push(
        env.DB.prepare(`SELECT user_id, account_id FROM account WHERE provider_id = 'line' AND user_id IN (${ph})`).bind(...chunk),
      );
    }
    if (env.RESEND_API_KEY) {
      stmts.push(
        env.DB.prepare(`SELECT id, email, is_anonymous FROM user WHERE id IN (${ph})`).bind(...chunk),
      );
    }
    const res = await env.DB.batch(stmts);
    queries += stmts.length;
    let idx = 0;
    for (const r of res[idx++]!.results as { user_id: string; token: string }[]) {
      map.get(r.user_id)?.tokens.push(r.token);
    }
    if (env.LINE_MESSAGING_TOKEN) {
      for (const r of res[idx++]!.results as { user_id: string; account_id: string }[]) {
        const entry = map.get(r.user_id);
        if (entry && !entry.lineAccountId) entry.lineAccountId = r.account_id;
      }
    }
    if (env.RESEND_API_KEY) {
      for (const r of res[idx++]!.results as { id: string; email: string | null; is_anonymous: number | null }[]) {
        const entry = map.get(r.id);
        if (entry) entry.emailUser = { email: r.email, is_anonymous: r.is_anonymous };
      }
    }
  }
  return { map, queries };
}

/** Today's lesson in the learner's calendar: their own study mark first, else the suggested plan's. */
async function todaysLesson(ns: DurableObjectNamespace<UserProgress>, userId: string, today: string): Promise<{ title: string; id: string; plan: boolean } | null> {
  try {
    const store = storeFor(ns, userId);
    const { marks: own, planStart: start } = await store.calendarData({ today });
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
  const defaultAllowed = inQuietHours(DEFAULT_NOTICE_PREFS, minute) ? 0 : 1;
  let subrequests = 1; // loadSettings

  const estimateChannelCost = (p: NoticePrefs, kind: NoticeKind, targets?: ChannelTargets): number => {
    let cost = 0;
    for (const ch of channelsFor(p, kind)) {
      if (ch === 'push' && (targets?.tokens.length ?? 0) > 0) cost += 1;
      else if (ch === 'line' && env.LINE_MESSAGING_TOKEN && targets?.lineAccountId) cost += 1;
      else if (ch === 'email' && env.RESEND_API_KEY && targets?.emailUser?.email && !targets.emailUser.is_anonymous && !PLACEHOLDER_EMAIL.test(targets.emailUser.email)) cost += 1;
    }
    return cost;
  };

  type DueRow = { user_id: string; prefs: string | null };

  // 1. Study reminders whose time fell in the last hour and were not sent today (a missed run catches up).
  const from = minute - 59;
  const due = await env.DB.prepare(
    `SELECT p.user_id, p.prefs FROM notice_pref p
     WHERE p.study_on = 1 AND p.study_min <= ?1 AND p.study_min > ?2
       AND ${notQuietSql('?1')}
       AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = p.user_id AND n.dedupe = ?3)
     ORDER BY p.study_min ASC, p.user_id ASC
     LIMIT ?4`,
  )
    .bind(minute, from, `study:${today}`, PER_RUN)
    .all<DueRow>();
  subrequests += 1;
  const studyEligible = due.results
    .map((r) => ({ user_id: r.user_id, prefs: parseStoredPrefs(r.prefs).prefs }))
    .filter((r) => !quiet(r.prefs));
  const studyTargets = await loadChannelTargets(env, studyEligible.map((r) => r.user_id));
  subrequests += studyTargets.queries;
  for (const { user_id, prefs } of studyEligible) {
    const targets = studyTargets.map.get(user_id);
    const est = 2 + estimateChannelCost(prefs, 'study', targets); // DO calendarData + INSERT notice + fetches
    if (subrequests + est > MAX_CRON_SUBREQUESTS) return stats;
    const lesson = await todaysLesson(ns, user_id, today);
    subrequests += 1;
    if ((await notify(env, user_id, studyNotice(lesson), { dedupe: `study:${today}`, now, prefs, targets })).created) stats.study++;
    subrequests += 1 + estimateChannelCost(prefs, 'study', targets);
  }

  if (minute < DAILY_FROM_MIN || minute >= DAILY_TO_MIN) return stats;

  // 2. Official dates, 7 days and 1 day before: every ครูผู้ช่วย learner.
  for (const [d, n] of dueDateNotices(activeOfficialDates(), today)) {
    if (subrequests >= MAX_CRON_SUBREQUESTS) return stats;
    const key = `dates:${d.id}:${d.day}:${n}`;
    const rows = await env.DB.prepare(
      `SELECT k.user_id, p.prefs FROM kru_learner k
       LEFT JOIN notice_pref p ON p.user_id = k.user_id
       WHERE EXISTS (SELECT 1 FROM user u WHERE u.id = k.user_id)
         AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = k.user_id AND n.dedupe = ?1)
         AND ${notQuietJoinSql('?2', '?3')}
       ORDER BY k.added_at ASC, k.user_id ASC
       LIMIT ?4`,
    )
      .bind(key, minute, defaultAllowed, PER_RUN)
      .all<DueRow>();
    subrequests += 1;
    const eligible = rows.results
      .map((r) => ({ user_id: r.user_id, prefs: parseStoredPrefs(r.prefs).prefs }))
      .filter((r) => !quiet(r.prefs));
    const dateTargets = await loadChannelTargets(env, eligible.filter((r) => r.prefs.dates).map((r) => r.user_id));
    subrequests += dateTargets.queries;
    for (const { user_id, prefs } of eligible) {
      const targets = dateTargets.map.get(user_id);
      const sendCost = prefs.dates ? estimateChannelCost(prefs, 'dates', targets) : 0;
      if (subrequests + 1 + sendCost > MAX_CRON_SUBREQUESTS) return stats;
      // Switched off: still record it (inbox only), so it is not picked again every run.
      if ((await notify(env, user_id, datesNotice(d, n), { dedupe: key, now, prefs, inboxOnly: !prefs.dates, targets })).created) stats.dates++;
      subrequests += 1 + sendCost;
    }
  }

  // 3. The free trial's last days (3 days left, then its last day), unless a pass covers them.
  const { trialDays } = promoConfig(env);
  const price = activePricing();
  for (const left of TRIAL_NOTICE_DAYS) {
    if (subrequests >= MAX_CRON_SUBREQUESTS) return stats;
    // Trial counts from joining ครูผู้ช่วย (kru_learner.added_at), like trialStatus: last day = start + trialDays - 1.
    const lastDay = addDays(today, left - 1);
    const startDay = addDays(lastDay, -(trialDays - 1));
    const startMs = Date.parse(`${startDay}T00:00:00Z`) - BKK;
    const key = `trial:${lastDay}:${left}`;
    const rows = await env.DB.prepare(
      `SELECT k.user_id, p.prefs FROM kru_learner k
       LEFT JOIN notice_pref p ON p.user_id = k.user_id
       WHERE k.added_at >= ?1 AND k.added_at < ?2
         AND EXISTS (SELECT 1 FROM user u WHERE u.id = k.user_id)
         AND NOT EXISTS (SELECT 1 FROM pass s WHERE s.user_id = k.user_id AND s.revoked_at IS NULL AND s.expires_at > ?3)
         AND NOT EXISTS (SELECT 1 FROM promo_claim c WHERE c.user_id = k.user_id AND c.kind = 'promo' AND c.expires_at > ?3)
         AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = k.user_id AND n.dedupe = ?4)
         AND ${notQuietJoinSql('?5', '?6')}
       ORDER BY k.added_at ASC, k.user_id ASC
       LIMIT ?7`,
    )
      .bind(startMs, startMs + DAY, Date.parse(`${lastDay}T00:00:00Z`) - BKK + DAY, key, minute, defaultAllowed, PER_RUN)
      .all<DueRow>();
    subrequests += 1;
    const eligible = rows.results
      .map((r) => ({ user_id: r.user_id, prefs: parseStoredPrefs(r.prefs).prefs }))
      .filter((r) => !quiet(r.prefs));
    const trialTargets = await loadChannelTargets(env, eligible.filter((r) => r.prefs.trial).map((r) => r.user_id));
    subrequests += trialTargets.queries;
    for (const { user_id, prefs } of eligible) {
      const targets = trialTargets.map.get(user_id);
      const sendCost = prefs.trial ? estimateChannelCost(prefs, 'trial', targets) : 0;
      if (subrequests + 1 + sendCost > MAX_CRON_SUBREQUESTS) return stats;
      if ((await notify(env, user_id, trialNotice(left, lastDay, price), { dedupe: key, now, prefs, inboxOnly: !prefs.trial, targets })).created) stats.trial++;
      subrequests += 1 + sendCost;
    }
  }

  // 4. Nudge: practised or read within the last 30 days, but nothing for NUDGE_AFTER_DAYS days (and no nudge in as many days).
  if (subrequests >= MAX_CRON_SUBREQUESTS) return stats;
  const idleSince = now - NUDGE_AFTER_DAYS * DAY;
  const thirtyDaysAgo = now - 30 * DAY;
  const rows = await env.DB.prepare(
    `WITH act AS (
       SELECT user_id, MAX(t) AS last FROM (
         SELECT user_id, finished_at AS t FROM set_run WHERE finished_at > ?2
         UNION ALL
         SELECT user_id, read_at AS t FROM lesson_read WHERE read_at > ?2
       ) GROUP BY user_id
     )
     SELECT a.user_id, p.prefs FROM act a
     LEFT JOIN notice_pref p ON p.user_id = a.user_id
     WHERE a.last < ?1 AND a.last > ?2
       AND EXISTS (SELECT 1 FROM user u WHERE u.id = a.user_id)
       AND NOT EXISTS (SELECT 1 FROM notice n WHERE n.user_id = a.user_id AND n.kind = 'nudge' AND n.created_at > ?1)
       AND (p.user_id IS NULL OR COALESCE(json_extract(p.prefs, '$.nudge'), 1) != 0)
       AND ${notQuietJoinSql('?3', '?4')}
     ORDER BY a.last ASC, a.user_id ASC
     LIMIT ?5`,
  )
    .bind(idleSince, thirtyDaysAgo, minute, defaultAllowed, PER_RUN)
    .all<DueRow>();
  subrequests += 1;
  const eligible = rows.results
    .map((r) => ({ user_id: r.user_id, prefs: parseStoredPrefs(r.prefs).prefs }))
    .filter((r) => r.prefs.nudge && !quiet(r.prefs));
  const nudgeTargets = await loadChannelTargets(env, eligible.map((r) => r.user_id));
  subrequests += nudgeTargets.queries;
  for (const { user_id, prefs } of eligible) {
    const targets = nudgeTargets.map.get(user_id);
    const sendCost = estimateChannelCost(prefs, 'nudge', targets);
    if (subrequests + 1 + sendCost > MAX_CRON_SUBREQUESTS) return stats;
    if ((await notify(env, user_id, nudgeNotice(), { dedupe: `nudge:${today}`, now, prefs, targets })).created) stats.nudge++;
    subrequests += 1 + sendCost;
  }
  return stats;
}
