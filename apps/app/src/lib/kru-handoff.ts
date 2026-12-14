import type { KruOpenAttemptResponse } from '@beeready/shared';

/**
 * The answer to "start this set" is already an opened page of the attempt (its own page number and
 * the deadline). The attempt screen takes it for the first visit instead of asking again, so a slow
 * or refused second request can't eat the learner's test time. Kept in memory, for one visit and
 * a short while: a reload or a direct link opens the attempt the usual way.
 */
interface Started {
  open: KruOpenAttemptResponse;
  owner: string | null;
  /** When the start request left and when its answer arrived (this device's clock). */
  sentAt: number;
  receivedAt: number;
  at: number;
}
const MAX_AGE_MS = 30_000;
let held: Started | null = null;

export function holdStarted(open: KruOpenAttemptResponse, owner: string | null, sentAt: number, receivedAt: number): void {
  held = { open, owner, sentAt, receivedAt, at: Date.now() };
}

/** Taken once, only for the same attempt and learner, and only while fresh. */
export function takeStarted(attemptId: string, owner: string | null): Started | null {
  const h = held;
  held = null;
  if (!h || h.open.attemptId !== attemptId || h.owner !== owner || Date.now() - h.at > MAX_AGE_MS) return null;
  return h;
}
