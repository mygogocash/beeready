import type { PosthogConfig } from '@beeready/shared';

import type { Env } from './env';

/**
 * Analytics on the server side: the PostHog settings the app reads from GET /api/features, and the
 * learner's pseudonymous analytics ID (GET /api/analytics/id).
 */

const encoder = new TextEncoder();
/** Domain separation: the auth secret is used here only through this label. */
const ANALYTICS_ID_LABEL = 'beeready/analytics-id/v1';

/**
 * The analytics ID for an account's seed (UserProgress.analyticsSeed): HMAC-SHA-256 of the seed,
 * keyed with BETTER_AUTH_SECRET, the first 128 bits in hex. Stable for a seed, not reversible to the
 * user ID without the secret, and unrelated to the email or name. Rotating BETTER_AUTH_SECRET gives
 * every learner a new analytics ID.
 */
const keyCache = new Map<string, CryptoKey>();
const MAX_KEY_CACHE = 2;

async function hmacKeyFor(secret: string): Promise<CryptoKey> {
  const cached = keyCache.get(secret);
  if (cached) return cached;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (keyCache.size >= MAX_KEY_CACHE) {
    const oldest = keyCache.keys().next().value;
    if (oldest !== undefined) keyCache.delete(oldest);
  }
  keyCache.set(secret, key);
  return key;
}

export async function analyticsId(secret: string, seed: string): Promise<string> {
  const key = await hmacKeyFor(secret);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${ANALYTICS_ID_LABEL}:${seed}`)));
  return Array.from(mac.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * PostHog for this environment (cloudflare.config.ts, per mode; .dev.vars locally), or null when
 * no valid project key is set: then the app never loads PostHog. The key is a public client token.
 */
export function posthogConfig(env: Pick<Env, 'POSTHOG_KEY' | 'POSTHOG_HOST'>): PosthogConfig | null {
  const key = env.POSTHOG_KEY?.trim() ?? '';
  if (!/^phc_[A-Za-z0-9]{16,64}$/.test(key)) return null;
  let host: URL;
  try {
    host = new URL(env.POSTHOG_HOST?.trim() || 'https://us.i.posthog.com');
  } catch {
    return null;
  }
  const local = host.hostname === 'localhost' || host.hostname === '127.0.0.1';
  if (host.protocol !== 'https:' && !(local && host.protocol === 'http:')) return null;
  return { key, host: host.origin };
}
