import type { PassPlan } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { clearStartIntent } from './start-intent';

/**
 * The plan a visitor picked on /plans before having an account (L, 2026-12-23: pick a plan > register > pay).
 * Kept in this browser for an hour, so it survives the LINE, Google, Apple and phone sign-in round trips. Every
 * sign-in path ends on /kru or in register, which send the learner on to the checkout; the checkout forgets it.
 */
const KEY = 'beeready.plan-intent';
const TTL_MS = 60 * 60 * 1000;

/** Pure parser (exported for unit tests): the plan if it is a known one and still fresh. */
export function parsePlanIntent(raw: string | null, now: number): PassPlan | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { plan?: unknown; at?: unknown };
    if (v === null || typeof v !== 'object' || typeof v.at !== 'number') return null;
    if (now < v.at || now - v.at > TTL_MS) return null;
    return v.plan === 'year' || v.plan === 'month' ? v.plan : null;
  } catch {
    return null;
  }
}

export function savePlanIntent(plan: PassPlan): void {
  // The last choice wins: a package picked after "start a full set" leads to paying.
  clearStartIntent();
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ plan, at: Date.now() }));
  } catch {
    // Storage blocked: the learner picks the plan again after signing in.
  }
}

export function getPlanIntent(): PassPlan | null {
  try {
    return parsePlanIntent(globalThis.localStorage?.getItem(KEY) ?? null, Date.now());
  } catch {
    return null;
  }
}

export function clearPlanIntent(): void {
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

export function checkoutHref(plan: PassPlan): '/kru/checkout?plan=year' | '/kru/checkout?plan=month' {
  return plan === 'year' ? '/kru/checkout?plan=year' : '/kru/checkout?plan=month';
}

/** The picked plan, read after mount (the static HTML cannot know it). */
export function usePlanIntent(): PassPlan | null {
  const [plan, setPlan] = useState<PassPlan | null>(null);
  useEffect(() => setPlan(getPlanIntent()), []);
  return plan;
}
