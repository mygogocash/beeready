import type { QuestionPack } from '@beeready/shared';

/**
 * The in-progress mock exam, saved in localStorage under `bee.exam.<mockId>` after every change,
 * so a reload (or leaving and coming back) resumes with the clock still running. The deadline is
 * absolute (epoch ms): remaining time is always derived from it, never counted down by ticks.
 */
export interface ExamSession {
  v: 1;
  packId: string;
  packVersion: number;
  startedAt: number;
  deadline: number;
  /** Choice index per question, in pack order; null = unanswered. */
  answers: (number | null)[];
  /** Marked for review. */
  flags: boolean[];
  /** Index of the question on screen. */
  current: number;
  /** Milliseconds spent on each question (added when leaving it). */
  times: number[];
  /** The account the exam was started in (analytics ownership of its score); absent if unknown. */
  userId?: string;
}

export const sessionKey = (mockId: string) => `bee.exam.${mockId}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function newSession(pack: QuestionPack, startedAt: number, deadline: number, userId?: string): ExamSession {
  const n = pack.questions.length;
  return {
    ...(userId ? { userId } : {}),
    v: 1,
    packId: pack.id,
    packVersion: pack.version,
    startedAt,
    deadline,
    answers: Array.from({ length: n }, () => null),
    flags: Array.from({ length: n }, () => false),
    current: 0,
    times: Array.from({ length: n }, () => 0),
  };
}

/** The saved session for this pack, or null when there is none or it no longer fits the pack. */
export function readSession(mockId: string, pack: QuestionPack): ExamSession | null {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(sessionKey(mockId));
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<ExamSession>;
    const n = pack.questions.length;
    const valid =
      s &&
      s.packId === pack.id &&
      s.packVersion === pack.version &&
      Number.isFinite(s.startedAt) &&
      Number.isFinite(s.deadline) &&
      Array.isArray(s.answers) &&
      s.answers.length === n &&
      s.answers.every(
        (a, i) => a === null || (Number.isInteger(a) && (a as number) >= 0 && (a as number) < pack.questions[i]!.choices.length),
      ) &&
      Array.isArray(s.flags) &&
      s.flags.length === n;
    if (!valid) {
      ls.removeItem(sessionKey(mockId));
      return null;
    }
    const times = Array.isArray(s.times) && s.times.length === n ? s.times.map((t) => (Number.isFinite(t) ? t : 0)) : Array(n).fill(0);
    const current = Number.isInteger(s.current) ? Math.min(n - 1, Math.max(0, s.current as number)) : 0;
    const userId = typeof s.userId === 'string' && s.userId ? s.userId : undefined;
    return { ...(s as ExamSession), flags: s.flags!.map(Boolean), times, current, userId };
  } catch {
    return null;
  }
}

/** The same session without an owner: its score is counted for no one (analytics). */
export function disown(session: ExamSession): ExamSession {
  const { userId: _owner, ...rest } = session;
  return rest;
}

export function writeSession(mockId: string, session: ExamSession): void {
  try {
    storage()?.setItem(sessionKey(mockId), JSON.stringify(session));
  } catch {
    // storage full or blocked: the exam still works for this page view
  }
}

export function clearSession(mockId: string): void {
  try {
    storage()?.removeItem(sessionKey(mockId));
  } catch {
    // ignore
  }
}
