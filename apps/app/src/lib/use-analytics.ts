import type { PosthogConfig } from '@beeready/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { updateAnalytics } from './analytics';
import { api } from './api';
import { useConsent } from './consent';
import {
  getStoreAnalyticsPosthog,
  getStoreAnalyticsUser,
  pushStoreAnalyticsUser,
  subscribeStoreAnalyticsPosthog,
  subscribeStoreAnalyticsUser,
} from './kru-device-state';
import { useKruMe } from './kru-hooks';

export { pushStoreAnalyticsUser };

let cachedPosthog: PosthogConfig | null | undefined;

/**
 * Keeps analytics in step with the learner's consent, this environment's PostHog settings
 * (/api/features) and the signed-in user (from /kru useKruMe or pushed by the legacy store).
 * Used once, in the root layout.
 */
export function useAnalytics(): void {
  const consent = useConsent();
  const [posthog, setPosthog] = useState<PosthogConfig | null | undefined>(cachedPosthog);
  const storePosthog = useSyncExternalStore(
    subscribeStoreAnalyticsPosthog,
    getStoreAnalyticsPosthog,
    () => undefined,
  );
  const kruMe = useKruMe({ redirect: false, requireProfile: false, enabled: false });
  const legacyUser = useSyncExternalStore(
    subscribeStoreAnalyticsUser,
    getStoreAnalyticsUser,
    () => null,
  );
  const choice = consent === undefined ? undefined : (consent?.choice ?? null);

  useEffect(() => {
    if (Platform.OS !== 'web' || cachedPosthog !== undefined) return;
    let alive = true;
    api
      .features()
      .then((features) => {
        const next = features.posthog ?? null;
        cachedPosthog = next;
        if (alive) setPosthog(next);
      })
      .catch(() => {
        // Leave undefined so transient network errors never disable PostHog permanently.
      });
    return () => {
      alive = false;
    };
  }, []);

  const userId = kruMe?.user.id ?? legacyUser?.id ?? null;
  const isAnonymous = kruMe ? false : (legacyUser?.isAnonymous ?? true);
  const provider = kruMe ? kruMe.user.provider : undefined;
  const effectivePosthog = storePosthog !== undefined ? storePosthog : posthog;

  useEffect(() => {
    if (choice !== undefined && typeof document !== 'undefined') {
      document.documentElement.classList.toggle('bee-consent-set', choice !== null);
    }
    updateAnalytics({
      consent: choice,
      posthog: effectivePosthog,
      user: userId ? { id: userId, isAnonymous, provider } : null,
    });
  }, [choice, effectivePosthog, userId, isAnonymous, provider]);
}
