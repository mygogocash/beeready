import { useSyncExternalStore } from 'react';

import { getLiffStatus, getServerLiffStatus, subscribeLiff } from './liff';

/** Current LIFF status. Server snapshot is `disabled` so static HTML and hydration agree. */
export function useLiffStatus() {
  return useSyncExternalStore(subscribeLiff, getLiffStatus, getServerLiffStatus);
}
