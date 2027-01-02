import {
  FREE_ATTEMPTS,
  FREE_EDUCATION,
  FREE_MAJORS,
  FREE_NICKNAME_MAX,
  FREE_RANK_MIN_PLAYERS,
  FREE_ROUND_QUESTIONS,
  type FreePlayerProfile,
  type FreeRankAllResponse,
  type FreeRankResponse,
  type FreeRankRow,
  type FreeRound,
  type FreeRoundGradeRequest,
  type FreeRoundGradeResponse,
  type FreeRoundResponse,
  PUBLIC_QUESTION_FIELDS,
  type Question,
} from '@beeready/shared';
import type { Hono } from 'hono';

import { checkableQuestion, practicePool } from './content';
import type { Env } from './env';
import { readJsonLimited } from './http';
import { kruQuestions } from './kru/content';

/**
 * The free round: one permanent public link / QR, no sign-in. Ten practice questions a day. The
 * visitor answers the whole set, then it is graded here (the browser never gets the answers before
 * that) and shows the right answers WITHOUT the reasons: the reasons are what signing up unlocks.
 * The round renews every day (Bangkok midnight); the page shows a countdown to the next one. The ten
 * questions of a round are ครูผู้ช่วย ภาค ก questions picked by the round number alone, so everyone
 * sees the same ones and a round never changes.
 */
export const ROUND_QUESTIONS = FREE_ROUND_QUESTIONS;
export const ROUND_MS = 86_400_000;
/** 2026-12-14 00:00 in Bangkok (UTC+7): round 0 starts here. */
export const ROUND_EPOCH = Date.UTC(2026, 11, 13, 17, 0, 0);

/**
 * Rounds that draw ครูผู้ช่วย ภาค ก questions are numbered day + KRU_ROUND_BASE. The plain day numbers
 * are the old ก.พ. rounds: a page opened before the switch can still submit its set and gets it
 * graded against the questions it showed, and its plays never mix with the new ranking.
 */
export const KRU_ROUND_BASE = 1000;
const dayOf = (round: number) => (round >= KRU_ROUND_BASE ? round - KRU_ROUND_BASE : round);
/**
 * Each subject is one fixed shuffled deck dealt in order, about 10 days without a repeat. The split
 * stays close to the exam's 50/25/25: 5 คิดวิเคราะห์, then 3 + 2 of the others, swapping every day.
 * `dealt` is how many of the deck went out before that day.
 */
const DECKS: { subjectId: string; dealt: (day: number) => number }[] = [
  { subjectId: 'a-analysis', dealt: (d) => 5 * d },
  { subjectId: 'a-english', dealt: (d) => 2 * d + Math.ceil(d / 2) },
  { subjectId: 'a-teacher', dealt: (d) => 2 * d + Math.floor(d / 2) },
];
/** The news topic (ความรู้รอบตัว) is left out: its answers change with the news. */
const deckOf = (subjectId: string) =>
  [...kruQuestions.values()].filter((q) => q.subjectId === subjectId && q.topicId !== 'a-teacher-current').map((q) => q.id).sort();

let cachedShuffledDecks: string[][] | null = null;
let cachedPracticePool: string[] | null = null;
const roundIdsCache = new Map<number, string[]>();
const roundCache = new Map<number, FreeRound>();
const ROUND_CACHE_MAX = 16;

function shuffledDecks(): string[][] {
  if (!cachedShuffledDecks) {
    cachedShuffledDecks = DECKS.map(({ subjectId }, i) => shuffled(i, deckOf(subjectId)));
  }
  return cachedShuffledDecks;
}

function cachedPracticeIds(): string[] {
  if (!cachedPracticePool) cachedPracticePool = practicePool();
  return cachedPracticePool;
}

export function roundAt(now: number): number {
  return KRU_ROUND_BASE + Math.max(0, Math.floor((now - ROUND_EPOCH) / ROUND_MS));
}

/** Small seeded generator (mulberry32): the same seed always gives the same sequence. */
function rng(seed: number): () => number {
  let a = (seed + 0x6d2b79f5) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(seed: number, pool: string[]): string[] {
  const ids = [...pool];
  const next = rng(seed * 7919 + 17);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return ids;
}

export function roundIds(round: number): string[] {
  const cached = roundIdsCache.get(round);
  if (cached) return cached;
  let result: string[];
  if (round < KRU_ROUND_BASE) {
    result = shuffled(round, cachedPracticeIds()).slice(0, ROUND_QUESTIONS);
  } else {
    const day = dayOf(round);
    const decks = shuffledDecks();
    const ids = DECKS.flatMap(({ dealt }, i) => {
      const deck = decks[i]!;
      return Array.from({ length: dealt(day + 1) - dealt(day) }, (_, k) => deck[(dealt(day) + k) % deck.length]!);
    });
    result = shuffled(round, ids);
  }
  if (roundIdsCache.size >= ROUND_CACHE_MAX) {
    const oldest = roundIdsCache.keys().next().value;
    if (oldest !== undefined) roundIdsCache.delete(oldest);
  }
  roundIdsCache.set(round, result);
  return result;
}

function roundQuestion(id: string) {
  return kruQuestions.get(id) ?? checkableQuestion(id);
}

function publicQuestion(id: string): Question {
  const q = roundQuestion(id) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_QUESTION_FIELDS) if (q[k] !== undefined) out[k] = q[k];
  return out as unknown as Question;
}

function roundOf(round: number): FreeRound {
  const cached = roundCache.get(round);
  if (cached) return cached;
  const built: FreeRound = {
    round,
    startsAt: ROUND_EPOCH + dayOf(round) * ROUND_MS,
    endsAt: ROUND_EPOCH + (dayOf(round) + 1) * ROUND_MS,
    questions: roundIds(round).map(publicQuestion),
  };
  if (roundCache.size >= ROUND_CACHE_MAX) {
    const oldest = roundCache.keys().next().value;
    if (oldest !== undefined) roundCache.delete(oldest);
  }
  roundCache.set(round, built);
  return built;
}


/**
 * The ranking time is the Worker's own clock, never the browser's. "เริ่มทำ" asks for a start token
 * (the round, player id when provided, and the moment, signed with the Worker's secret); the grade
 * request sends it back, and the time taken is now minus that moment. A set cannot be sent faster
 * than a person can read it (MIN_MS_PER_QUESTION each), and a play without a valid elapsed token
 * bound to that player is neither ranked nor shown answerIndex.
 */
export const MIN_MS_PER_QUESTION = 1500;

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`free-round:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function freeStartToken(secret: string, round: number, startedAt: number, player?: string | null): Promise<string> {
  const bound = cleanPlayer(player);
  const body = bound ? `${round}.${startedAt}.${bound}` : `${round}.${startedAt}`;
  return `${body}.${await hmacHex(secret, body)}`;
}

/** The moment a valid token for this round (and player, when bound/supplied) was issued, or null. */
export async function freeStartedAt(secret: string, round: number, token: unknown, player?: string | null): Promise<number | null> {
  if (typeof token !== 'string' || token.length > 200) return null;
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [r, at] = parts as [string, string];
  if (Number(r) !== round || !/^\d{10,16}$/.test(at)) return null;
  const reqPlayer = cleanPlayer(player);
  let body: string;
  let mac: string;
  if (parts.length === 4) {
    const bound = parts[2]!;
    mac = parts[3]!;
    if (!reqPlayer || bound !== reqPlayer) return null;
    body = `${r}.${at}.${bound}`;
  } else {
    // An unbound token cannot be redeemed for a named player (prevents cross-player token sharing).
    if (reqPlayer) return null;
    mac = parts[2]!;
    body = `${r}.${at}`;
  }
  const want = await hmacHex(secret, body);
  if (want.length !== mac.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ mac.charCodeAt(i);
  return diff === 0 ? Number(at) : null;
}

type FreeGradeResultItem = Omit<FreeRoundGradeResponse['results'][number], 'answerIndex'> & { answerIndex?: number };

export function freeRoundRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/free-round', async (c) => {
    const now = Date.now();
    const r = roundAt(now);
    const current = roundOf(r);
    const ttl = Math.min(30, Math.max(1, Math.floor((current.endsAt - now) / 1000)));
    const cacheKey = new Request(new URL(`/__cache/free-round?r=${r}`, c.req.url).toString(), { method: 'GET' });
    let cache: Cache | undefined;
    try {
      cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
      const hit = cache ? await cache.match(cacheKey) : undefined;
      if (hit) return hit;
    } catch {
      cache = undefined;
    }
    const body: FreeRoundResponse = { current, previous: r > KRU_ROUND_BASE ? roundOf(r - 1) : null, now };
    // Same for everyone for a while: a short public cache keeps a QR-scan crowd off the Worker.
    const res = c.json(body, 200, { 'Cache-Control': `public, max-age=${ttl}` });
    if (cache) {
      try {
        let execCtx: { waitUntil(p: Promise<unknown>): void } | undefined;
        try {
          execCtx = c.executionCtx;
        } catch {
          execCtx = undefined;
        }
        const put = cache.put(cacheKey, res.clone()).catch(() => {});
        if (execCtx) execCtx.waitUntil(put);
        else await put;
      } catch {
        // Ignore cache write errors in environments without Cache API support.
      }
    }
    return res;
  });

  app.post('/free-round/start', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    if (!(await c.env.ANSWER_CHECK_LIMIT.limit({ key: `free-start:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const parsed = await readJsonLimited<{ player?: unknown }>(c.req.raw, 4096, {});
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_body' }, parsed.tooLarge ? 413 : 400);
    const player = cleanPlayer(parsed.data?.player);
    const now = Date.now();
    const round = roundAt(now);
    return c.json({ round, token: await freeStartToken(c.env.BETTER_AUTH_SECRET, round, now, player) }, 200, { 'Cache-Control': 'no-store' });
  });

  app.post('/free-round/grade', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    // Tighter cap (TUTOR_USER_LIMIT = 20/min) than ANSWER_CHECK_LIMIT (60/min) to slow answer scraping.
    if (!(await c.env.TUTOR_USER_LIMIT.limit({ key: `free-grade:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const parsed = await readJsonLimited<Partial<FreeRoundGradeRequest>>(c.req.raw, 16 * 1024);
    if (!parsed.ok) {
      return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_answers' }, parsed.tooLarge ? 413 : 400);
    }
    const body = parsed.data;
    const now = Date.now();
    const r = roundAt(now);
    if (typeof body?.round !== 'number' || !Number.isInteger(body.round) || body.round < 0 || ![r, r - 1].some((x) => body.round === x || body.round === dayOf(x))) {
      return c.json({ error: 'round_over' }, 404);
    }
    const ids = roundIds(body.round);
    const answers = body.answers;
    if (!Array.isArray(answers) || answers.length !== ids.length) return c.json({ error: 'invalid_answers' }, 400);
    // With a valid player-bound start token the time is the Worker's own. A set sent faster than a
    // person can read it (or with no valid player-bound token) is graded but never ranked and omits
    // answerIndex, so tapping through to see the score still works without leaking keys.
    const player = cleanPlayer(body.player);
    const startedAt = await freeStartedAt(c.env.BETTER_AUTH_SECRET, body.round, body.token, player);
    const elapsed = startedAt === null ? null : now - startedAt;
    const takenMs = elapsed !== null && elapsed >= MIN_MS_PER_QUESTION * ids.length ? elapsed : null;
    const includeKey = takenMs !== null;
    const results: FreeGradeResultItem[] = [];
    for (let i = 0; i < ids.length; i++) {
      const q = roundQuestion(ids[i]!)!;
      const choice = answers[i];
      if (choice !== null && (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= q.choices.length)) {
        return c.json({ error: 'invalid_choice' }, 400);
      }
      results.push({
        questionId: ids[i]!,
        correct: choice === q.answerIndex,
        ...(includeKey ? { answerIndex: q.answerIndex } : {}),
      });
    }
    const out: Omit<FreeRoundGradeResponse, 'results'> & { results: FreeGradeResultItem[] } = { results };
    // The daily ranking: the first play of today's set by this visitor counts (a retake doesn't).
    if (player && body.round === r && takenMs !== null) {
      const score = results.filter((x) => x.correct).length;
      const ms = Math.min(takenMs, 6 * 3_600_000);
      const p = cleanProfile(body.profile);
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO free_play (round, player, nickname, education, major, attempt, score, ms, answers, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
        .bind(r, player, p.nickname, p.education, p.major, p.attempt, score, ms, JSON.stringify(answers), now)
        .run();
      out.rank = await rankOf(c.env, r, player);
    }
    return c.json(out, 200, { 'Cache-Control': 'no-store' });
  });

  // Today's ranking for one visitor: a same-day return opens straight on it.
  app.get('/free-round/rank', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    if (!(await c.env.ANSWER_CHECK_LIMIT.limit({ key: `free-rank:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const player = cleanPlayer(c.req.query('player'));
    const body = await rankOf(c.env, roundAt(Date.now()), player);
    return c.json(body, 200, { 'Cache-Control': 'no-store' });
  });

  // The whole ranking ("ดูทั้งหมด"), 50 a page, optionally one major. Only once it is open.
  app.get('/free-round/rank/all', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    if (!(await c.env.ANSWER_CHECK_LIMIT.limit({ key: `free-rank:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const r = roundAt(Date.now());
    const player = cleanPlayer(c.req.query('player'));
    const majorQ = c.req.query('major');
    const major = (FREE_MAJORS as readonly string[]).includes(majorQ ?? '') ? majorQ! : null;
    const offset = Math.max(0, Math.min(5_000, Math.floor(Number(c.req.query('offset')) || 0)));
    const db = c.env.DB;
    const where = major ? 'round = ?1 AND major = ?2' : 'round = ?1';
    const args = major ? [r, major] : [r];
    const min = minPlayers(c.env);
    const stmts: D1PreparedStatement[] = [
      db.prepare(`SELECT COUNT(*) AS n FROM free_play WHERE ${where}`).bind(...args),
    ];
    const allIdx = major ? stmts.push(db.prepare(`SELECT COUNT(*) AS n FROM free_play WHERE round = ?1`).bind(r)) - 1 : 0;
    const rowsIdx =
      stmts.push(
        db
          .prepare(`SELECT player, nickname, score, ms FROM free_play WHERE ${where} ORDER BY score DESC, ms ASC, created_at ASC LIMIT 50 OFFSET ?${args.length + 1}`)
          .bind(...args, offset),
      ) - 1;
    const mineIdx = player
      ? stmts.push(
          db.prepare(`SELECT nickname, score, ms, created_at, major FROM free_play WHERE round = ?1 AND player = ?2`).bind(r, player),
        ) - 1
      : -1;
    const batch = await db.batch(stmts);
    const total = (batch[0]!.results[0] as { n: number } | undefined)?.n ?? 0;
    const all = (batch[allIdx]!.results[0] as { n: number } | undefined)?.n ?? 0;
    if (all < min) return c.json({ round: r, total, rows: [], me: null, nextOffset: null } satisfies FreeRankAllResponse, 200, { 'Cache-Control': 'no-store' });
    const results = (batch[rowsIdx]!.results ?? []) as { player: string; nickname: string; score: number; ms: number }[];
    const rows: FreeRankRow[] = results.map((x, i) => ({ rank: offset + i + 1, nickname: x.nickname, score: x.score, ms: x.ms, ...(x.player === player ? { me: true } : {}) }));
    let me: FreeRankRow | null = null;
    if (mineIdx >= 0) {
      const mine = (batch[mineIdx]!.results[0] as { nickname: string; score: number; ms: number; created_at: number; major: string | null } | undefined) ?? null;
      if (mine && (!major || mine.major === major)) {
        const onPage = rows.find((x) => x.me);
        if (onPage) {
          me = { rank: onPage.rank, nickname: mine.nickname, score: mine.score, ms: mine.ms, me: true };
        } else {
          // Same order as the list: more right, then faster, then earlier — split into 3 index-range scans.
          const n = args.length;
          const above = await db
            .prepare(
              `SELECT
                 (SELECT COUNT(*) FROM free_play WHERE ${where} AND score > ?${n + 1}) +
                 (SELECT COUNT(*) FROM free_play WHERE ${where} AND score = ?${n + 1} AND ms < ?${n + 2}) +
                 (SELECT COUNT(*) FROM free_play WHERE ${where} AND score = ?${n + 1} AND ms = ?${n + 2} AND created_at < ?${n + 3}) AS n`,
            )
            .bind(...args, mine.score, mine.ms, mine.created_at)
            .first<{ n: number }>();
          me = { rank: (above?.n ?? 0) + 1, nickname: mine.nickname, score: mine.score, ms: mine.ms, me: true };
        }
      }
    }
    const body: FreeRankAllResponse = { round: r, total, rows, me, nextOffset: offset + rows.length < total ? offset + rows.length : null };
    return c.json(body, 200, { 'Cache-Control': 'no-store' });
  });
}

function minPlayers(env: Env): number {
  const n = Number(env.FREE_RANK_MIN);
  return Number.isInteger(n) && n >= 1 ? n : FREE_RANK_MIN_PLAYERS;
}

/** A visitor id from the browser: letters, digits, - and _, 8 to 64 long. */
function cleanPlayer(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null;
}

/** The prescreen answers, kept only when they are one of the offered choices. */
export function cleanProfile(p: unknown): { nickname: string; education: string | null; major: string | null; attempt: string | null } {
  const o = (p && typeof p === 'object' ? p : {}) as FreePlayerProfile;
  const pick = (v: unknown, list: readonly string[]) => (typeof v === 'string' && list.includes(v) ? v : null);
  // No control or bidi characters; at most 20 characters; a skipped name shows as ว่าที่ครู.
  const name =
    typeof o.nickname === 'string'
      ? [...o.nickname.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, FREE_NICKNAME_MAX).join('')
      : '';
  // A name must hold at least one letter or digit (a Thai consonant, a Latin letter or a digit):
  // only vowel or tone marks, or only symbols, shows as ว่าที่ครู.
  const readable = /[\u0E01-\u0E2E\p{Script=Latin}\p{N}]/u.test(name);
  return { nickname: name && readable ? name : 'ว่าที่ครู', education: pick(o.education, FREE_EDUCATION), major: pick(o.major, FREE_MAJORS), attempt: pick(o.attempt, FREE_ATTEMPTS) };
}

/** The ranking as one visitor sees it: their place, how many they beat, and the top 7 once open. */
async function rankOf(env: Env, round: number, player: string | null): Promise<FreeRankResponse> {
  const db = env.DB;
  const min = minPlayers(env);
  const stmts: D1PreparedStatement[] = [
    db.prepare(`SELECT COUNT(*) AS n FROM free_play WHERE round = ?1`).bind(round),
    db.prepare(`SELECT player, nickname, score, ms FROM free_play WHERE round = ?1 ORDER BY score DESC, ms ASC, created_at ASC LIMIT 7`).bind(round),
  ];
  if (player) {
    stmts.push(
      db.prepare(`SELECT nickname, score, ms, created_at, answers FROM free_play WHERE round = ?1 AND player = ?2`).bind(round, player),
    );
  }
  const firstBatch = await db.batch(stmts);
  const total = (firstBatch[0]!.results[0] as { n: number } | undefined)?.n ?? 0;
  const open = total >= min;
  const topRows = (firstBatch[1]!.results ?? []) as { player: string; nickname: string; score: number; ms: number }[];
  const top: FreeRankRow[] = open
    ? topRows.map((x, i) => ({ rank: i + 1, nickname: x.nickname, score: x.score, ms: x.ms, ...(x.player === player ? { me: true } : {}) }))
    : [];

  let me: FreeRankResponse['me'] = null;
  let gainForOneMore = 0;
  if (player) {
    const mine = (firstBatch[2]?.results[0] as { nickname: string; score: number; ms: number; created_at: number; answers: string } | undefined) ?? null;
    if (mine) {
      const rankStmts: D1PreparedStatement[] = [
        db
          .prepare(
            `SELECT
               (SELECT COUNT(*) FROM free_play WHERE round = ?1 AND score > ?2) +
               (SELECT COUNT(*) FROM free_play WHERE round = ?1 AND score = ?2 AND ms < ?3) +
               (SELECT COUNT(*) FROM free_play WHERE round = ?1 AND score = ?2 AND ms = ?3 AND created_at < ?4) AS n`,
          )
          .bind(round, mine.score, mine.ms, mine.created_at),
      ];
      if (mine.score < ROUND_QUESTIONS) {
        // Player's own score is strictly below score + 1, so no player != exclusion is needed.
        rankStmts.push(
          db
            .prepare(
              `SELECT
                 (SELECT COUNT(*) FROM free_play WHERE round = ?1 AND score > ?2) +
                 (SELECT COUNT(*) FROM free_play WHERE round = ?1 AND score = ?2 AND ms < ?3) AS n`,
            )
            .bind(round, mine.score + 1, mine.ms),
        );
      }
      const rankBatch = await db.batch(rankStmts);
      const rank = ((rankBatch[0]!.results[0] as { n: number } | undefined)?.n ?? 0) + 1;
      if (rankBatch[1]) {
        const better = (rankBatch[1].results[0] as { n: number } | undefined)?.n ?? 0;
        gainForOneMore = Math.max(0, rank - (better + 1));
      }
      let answers: (number | null)[] = [];
      try {
        answers = JSON.parse(mine.answers) as (number | null)[];
      } catch {
        answers = [];
      }
      me = {
        rank,
        nickname: mine.nickname,
        score: mine.score,
        ms: mine.ms,
        me: true,
        beatPct: total > 1 ? Math.floor(((total - rank) / total) * 100) : 0,
        questions: ROUND_QUESTIONS,
        answers,
      };
    }
  }
  return { round, total, minPlayers: min, open, me, gainForOneMore, top };
}

/** How long a day's free-round rows (nickname, answers, score) are kept. The privacy page says 90 days. */
export const FREE_PLAY_DAYS = 90;

/** Deletes free-round rows older than FREE_PLAY_DAYS, at most `limit` per run. Returns how many went. */
export async function pruneFreePlays(db: D1Database, now = Date.now(), limit = 5000): Promise<number> {
  const cutoff = now - FREE_PLAY_DAYS * 86_400_000;
  const res = await db
    .prepare(`DELETE FROM free_play WHERE rowid IN (SELECT rowid FROM free_play WHERE created_at < ?1 LIMIT ?2)`)
    .bind(cutoff, limit)
    .run();
  return res.meta.changes ?? 0;
}
