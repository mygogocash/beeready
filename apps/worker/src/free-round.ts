import {
  type FreeRound,
  type FreeRoundCheckResponse,
  type FreeRoundResponse,
  PUBLIC_QUESTION_FIELDS,
  type Question,
} from '@beeready/shared';
import type { Hono } from 'hono';

import { checkableQuestion, practicePool } from './content';
import type { Env } from './env';

/**
 * The free round: one permanent public link / QR, no sign-in. Five practice questions, answered one
 * by one with the เฉลย checked here (the browser never gets the answers). The round renews every two
 * days (Bangkok midnight); the page shows a countdown to the next one and the previous round, then
 * asks the visitor to sign up. The five questions of a round are a fixed shuffle of the practice
 * pool seeded by the round number, so everyone sees the same ones and a round never changes.
 */
export const ROUND_QUESTIONS = 5;
export const ROUND_MS = 2 * 86_400_000;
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

  app.post('/free-round/check', async (c) => {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
    if (!(await c.env.ANSWER_CHECK_LIMIT.limit({ key: `free:${ip}` })).success) {
      return c.json({ error: 'too_many_checks' }, 429, { 'Retry-After': '60' });
    }
    const body = (await c.req.json().catch(() => null)) as { round?: unknown; questionId?: unknown; choice?: unknown } | null;
    const r = roundAt(Date.now());
    if (typeof body?.round !== 'number' || (body.round !== r && body.round !== r - 1)) return c.json({ error: 'round_over' }, 404);
    if (typeof body.questionId !== 'string' || !roundIds(body.round).includes(body.questionId)) return c.json({ error: 'not_in_round' }, 404);
    const q = checkableQuestion(body.questionId)!;
    if (typeof body.choice !== 'number' || !Number.isInteger(body.choice) || body.choice < 0 || body.choice >= q.choices.length) {
      return c.json({ error: 'invalid_choice' }, 400);
    }
    const out: FreeRoundCheckResponse = { correct: body.choice === q.answerIndex, answerIndex: q.answerIndex, explanation: q.explanation };
    return c.json(out, 200, { 'Cache-Control': 'no-store' });
  });
}
