import type { QuestionPack } from '@beeready/shared';

import { accountGone, sameLearner } from '@/lib/store';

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
  /**
   * The account that started it, when known: another account on this device never resumes it,
   * deleting that account removes it (store.ts, dropAccount), and its score is counted for that
   * account only (analytics). The Google account its guest signed in to on this page carries on.
   */
  owner?: string | null;
  /**
   * Immutable analytics owner: the account that originally started this exam. Reowning a draft
   * during Google sign-in updates `owner` so the learner can resume, while `analyticsOwner` stays
   * pinned to the guest so completion tracking enforces ID-equivalence.
   */
  analyticsOwner?: string | null;
}

export const sessionKey = (mockId: string) => `bee.exam.${mockId}`;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function newSession(pack: QuestionPack, startedAt: number, deadline: number, owner: string | null = null): ExamSession {
  const n = pack.questions.length;
  return {
    v: 1,
    owner,
    analyticsOwner: owner,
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
    if (s?.owner && !sameLearner(s.owner, owner)) return null;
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
    const analyticsOwner = s.analyticsOwner ?? s.owner ?? null;
    return { ...(s as ExamSession), analyticsOwner, flags: s.flags!.map(Boolean), times, current };
  } catch {
    return null;
  }
}

/** Whether this session may still be saved or submitted for the account on this device now. */
export function sessionStillMine(session: ExamSession, owner: string | null): boolean {
  if (!session.owner) return true;
  return sameLearner(session.owner, owner) && !accountGone(session.owner);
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
