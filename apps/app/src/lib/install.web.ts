import { useEffect, useState } from 'react';

import type { InstallPrompt } from './install.types';

export type { InstallPrompt } from './install.types';

/**
 * "Add to home screen" on Chrome and Edge. The browser fires `beforeinstallprompt` once it considers
 * the app installable (manifest, icons, HTTPS), often before the app's scripts have loaded, so the
 * pre-paint script in +html.tsx catches it, keeps it in `window.__beeInstall` and announces it with
 * a `bee:install` event. Its preventDefault() also stops Chrome's own install banner: the hint in
 * ฉัน offers it instead. Safari has no such event (the hint shows the Share-menu steps).
 */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

declare global {
  interface Window {
    __beeInstall?: BeforeInstallPromptEvent | null;
  }
}

function current(): BeforeInstallPromptEvent | null {
  return typeof window === 'undefined' ? null : (window.__beeInstall ?? null);
}

export function useInstallPrompt(): InstallPrompt {
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null);
  useEffect(() => {
    const update = () => setEvent(current());
    update();
    window.addEventListener('bee:install', update);
    return () => window.removeEventListener('bee:install', update);
  }, []);
  return {
    available: !!event,
    prompt: async () => {
      const e = current();
      if (!e) return 'unavailable';
      // An event can be used once: forget it whatever the learner answers.
      window.__beeInstall = null;
      setEvent(null);
      await e.prompt();
      return (await e.userChoice).outcome;
    },
  };
}
