import { type QuestionPack, isCatalogVersion } from '@beeready/shared';

import { accountGone } from '@/lib/store';

/**
 * The in-progress mock exam, saved in localStorage under `bee.exam.<mockId>` after every change,
 * so a reload (or leaving and coming back) resumes with the clock still running. The deadline is
 * absolute (epoch ms): remaining time is always derived from it, never counted down by ticks.
 */
export interface ExamSession {
  v: 1;
  packId: string;
  packVersion: number;
  /** The catalog version the pack came from (absent in sessions saved before the move to R2: v2). */
  catalogVersion?: number;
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
  /**
   * The account that started it, when known: another account on this device never resumes it, and
   * deleting that account removes it (store.ts, dropAccount).
   */
  owner?: string | null;
}

export const sessionKey = (mockId: string) => `bee.exam.${mockId}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function newSession(
  pack: QuestionPack,
  startedAt: number,
  deadline: number,
  catalogVersion: number,
  owner: string | null = null,
): ExamSession {
  const n = pack.questions.length;
  return {
    v: 1,
    owner,
    packId: pack.id,
    packVersion: pack.version,
    catalogVersion,
    startedAt,
    deadline,
    answers: Array.from({ length: n }, () => null),
    flags: Array.from({ length: n }, () => false),
    current: 0,
    times: Array.from({ length: n }, () => 0),
  };
}

/**
 * The catalog version of a resumable mock (`legacyVersion` for a session saved before R2), so its
 * pack is loaded from the version it started on. Undefined when there is none to resume, or it is
 * not this account's (readSession decides).
 */
export function savedCatalogVersion(mockId: string, legacyVersion: number, owner: string | null = null): number | undefined {
  try {
    const raw = storage()?.getItem(sessionKey(mockId));
    if (!raw) return undefined;
    const session = JSON.parse(raw) as Partial<ExamSession>;
    if (session.v !== 1 || !Array.isArray(session.answers)) return undefined;
    if (session.owner && (session.owner !== owner || accountGone(session.owner))) return undefined;
    if (typeof session.deadline === 'number' && Date.now() >= session.deadline && session.answers.every((answer) => answer === null)) {
      clearSession(mockId);
      return undefined;
    }
    return isCatalogVersion(session.catalogVersion) ? session.catalogVersion : legacyVersion;
  } catch {
    return undefined;
  }
}

/**
 * The saved session for this pack, or null when there is none, it no longer fits the pack, or it
 * is not this account's: another account started it (`owner`: the account on this device now, when
 * known), or its account was deleted in this browser (then it is removed, whoever asks).
 */
export function readSession(mockId: string, pack: QuestionPack, owner: string | null = null): ExamSession | null {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(sessionKey(mockId));
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<ExamSession>;
    if (s?.owner && accountGone(s.owner)) {
      ls.removeItem(sessionKey(mockId));
      return null;
    }
    if (s?.owner && s.owner !== owner) return null;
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
    return { ...(s as ExamSession), flags: s.flags!.map(Boolean), times, current };
  } catch {
    return null;
  }
}

/** Whether this session may still be saved or submitted for the account on this device now. */
export function sessionStillMine(session: ExamSession, owner: string | null): boolean {
  if (!session.owner) return true;
  return session.owner === owner && !accountGone(session.owner);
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
