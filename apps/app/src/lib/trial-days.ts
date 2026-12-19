import { DEFAULT_PROMO } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { api } from './api';

/** The free-trial length set in the admin (GET /api/promo), read once per page load; the built-in until it arrives. */
let known: number = DEFAULT_PROMO.trialDays;
let asked: Promise<void> | null = null;

export function useTrialDays(): number {
  const [days, setDays] = useState(known);
  useEffect(() => {
    let alive = true;
    asked ??= api
      .promo(null)
      .then((p: { trialDays: number }) => {
        known = p.trialDays;
      })
      .catch(() => {
        asked = null;
      });
    void asked.then(() => {
      if (alive) setDays(known);
    });
    return () => {
      alive = false;
    };
  }, []);
  return days;
}

/** Fills {{DAYS}} in a hand-written line with the trial length. */
export const withDays = (text: string, days: number) => text.replaceAll('{{DAYS}}', String(days));
