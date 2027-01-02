/**
 * The live question bank for the admin ข้อสอบ pages (Bearer SETTINGS_WRITE_TOKEN; 404 without it):
 * the exam sets learners see now (R2 manifest merged with the bundled catalog) with counts per
 * subject and lesson, and one set's questions with their answers and เฉลย.
 */
import type { Hono } from 'hono';

import type { KruSetInfo } from '@beeready/shared';

import { logAdminAudit, requireAdminToken } from './admin-stats';
import type { Env } from './env';
import { bundledSetQuestionIds, kruQuestions } from './kru/content';
import { loadKruR2Manifest, loadKruR2Track, resolveKruCatalog, resolveSetContent } from './kru/content-r2';

const noStore = { 'Cache-Control': 'private, no-store' };

export type AdminBankSet = Pick<KruSetInfo, 'id' | 'partId' | 'kind' | 'subjectId' | 'majorId' | 'number' | 'title' | 'questionCount'> & { lessonId?: string };

function bankSet(s: KruSetInfo, questionCount = s.questionCount): AdminBankSet {
  // Lesson sets (kind 'lesson') name their lesson; read it loosely so older catalogs still type-check.
  const lessonId = (s as { lessonId?: unknown }).lessonId;
  return {
    ...(typeof lessonId === 'string' ? { lessonId } : {}),
    id: s.id,
    partId: s.partId,
    kind: s.kind,
    ...(s.subjectId ? { subjectId: s.subjectId } : {}),
    ...(s.majorId ? { majorId: s.majorId } : {}),
    number: s.number,
    title: s.title,
    questionCount,
  };
}
export type AdminBank = {
  source: 'r2' | 'bundled';
  version: string | null;
  updatedAt: string | null;
  totalQuestions: number;
  sets: AdminBankSet[];
  bySubject: Record<string, number>;
  byTopic: Record<string, number>;
};
type BankCache = { bank: AdminBank; members: Map<string, string[]> };

// Counting every live track's questions reads them all, so the answer is kept per manifest version.
let cached: { key: string; at: number; value: BankCache } | null = null;
const CACHE_MS = 5 * 60_000;

export function resetAdminBankCache(): void {
  cached = null;
}

async function adminBank(env: Env): Promise<BankCache> {
  const resolved = await resolveKruCatalog(env);
  const key = `${resolved.source}:${resolved.version ?? ''}:${resolved.updatedAt ?? ''}`;
  if (cached && cached.key === key && Date.now() - cached.at < CACHE_MS) return cached.value;

  const sets = resolved.catalog.sets.map((s) => bankSet(s));
  const bySubject: Record<string, number> = {};
  const byTopic: Record<string, number> = {};
  const add = (q: { subjectId: string; topicId?: string }) => {
    bySubject[q.subjectId] = (bySubject[q.subjectId] ?? 0) + 1;
    if (q.topicId) byTopic[q.topicId] = (byTopic[q.topicId] ?? 0) + 1;
  };

  // Which questions each set holds, for reports per set and the question-id search.
  const members = new Map<string, string[]>();
  for (const s of resolved.catalog.sets) {
    const ids = bundledSetQuestionIds(s.id);
    if (ids) members.set(s.id, ids);
  }

  let totalQuestions = 0;
  const manifest = resolved.source === 'r2' ? await loadKruR2Manifest(env) : null;
  if (manifest) {
    const live = manifest.tracks.filter((t) => !t.retired);
    const byTrack = new Map<string, { id: string; subjectId: string }[]>();
    for (let i = 0; i < live.length; i += 10) {
      const batch = live.slice(i, i + 10);
      const shards = await Promise.all(batch.map((t) => loadKruR2Track(env, t.id, t, Date.now(), { cache: false })));
      shards.forEach((shard, j) => {
        const qs = shard?.questions ?? [];
        byTrack.set(batch[j]!.id, qs.map((q) => ({ id: q.id, subjectId: q.subjectId })));
        for (const q of qs) (add(q), totalQuestions++);
      });
    }
    for (const s of manifest.sets) {
      const track = byTrack.get(manifest.setTracks?.[s.id] ?? '');
      if (track) members.set(s.id, track.filter((q) => s.kind === 'full' || !s.subjectId || q.subjectId === s.subjectId).map((q) => q.id));
    }
  } else {
    for (const q of kruQuestions.values()) (add(q), totalQuestions++);
  }

  const bank: AdminBank = { source: resolved.source, version: resolved.version ?? null, updatedAt: resolved.updatedAt ?? null, totalQuestions, sets, bySubject, byTopic };
  cached = { key, at: Date.now(), value: { bank, members } };
  return cached.value;
}

export function adminBankRoutes<E extends { Bindings: Env }>(app: Hono<E>) {
  app.get('/admin/bank', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    // Reports per set in the last `days` days (7, 30, 90; anything else = all time).
    const d = Number(c.req.query('days'));
    const since = d === 7 || d === 30 || d === 90 ? Date.now() - d * 86_400_000 : 0;
    const [{ bank, members }, rows] = await Promise.all([
      adminBank(c.env),
      c.env.DB.prepare(`SELECT question_id AS id, COUNT(*) AS n FROM question_report WHERE created_at >= ? GROUP BY question_id`)
        .bind(since)
        .all<{ id: string; n: number }>(),
    ]);
    const perQuestion = new Map(rows.results.map((r) => [r.id, r.n]));
    const reported: Record<string, number> = {};
    if (perQuestion.size) {
      for (const [setId, ids] of members) {
        const n = ids.reduce((sum, id) => sum + (perQuestion.get(id) ?? 0), 0);
        if (n) reported[setId] = n;
      }
    }
    // Sets holding a question whose id contains `q` (the search box takes set ids and question ids).
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const matches = q ? [...members].filter(([, ids]) => ids.some((id) => id.toLowerCase().includes(q))).map(([setId]) => setId) : undefined;
    logAdminAudit(c, 'bank.read', { days: d === 7 || d === 30 || d === 90 ? d : null, hasQuery: Boolean(q) });
    return c.json({ ...bank, reported, ...(matches ? { matches } : {}) }, 200, noStore);
  });

  /** One set as learners get it, with the answer key and เฉลย (staff only). */
  app.get('/admin/bank/sets/:id', async (c) => {
    const denied = await requireAdminToken(c, 'read');
    if (denied) return denied;
    const setId = c.req.param('id');
    const set = await resolveSetContent(c.env, setId);
    if (!set) return c.json({ error: 'not_found' }, 404, noStore);
    logAdminAudit(c, 'bank.set_read', { setId, questionCount: set.questions.length });
    return c.json({ info: bankSet(set.info, set.questions.length), source: set.source, questions: set.questions }, 200, noStore);
  });
}
