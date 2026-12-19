import { useEffect } from 'react';

import { updateAnalytics } from './analytics';
import { useConsent } from './consent';
import { useStore } from './store';

/**
 * Keeps analytics in step with the learner's consent, this environment's PostHog settings
 * (/api/features) and the signed-in user. Used once, in the root layout.
 */
export function useAnalytics(): void {
  const consent = useConsent();
  const features = useStore((s) => s.features);
  const userId = useStore((s) => s.user?.id ?? null);
  const isAnonymous = useStore((s) => s.user?.isAnonymous ?? true);
  const choice = consent === undefined ? undefined : (consent?.choice ?? null);
  const posthog = features ? (features.posthog ?? null) : undefined;

  useEffect(() => {
    if (choice !== undefined && typeof document !== 'undefined') {
      document.documentElement.classList.toggle('bee-consent-set', choice !== null);
    }
    updateAnalytics({ consent: choice, posthog, user: userId ? { id: userId, isAnonymous } : null });
  }, [choice, posthog, userId, isAnonymous]);
}
