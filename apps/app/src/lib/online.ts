import { useSyncExternalStore } from 'react';

/** Whether the browser thinks it is online (navigator.onLine, kept up to date). Native: always true. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function snapshot(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}
