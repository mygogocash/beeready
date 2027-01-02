import type { BetterAuthOptions } from 'better-auth';
import type { AppleOptions, GoogleOptions, LineOptions } from 'better-auth/social-providers';

/**
 * Better Auth options shared by the Worker and the schema generator (auth.cli.ts).
 * Everything that needs per-request bindings (database, secrets, Durable Objects) is added in auth.ts.
 */

/** LINE stays in the code but is only registered once the channel exists (see env.ts lineEnabled). */
export function lineProvider(channelId: string, channelSecret: string): LineOptions {
  return {
    clientId: channelId,
    clientSecret: channelSecret,
    // Default LINE scopes include `email`, which needs a separate permission from LINE.
    disableDefaultScope: true,
    scope: ['openid', 'profile'],
    // Better Auth requires an email on every user. LINE only returns one with the email
    // permission, so fall back to a stable, non-routable placeholder keyed by the LINE user ID.
    mapProfileToUser: (profile) => ({
      email: profile.email?.trim() || `${profile.sub}@line.beeready.invalid`,
    }),
  };
}

/** Google sign-in, used to keep a guest's progress across devices. Scopes: openid email profile. */
export function googleProvider(clientId: string, clientSecret: string): GoogleOptions {
  return {
    clientId,
    clientSecret,
    // Always show the account chooser, so a shared phone does not silently reuse another account.
    prompt: 'select_account',
  };
}

/**
 * Sign in with Apple supporting both Web/Android OAuth (Services ID + client secret) and
 * Native iOS (App Bundle ID). Passing both audiences lets Better Auth verify ID tokens from
 * either flow against Apple's JWKS.
 */
export function appleProvider(opts: {
  clientId: string;
  clientSecret?: string;
  appBundleIdentifier?: string;
}): AppleOptions {
  const audiences = Array.from(
    new Set([opts.clientId, opts.appBundleIdentifier].filter((v): v is string => !!v)),
  );
  return {
    clientId: opts.clientId,
    ...(opts.clientSecret ? { clientSecret: opts.clientSecret } : {}),
    ...(opts.appBundleIdentifier ? { appBundleIdentifier: opts.appBundleIdentifier } : {}),
    ...(audiences.length > 1 ? { audience: audiences } : {}),
    mapProfileToUser: (profile) => ({
      email: profile.email?.trim() || `${profile.sub}@apple.beeready.invalid`,
      ...(profile.name?.trim() ? { name: profile.name.trim() } : {}),
    }),
  };
}

/** Guests: a real Better Auth user with isAnonymous = true, created without any sign-up form. */
export const anonymousBase = {
  emailDomainName: 'guest.beeready.invalid',
  generateName: () => 'ผู้เยี่ยมชม',
};

export const sharedOptions = {
  basePath: '/api/auth',
  session: {
    // Signed cookie that caches the session for 5 minutes, so most getSession() calls skip D1.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
    // Guests keep their session for a year (renewed while they use the app).
    expiresIn: 60 * 60 * 24 * 365,
    updateAge: 60 * 60 * 24,
  },
  account: {
    accountLinking: { enabled: false },
    encryptOAuthTokens: true,
  },
  disabledPaths: ['/list-sessions', '/get-access-token', '/refresh-token'],
  telemetry: { enabled: false },
  // One query for a session and its user (a join) instead of two in a row: one database round trip
  // less on every signed-in request.
  advanced: { database: { joins: true } },
} satisfies Partial<BetterAuthOptions>;
