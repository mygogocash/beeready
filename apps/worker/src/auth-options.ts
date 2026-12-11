import type { BetterAuthOptions } from 'better-auth';
import type { LineOptions } from 'better-auth/social-providers';

/**
 * Better Auth options shared by the Worker and the schema generator (auth.cli.ts).
 * Everything that needs per-request bindings (database, secrets) is added in auth.ts.
 */
export function lineProvider(channelId: string, channelSecret: string): LineOptions {
  return {
    clientId: channelId,
    clientSecret: channelSecret,
    // Default LINE scopes include `email`, which needs a separate permission from LINE.
    // The spike asks only for `openid profile`.
    disableDefaultScope: true,
    scope: ['openid', 'profile'],
    // Better Auth requires an email on every user. LINE only returns one with the email
    // permission, so fall back to a stable, non-routable placeholder keyed by the LINE user ID.
    mapProfileToUser: (profile) => ({
      email: profile.email ?? `${profile.sub}@line.beeready.invalid`,
    }),
  };
}

export const sharedOptions = {
  basePath: '/api/auth',
  session: {
    // Signed cookie that caches the session for 5 minutes, so most getSession() calls skip D1.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  account: {
    accountLinking: { enabled: false },
  },
  telemetry: { enabled: false },
} satisfies Partial<BetterAuthOptions>;
