import { DEFAULT_SESSIONS } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { api } from './api';

let cached: number | null = null;

/** The admin's device limit (one account on N devices at once); built-in default until the server says. */
export function useMaxDevices(): number {
  const [n, setN] = useState(cached ?? DEFAULT_SESSIONS.maxDevices);
  useEffect(() => {
    if (cached !== null) return;
    api.features().then(
      (f) => {
        if (typeof f.maxDevices === 'number') {
          cached = f.maxDevices;
          setN(f.maxDevices);
        }
      },
      () => undefined,
    );
  }, []);
  return n;
}
