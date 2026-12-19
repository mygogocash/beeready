import type { AccessResponse } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { api } from './api';
import { storedRef } from './ref';
import { useStore } from './store';

/**
 * What the learner may use now (GET /api/access): full access, or the free tier (10 questions a
 * day, no full mocks, no analysis). Unknown (loading, offline, signed out) means unlocked: the
 * server is the one that enforces the limits, the app only shows them.
 */
export function useAccess(): AccessResponse | null {
  const userId = useStore((s) => s.user?.id ?? null);
  const [access, setAccess] = useState<AccessResponse | null>(null);
  useEffect(() => {
    let alive = true;
    setAccess(null);
    if (userId) {
      api
        .access(userId, storedRef())
        .then((a) => alive && setAccess(a))
        .catch(() => alive && setAccess(null));
    }
    return () => {
      alive = false;
    };
  }, [userId]);
  return access;
}
