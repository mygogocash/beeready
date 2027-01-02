import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';

import { type Env, lineMiniAppChannelIds, phoneEnabled } from './env';
import { type VerifiedLineLiffToken, verifyLineLiffIdToken } from './line-liff-auth';
import { maskPhoneDisplay, verifyFirebasePhoneToken } from './phone-auth';
import type { UserProgress } from './progress-do';

export const NATIVE_CODE_TTL_MS = 120_000;
export const NATIVE_CODE_PREFIX = 'native-code:';
const HEX_64_RE = /^[0-9a-f]{64}$/;
export const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;

const PHONE_ERROR_CODES = new Set([
  'invalid_token',
  'phone_auth_unconfigured',
  'invalid_token_alg',
  'firebase_jwks_unavailable',
  'firebase_jwks_empty',
  'unknown_signing_key',
  'invalid_signature',
  'invalid_issuer',
  'invalid_audience',
  'invalid_subject',
  'token_expired',
  'invalid_iat',
  'invalid_auth_time',
  'not_phone_provider',
  'missing_phone_number',
]);

const LIFF_ERROR_CODES = new Set([
  'missing_id_token',
  'line_liff_disabled',
  'invalid_audience',
  'invalid_token',
  'invalid_issuer',
  'invalid_nonce',
]);

export function isValidCodeChallenge(value: unknown): value is string {
  return typeof value === 'string' && PKCE_CHALLENGE_RE.test(value);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computeS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** SHA-256 hex digest of a token or one-time auth code. */
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex32(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Mints a single-use 32-byte random hex code bound to `userId` (and optional S256 PKCE
 * `codeChallenge`) for the native app auth handoff. Only the SHA-256 hash is stored in D1.
 */
export async function mintNativeAuthCode(
  db: D1Database,
  userId: string,
  nowMs = Date.now(),
  codeChallenge?: string,
): Promise<string> {
  const code = randomHex32();
  const hash = await sha256Hex(code);
  const id = crypto.randomUUID();
  const expiresAt = nowMs + NATIVE_CODE_TTL_MS;
  const payload = codeChallenge ? { userId, codeChallenge } : { userId };
  await db
    .prepare(
      `INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
    )
    .bind(id, `${NATIVE_CODE_PREFIX}${hash}`, JSON.stringify(payload), expiresAt, nowMs)
    .run();
  return code;
}

/**
 * Atomically consumes a native auth handoff code (single-use, unexpired).
 * When a `codeChallenge` was stored, requires a matching S256 `codeVerifier`.
 * Returns the bound `userId`, or null if missing, expired, malformed, mismatched, or already redeemed.
 */
export async function consumeNativeAuthCode(
  db: D1Database,
  code: string,
  nowMs = Date.now(),
  codeVerifier?: string,
): Promise<string | null> {
  if (typeof code !== 'string' || !HEX_64_RE.test(code)) return null;
  const identifier = `${NATIVE_CODE_PREFIX}${await sha256Hex(code)}`;
  const row = await db
    .prepare(`DELETE FROM verification WHERE identifier = ?1 AND expires_at > ?2 RETURNING value`)
    .bind(identifier, nowMs)
    .first<{ value: string }>();
  if (!row) {
    await db.prepare(`DELETE FROM verification WHERE identifier = ?1 AND expires_at <= ?2`).bind(identifier, nowMs).run();
    return null;
  }
  try {
    const parsed = JSON.parse(row.value) as { userId?: unknown; codeChallenge?: unknown };
    if (typeof parsed.userId !== 'string' || !parsed.userId) return null;
    if (parsed.codeChallenge !== undefined) {
      if (!isValidCodeChallenge(parsed.codeChallenge) || !isValidCodeChallenge(codeVerifier)) {
        return null;
      }
      const expected = await computeS256Challenge(codeVerifier);
      if (!constantTimeEqual(expected, parsed.codeChallenge)) return null;
    }
    return parsed.userId;
  } catch {
    return null;
  }
}

export interface AuthExtensionsDeps {
  env: Env;
  db: D1Database;
  progress?: DurableObjectNamespace<UserProgress>;
  moveProgress: (
    db: D1Database,
    ns: DurableObjectNamespace<UserProgress>,
    fromUserId: string,
    toUserId: string,
  ) => Promise<{ attemptsAdded: number }>;
  verifyPhoneToken?: typeof verifyFirebasePhoneToken;
  verifyLineLiffToken?: typeof verifyLineLiffIdToken;
}

type AuthUserRow = {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
  isAnonymous?: boolean | null;
};

/**
 * Resolves an incoming guest session before finalizing auth: distinguishes an absent cookie
 * (definitely no guest) from a lookup failure when a cookie is present (503, never silently
 * overwrite a guest cookie without migrating progress).
 */
async function resolveGuestSession(ctx: Parameters<typeof getSessionFromCtx>[0]) {
  const cookie =
    (ctx as { headers?: Headers; request?: Request }).headers?.get('cookie') ??
    (ctx as { request?: Request }).request?.headers?.get('cookie');
  if (!cookie?.trim()) return null;
  try {
    return await getSessionFromCtx(ctx, { disableCookieCache: true });
  } catch {
    throw new APIError('SERVICE_UNAVAILABLE', { message: 'session_lookup_failed' });
  }
}

/**
 * Deletes a newly created user row if linking its provider account fails, so retrying never hits
 * a collision on an orphaned user without an account record.
 */
async function rollbackCreatedUser(
  ctx: { context: { internalAdapter: { deleteUser?: (userId: string) => Promise<unknown> } } },
  db: D1Database,
  userId: string,
) {
  if (typeof ctx.context.internalAdapter.deleteUser === 'function') {
    const removed = await ctx.context.internalAdapter
      .deleteUser(userId)
      .then(() => true)
      .catch(() => false);
    if (removed) return;
  }
  await db.prepare('DELETE FROM user WHERE id = ?1').bind(userId).run().catch(() => undefined);
}

/**
 * Shared session finalization for custom auth endpoints: migrates an anonymous guest's progress
 * when present, creates a Better Auth session, sets the session cookie, and returns `{ ok, user }`.
 */
async function finalizeAuthSession(
  ctx: Parameters<typeof getSessionFromCtx>[0] & {
    context: { internalAdapter: { createSession: (userId: string) => Promise<unknown> } };
    json: (body: unknown) => Response;
  },
  deps: Pick<AuthExtensionsDeps, 'db' | 'progress' | 'moveProgress'>,
  user: AuthUserRow,
) {
  const guest = await resolveGuestSession(ctx);
  if (guest?.user?.isAnonymous && guest.user.id !== user.id) {
    if (!deps.progress) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'progress_missing' });
    await deps.moveProgress(deps.db, deps.progress, guest.user.id, user.id);
  }
  const session = await ctx.context.internalAdapter.createSession(user.id);
  await setSessionCookie(ctx as never, { session, user } as never);
  return ctx.json({
    ok: true,
    user: { id: user.id, name: user.name, email: user.email, isAnonymous: false },
  });
}

function safeErrorCode(err: unknown, allowList: ReadonlySet<string>): string {
  if (err instanceof Error && allowList.has(err.message)) return err.message;
  return 'invalid_token';
}

/**
 * Better Auth plugin adding:
 * - POST /api/auth/phone/firebase — exchanges a verified Firebase Phone Auth ID token for a session (or native code).
 * - POST /api/auth/line/liff — exchanges a verified LINE MINI App / LIFF ID token for a session.
 * - POST /api/auth/native/exchange — atomically exchanges a single-use native handoff code (+ PKCE verifier) for a session cookie.
 */
export function beereadyAuthExtensions(deps: AuthExtensionsDeps): BetterAuthPlugin {
  const verify = deps.verifyPhoneToken ?? verifyFirebasePhoneToken;
  const verifyLiff = deps.verifyLineLiffToken ?? verifyLineLiffIdToken;

  return {
    id: 'beeready-auth-extensions',
    endpoints: {
      signInPhoneFirebase: createAuthEndpoint(
        '/phone/firebase',
        { method: 'POST', metadata: { isAction: true } },
        async (ctx) => {
          if (!phoneEnabled(deps.env)) {
            throw new APIError('SERVICE_UNAVAILABLE', { message: 'phone_auth_disabled' });
          }
          const body = (ctx.body ?? {}) as { idToken?: unknown; native?: unknown; codeChallenge?: unknown };
          const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
          if (!idToken) throw new APIError('BAD_REQUEST', { message: 'missing_id_token' });
          const isNative = body.native === true;
          let codeChallenge: string | undefined;
          if (isNative && body.codeChallenge !== undefined) {
            if (!isValidCodeChallenge(body.codeChallenge)) {
              throw new APIError('BAD_REQUEST', { message: 'invalid_code_challenge' });
            }
            codeChallenge = body.codeChallenge;
          }

          let verified: { uid: string; phoneNumber: string; authTime: number };
          try {
            verified = await verify(idToken, deps.env.FIREBASE_PROJECT_ID!);
          } catch (err) {
            throw new APIError('UNAUTHORIZED', { message: safeErrorCode(err, PHONE_ERROR_CODES) });
          }

          const phone = verified.phoneNumber;
          const existingAccount = await deps.db
            .prepare(`SELECT user_id FROM account WHERE provider_id = 'phone' AND account_id = ?1 LIMIT 1`)
            .bind(phone)
            .first<{ user_id: string }>();

          let user: AuthUserRow | null = null;
          if (existingAccount?.user_id) {
            user = (await ctx.context.internalAdapter.findUserById(existingAccount.user_id)) as AuthUserRow | null;
            if (!user) throw new APIError('UNAUTHORIZED', { message: 'user_not_found' });
          } else {
            const digits = phone.replace(/\D/g, '');
            const placeholderEmail = `${digits}@phone.beeready.invalid`;
            const byEmail = await ctx.context.internalAdapter.findUserByEmail(placeholderEmail);
            if (byEmail?.user) {
              throw new APIError('CONFLICT', { message: 'account_already_exists' });
            }
            user = (await ctx.context.internalAdapter.createUser(
              {
                email: placeholderEmail,
                emailVerified: true,
                name: maskPhoneDisplay(phone),
                isAnonymous: false,
              },
              { method: 'phone-number' },
            )) as unknown as AuthUserRow;
            if (!user) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'user_create_failed' });
            try {
              await ctx.context.internalAdapter.createAccount({
                providerId: 'phone',
                accountId: phone,
                userId: user.id,
              });
            } catch (err) {
              await rollbackCreatedUser(ctx as never, deps.db, user.id);
              if (String(err).includes('UNIQUE')) {
                const raced = await deps.db
                  .prepare(`SELECT user_id FROM account WHERE provider_id = 'phone' AND account_id = ?1 LIMIT 1`)
                  .bind(phone)
                  .first<{ user_id: string }>();
                if (raced?.user_id) {
                  const racedUser = (await ctx.context.internalAdapter.findUserById(raced.user_id)) as AuthUserRow | null;
                  if (racedUser) {
                    user = racedUser;
                  } else {
                    throw err;
                  }
                } else {
                  throw err;
                }
              } else {
                throw err;
              }
            }
          }

          if (isNative) {
            const guest = await resolveGuestSession(ctx);
            if (guest?.user?.isAnonymous && guest.user.id !== user.id) {
              if (!deps.progress) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'progress_missing' });
              await deps.moveProgress(deps.db, deps.progress, guest.user.id, user.id);
            }
            const code = await mintNativeAuthCode(deps.db, user.id, Date.now(), codeChallenge);
            return ctx.json({ ok: true, code });
          }

          return finalizeAuthSession(ctx as never, deps, user);
        },
      ),
      signInLineLiff: createAuthEndpoint(
        '/line/liff',
        { method: 'POST', metadata: { isAction: true } },
        async (ctx) => {
          const allowedIds = lineMiniAppChannelIds(deps.env);
          if (allowedIds.length === 0) {
            throw new APIError('SERVICE_UNAVAILABLE', { message: 'line_liff_disabled' });
          }
          const body = (ctx.body ?? {}) as { idToken?: unknown; nonce?: unknown };
          const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
          if (!idToken) throw new APIError('BAD_REQUEST', { message: 'missing_id_token' });
          const nonce = typeof body.nonce === 'string' && body.nonce.trim() ? body.nonce.trim() : undefined;

          let verified: VerifiedLineLiffToken;
          try {
            verified = await verifyLiff(idToken, allowedIds, nonce);
          } catch (err) {
            throw new APIError('UNAUTHORIZED', { message: safeErrorCode(err, LIFF_ERROR_CODES) });
          }

          const existingAccount = await deps.db
            .prepare(`SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?1 LIMIT 1`)
            .bind(verified.sub)
            .first<{ user_id: string }>();

          let user: AuthUserRow | null = null;
          if (existingAccount?.user_id) {
            user = (await ctx.context.internalAdapter.findUserById(existingAccount.user_id)) as AuthUserRow | null;
            if (!user) throw new APIError('UNAUTHORIZED', { message: 'user_not_found' });
          } else {
            const hasRealEmail = !!verified.email?.trim();
            const email = hasRealEmail
              ? verified.email!.trim().toLowerCase()
              : `${verified.sub.toLowerCase()}@line.beeready.invalid`;
            const byEmail = await ctx.context.internalAdapter.findUserByEmail(email);
            if (byEmail?.user) {
              throw new APIError('CONFLICT', { message: 'account_already_exists' });
            }
            user = (await ctx.context.internalAdapter.createUser(
              {
                email,
                emailVerified: true,
                name: verified.name || 'ผู้ใช้ LINE',
                image: verified.picture ?? null,
                isAnonymous: false,
              },
              { method: 'line-liff' },
            )) as unknown as AuthUserRow;
            if (!user) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'user_create_failed' });
            try {
              await ctx.context.internalAdapter.createAccount({
                providerId: 'line',
                accountId: verified.sub,
                userId: user.id,
              });
            } catch (err) {
              await rollbackCreatedUser(ctx as never, deps.db, user.id);
              if (String(err).includes('UNIQUE')) {
                const raced = await deps.db
                  .prepare(`SELECT user_id FROM account WHERE provider_id = 'line' AND account_id = ?1 LIMIT 1`)
                  .bind(verified.sub)
                  .first<{ user_id: string }>();
                if (raced?.user_id) {
                  const racedUser = (await ctx.context.internalAdapter.findUserById(raced.user_id)) as AuthUserRow | null;
                  if (racedUser) {
                    user = racedUser;
                  } else {
                    throw err;
                  }
                } else {
                  throw err;
                }
              } else {
                throw err;
              }
            }
          }

          return finalizeAuthSession(ctx as never, deps, user);
        },
      ),
      exchangeNativeAuthCode: createAuthEndpoint(
        '/native/exchange',
        { method: 'POST', metadata: { isAction: true } },
        async (ctx) => {
          const body = (ctx.body ?? {}) as { code?: unknown; codeVerifier?: unknown; code_verifier?: unknown };
          const code = typeof body.code === 'string' ? body.code.trim() : '';
          const codeVerifier =
            typeof body.codeVerifier === 'string'
              ? body.codeVerifier.trim()
              : typeof body.code_verifier === 'string'
                ? body.code_verifier.trim()
                : undefined;
          const userId = await consumeNativeAuthCode(deps.db, code, Date.now(), codeVerifier);
          if (!userId) throw new APIError('UNAUTHORIZED', { message: 'invalid_or_expired_code' });

          const user = (await ctx.context.internalAdapter.findUserById(userId)) as AuthUserRow | null;
          if (!user) throw new APIError('UNAUTHORIZED', { message: 'user_not_found' });

          return finalizeAuthSession(ctx as never, deps, user);
        },
      ),
    },
  };
}
