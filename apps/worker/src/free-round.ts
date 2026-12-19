import {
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

/**
 * The free round: one permanent public link / QR, no sign-in. Ten practice questions a day. The
 * visitor answers the whole set, then it is graded here (the browser never gets the answers before
 * that) and shows the right answers WITHOUT the reasons: the reasons are what signing up unlocks.
 * The round renews every day (Bangkok midnight); the page shows a countdown to the next one. The ten
 * questions of a round are a fixed shuffle of the practice pool seeded by the round number, so
 * everyone sees the same ones and a round never changes.
 */
export const ROUND_QUESTIONS = 10;
export const ROUND_MS = 86_400_000;
/** 2026-12-14 00:00 in Bangkok (UTC+7): round 0 starts here. */
export const ROUND_EPOCH = Date.UTC(2026, 11, 13, 17, 0, 0);

export function roundAt(now: number): number {
  return Math.max(0, Math.floor((now - ROUND_EPOCH) / ROUND_MS));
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

export function roundIds(round: number, pool: string[] = practicePool()): string[] {
  const ids = [...pool];
  const next = rng(round * 7919 + 17);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return ids.slice(0, ROUND_QUESTIONS);
}

function publicQuestion(id: string): Question {
  const q = checkableQuestion(id) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_QUESTION_FIELDS) if (q[k] !== undefined) out[k] = q[k];
  return out as unknown as Question;
}

function roundOf(round: number): FreeRound {
  return {
    round,
    startsAt: ROUND_EPOCH + round * ROUND_MS,
    endsAt: ROUND_EPOCH + (round + 1) * ROUND_MS,
    questions: roundIds(round).map(publicQuestion),
  };
}

export function freeRoundRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/free-round', (c) => {
    const now = Date.now();
    const r = roundAt(now);
    const body: FreeRoundResponse = { current: roundOf(r), previous: r > 0 ? roundOf(r - 1) : null, now };
    // Same for everyone for a while: a short public cache keeps a QR-scan crowd off the Worker.
    return c.json(body, 200, { 'Cache-Control': 'public, max-age=30' });
  });

  app.post('/free-round/grade', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    if (!(await c.env.ANSWER_CHECK_LIMIT.limit({ key: `free:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const parsed = await readJsonLimited<Partial<FreeRoundGradeRequest>>(c.req.raw, 16 * 1024);
    if (!parsed.ok) {
      return c.json({ error: parsed.tooLarge ? 'payload_too_large' : 'invalid_answers' }, parsed.tooLarge ? 413 : 400);
    }
    const body = parsed.data;
    const r = roundAt(Date.now());
    if (typeof body?.round !== 'number' || !Number.isInteger(body.round) || body.round < 0 || (body.round !== r && body.round !== r - 1)) {
      return c.json({ error: 'round_over' }, 404);
    }
    const ids = roundIds(body.round);
    const answers = body.answers;
    if (!Array.isArray(answers) || answers.length !== ids.length) return c.json({ error: 'invalid_answers' }, 400);
    const results: FreeRoundGradeResponse['results'] = [];
    for (let i = 0; i < ids.length; i++) {
      const q = checkableQuestion(ids[i]!)!;
      const choice = answers[i];
      if (choice !== null && (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= q.choices.length)) {
        return c.json({ error: 'invalid_choice' }, 400);
      }
      results.push({ questionId: ids[i]!, correct: choice === q.answerIndex, answerIndex: q.answerIndex });
    }
    const out: FreeRoundGradeResponse = { results };
    return c.json(out, 200, { 'Cache-Control': 'no-store' });
  });
}
