/**
 * Payments follow the server (L, 2026-12-23): the worker's GET /api/billing/status says `enabled` only when
 * PAYMENTS_OPEN=yes AND the Stripe keys exist (src/billing.ts). While it is false, every plan button opens the
 * LINE OA with the plan typed in and the team activates the pass by hand; when it turns true, plan buttons go to
 * the checkout. So switching payment on is a worker setting only, with no app release.
 */
import type { BillingStatus } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

let cachedStatus: BillingStatus | null = null;
let inFlight: Promise<BillingStatus> | null = null;

function loadBillingStatus(): Promise<BillingStatus> {
  if (inFlight) return inFlight;
  const p = api
    .billingStatus()
    .then((s) => {
      cachedStatus = s;
      return s;
    })
    .finally(() => {
      if (inFlight === p) inFlight = null;
    });
  inFlight = p;
  return p;
}

/** Shared billing status hook so checkout gates and form share one `/api/billing/status` fetch. */
export function useBillingStatus(): { open: boolean | null; status: BillingStatus | null } {
  const [state, setState] = useState<{ open: boolean | null; status: BillingStatus | null }>(() => ({
    open: cachedStatus ? cachedStatus.enabled === true : null,
    status: cachedStatus,
  }));
  useEffect(() => {
    let alive = true;
    loadBillingStatus()
      .then((s) => {
        if (alive) setState({ open: s.enabled === true, status: s });
      })
      .catch(() => {
        if (alive) setState({ open: false, status: null });
      });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** null while loading, then true/false. A failed call counts as off, so buyers are sent to LINE, never to a broken checkout. */
export function usePaymentsOpen(): boolean | null {
  return useBillingStatus().open;
}
