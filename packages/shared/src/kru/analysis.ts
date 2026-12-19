import type { KruCatalog, KruPartId } from './catalog';

/**
 * The focus analysis on Home and on each ภาค page: scores against the 60% pass line and what to
 * work on first. Computed from answered questions (practice sets, full sets and lesson quizzes).
 *
 * - A subject's score is the share of its answers that were right.
 * - A part's score weights its subjects by their marks, over the subjects that have answers, the
 *   way the real exam adds marks inside a part (subjects offset each other).
 * - The overall score weights the started parts by their marks ("ภาพรวม ภาค ก. + ข.").
 * - Only the last `windowDays` days count ("เฉลี่ย 7 วันล่าสุด"). With no answers in the window at
 *   all, everything ever answered counts, so a short break doesn't blank the page.
 */

export interface AnsweredQuestion {
  partId: KruPartId;
  subjectId: string;
  topicId: string;
  correct: boolean;
  /** When the set it belongs to was finished (epoch ms). */
  at: number;
}

/** Points above or below the pass line inside which a score counts as "just passed" or "near". */
export const NEAR_MARGIN = 5;

export type ScoreStatus = 'not-started' | 'pass' | 'just-pass' | 'near' | 'focus';

export const SCORE_STATUS_TEXT: Record<ScoreStatus, string> = {
  'not-started': 'ยังไม่เริ่ม',
  pass: 'ผ่าน',
  'just-pass': 'ผ่านพอดี',
  near: 'ใกล้ผ่าน',
  focus: 'ต้องเน้น',
};

export function scoreStatus(pct: number | null, passPct: number): ScoreStatus {
  if (pct === null) return 'not-started';
  if (pct >= passPct + NEAR_MARGIN) return 'pass';
  if (pct >= passPct) return 'just-pass';
  if (pct >= passPct - NEAR_MARGIN) return 'near';
  return 'focus';
}

export interface ScoreLine {
  pct: number | null;
  status: ScoreStatus;
  answered: number;
  /** Points below the pass line (0 when at or above it, null when not started). */
  gap: number | null;
}

export interface SubjectAnalysis extends ScoreLine {
  subjectId: string;
  title: string;
  shortTitle: string;
  passPct: number;
  topics: (ScoreLine & { topicId: string; title: string })[];
}

export interface PartAnalysis extends ScoreLine {
  partId: KruPartId;
  title: string;
  subjects: SubjectAnalysis[];
}

export interface FocusItem {
  partId: KruPartId;
  /** "ภาค ข. · วิชาการศึกษา" on Home, "English · Reading" on a ภาค page. */
  label: string;
  pct: number | null;
}

export interface KruAnalysis {
  /** null = everything ever answered counted (nothing in the window). */
  windowDays: number | null;
  passPct: number;
  overall: ScoreLine & { partIds: KruPartId[] };
  parts: PartAnalysis[];
  /** The part to work on first (the headline "ควรเน้น ภาค ข. ก่อน"), null before any answer. */
  focusPartId: KruPartId | null;
  /** Up to 3 chips for Home: the weakest subjects across parts, then parts not started. */
  focus: FocusItem[];
}

/**
 * A score line from an unrounded share (0-100). The status comes from the exact share, so 59.6%
 * is below the line; the shown percentage is rounded, but never up to the pass line from below
 * (59.6% shows as 59%, so the number and the status agree).
 */
function fromExact(exact: number | null, answered: number, passPct: number): ScoreLine {
  if (exact === null) return { pct: null, status: 'not-started', answered, gap: null };
  // Weighting adds floating-point error (an exact 60% can come out as 59.99999999999999). Real
  // shares differ from the line by far more than 1e-9, so snapping to that keeps 59.6% below it.
  exact = Math.round(exact * 1e9) / 1e9;
  const below = exact < passPct;
  const pct = below ? Math.min(Math.round(exact), passPct - 1) : Math.round(exact);
  return { pct, status: scoreStatus(exact, passPct), answered, gap: Math.max(0, passPct - pct) };
}

function exactShare(correct: number, answered: number): number | null {
  return answered > 0 ? (correct / answered) * 100 : null;
}

/** Weights unrounded shares (rounding first could lift 59.2% to a passing 60%). */
function weightedExact(items: { exact: number | null; weight: number }[]): number | null {
  const started = items.filter((i) => i.exact !== null && i.weight > 0);
  const weight = started.reduce((n, i) => n + i.weight, 0);
  return weight ? started.reduce((n, i) => n + (i.exact as number) * i.weight, 0) / weight : null;
}

export function kruAnalysis(
  catalog: KruCatalog,
  answers: AnsweredQuestion[],
  nowMs: number,
  windowDays = 7,
  subjectPassPct?: Record<string, number>,
): KruAnalysis {
  const passPct = catalog.passPct;
  const since = nowMs - windowDays * 24 * 60 * 60 * 1000;
  const recent = answers.filter((a) => a.at >= since && a.at <= nowMs);
  // No answers this week: all earlier ones (never ones dated after now, e.g. from a clock ahead).
  const used = recent.length ? recent : answers.filter((a) => a.at <= nowMs);

  const tally = new Map<string, { c: number; n: number }>();
  const add = (key: string, correct: boolean) => {
    const t = tally.get(key) ?? { c: 0, n: 0 };
    t.n += 1;
    if (correct) t.c += 1;
    tally.set(key, t);
  };
  for (const a of used) {
    add(`s:${a.subjectId}`, a.correct);
    add(`t:${a.topicId}`, a.correct);
  }
  const exactOf = (key: string) => {
    const t = tally.get(key);
    return exactShare(t?.c ?? 0, t?.n ?? 0);
  };
  const lineOf = (key: string, linePassPct: number) => fromExact(exactOf(key), tally.get(key)?.n ?? 0, linePassPct);

  const partExact = new Map<KruPartId, number | null>();
  const parts: PartAnalysis[] = catalog.parts.map((p) => {
    const subjects: SubjectAnalysis[] = p.subjects.map((s) => {
      const sPass = subjectPassPct?.[s.id] ?? s.passPct ?? passPct;
      return {
        subjectId: s.id,
        title: s.title,
        shortTitle: s.shortTitle,
        passPct: sPass,
        ...lineOf(`s:${s.id}`, sPass),
        topics: s.topics.map((t) => ({ topicId: t.id, title: t.title, ...lineOf(`t:${t.id}`, sPass) })),
      };
    });
    const exact = weightedExact(p.subjects.map((s) => ({ exact: exactOf(`s:${s.id}`), weight: s.fullMarks })));
    partExact.set(p.id, exact);
    const total = fromExact(exact, subjects.reduce((n, s) => n + s.answered, 0), passPct);
    return { partId: p.id, title: p.title, subjects, ...total };
  });

  const overallParts = parts.filter((p) => p.pct !== null);
  const overall = {
    ...fromExact(
      weightedExact(catalog.parts.map((p) => ({ exact: partExact.get(p.id) ?? null, weight: p.fullMarks }))),
      parts.reduce((n, p) => n + p.answered, 0),
      passPct,
    ),
    partIds: overallParts.map((p) => p.partId),
  };

  const lowest = [...overallParts].sort((a, b) => (a.pct as number) - (b.pct as number))[0];
  const subjectsByPct = parts
    .flatMap((p) => p.subjects.filter((s) => s.pct !== null).map((s) => ({ partId: p.partId, label: `${p.title} · ${s.title}`, pct: s.pct })))
    .sort((a, b) => (a.pct as number) - (b.pct as number));
  const notStarted = parts.filter((p) => p.pct === null).map((p) => ({ partId: p.partId, label: `${p.title} · ยังไม่ได้เริ่ม`, pct: null as number | null }));

  return {
    windowDays: recent.length || !answers.length ? windowDays : null,
    passPct,
    overall,
    parts,
    focusPartId: lowest?.partId ?? null,
    focus: [...subjectsByPct, ...notStarted].slice(0, 3),
  };
}

/** Up to 3 chips for a ภาค page: its weakest topics ("English · Reading 41%"). */
export function partFocus(part: PartAnalysis, limit = 3): FocusItem[] {
  return part.subjects
    .flatMap((s) => s.topics.filter((t) => t.pct !== null).map((t) => ({ partId: part.partId, label: `${s.shortTitle} · ${t.title}`, pct: t.pct })))
    .sort((a, b) => (a.pct as number) - (b.pct as number))
    .slice(0, limit);
}

/** Where a 0-100 score sits against the pass line, for the "ยังต่ำกว่าเกณฑ์ผ่าน 8%" line. */
export function gapText(l: ScoreLine): string {
  if (l.pct === null) return SCORE_STATUS_TEXT['not-started'];
  if (l.gap && l.gap > 0) return `ยังต่ำกว่าเกณฑ์ผ่าน ${l.gap}%`;
  return 'ผ่านเกณฑ์';
}
