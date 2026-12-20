import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';

import { type Env, phoneEnabled } from './env';
import { maskPhoneDisplay, verifyFirebasePhoneToken } from './phone-auth';
import type { UserProgress } from './progress-do';

export const NATIVE_CODE_TTL_MS = 120_000;
export const NATIVE_CODE_PREFIX = 'native-code:';
const HEX_64_RE = /^[0-9a-f]{64}$/;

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
 * Mints a single-use 32-byte random hex code bound to `userId` for the native app auth handoff.
 * Only the SHA-256 hash is stored in D1 `verification`.
 */
export async function mintNativeAuthCode(db: D1Database, userId: string, nowMs = Date.now()): Promise<string> {
  const code = randomHex32();
  const hash = await sha256Hex(code);
  const id = crypto.randomUUID();
  const expiresAt = nowMs + NATIVE_CODE_TTL_MS;
  await db
    .prepare(
      `INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
    )
    .bind(id, `${NATIVE_CODE_PREFIX}${hash}`, JSON.stringify({ userId }), expiresAt, nowMs)
    .run();
  return code;
}

/**
 * Atomically consumes a native auth handoff code (single-use, unexpired).
 * Returns the bound `userId`, or null if missing, expired, malformed, or already redeemed.
 */
export async function consumeNativeAuthCode(db: D1Database, code: string, nowMs = Date.now()): Promise<string | null> {
  if (typeof code !== 'string' || !HEX_64_RE.test(code)) return null;
  const hash = await sha256Hex(code);
  const row = await db
    .prepare(
      `SELECT id, value, expires_at
       FROM verification
       WHERE identifier = ?1
       LIMIT 1`,
    )
    .bind(`${NATIVE_CODE_PREFIX}${hash}`)
    .first<{ id: string; value: string; expires_at: number }>();
  if (!row || row.expires_at <= nowMs) {
    if (row) await db.prepare('DELETE FROM verification WHERE id = ?1').bind(row.id).run();
    return null;
  }
  const del = await db.prepare('DELETE FROM verification WHERE id = ?1 AND expires_at > ?2').bind(row.id, nowMs).run();
  if ((del.meta.changes ?? 0) !== 1) return null;
  try {
    const parsed = JSON.parse(row.value) as { userId?: unknown };
    return typeof parsed.userId === 'string' && parsed.userId ? parsed.userId : null;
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
}

/**
 * Better Auth plugin adding:
 * - POST /api/auth/phone/firebase — exchanges a verified Firebase Phone Auth ID token for a session (or native code).
 * - POST /api/auth/native/exchange — atomically exchanges a single-use native handoff code for a session cookie.
 */
export function beereadyAuthExtensions(deps: AuthExtensionsDeps): BetterAuthPlugin {
  const verify = deps.verifyPhoneToken ?? verifyFirebasePhoneToken;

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
          const body = (ctx.body ?? {}) as { idToken?: unknown; native?: unknown };
          const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
          if (!idToken) throw new APIError('BAD_REQUEST', { message: 'missing_id_token' });
          const isNative = body.native === true;

          let verified: { uid: string; phoneNumber: string; authTime: number };
          try {
            verified = await verify(idToken, deps.env.FIREBASE_PROJECT_ID!);
          } catch (err) {
            const code = err instanceof Error ? err.message : 'invalid_token';
            throw new APIError('UNAUTHORIZED', { message: code });
          }

          const guest = await getSessionFromCtx(ctx).catch(() => null);
          const phone = verified.phoneNumber;
          const existingAccount = await deps.db
            .prepare(`SELECT user_id FROM account WHERE provider_id = 'phone' AND account_id = ?1 LIMIT 1`)
            .bind(phone)
            .first<{ user_id: string }>();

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
          let user: AuthUserRow | null = null;
          if (existingAccount?.user_id) {
            user = (await ctx.context.internalAdapter.findUserById(existingAccount.user_id)) as AuthUserRow | null;
            if (!user) throw new APIError('UNAUTHORIZED', { message: 'user_not_found' });
          } else {
            const digits = phone.replace(/\D/g, '');
            const placeholderEmail = `${digits}@phone.beeready.invalid`;
            const byEmail = await ctx.context.internalAdapter.findUserByEmail(placeholderEmail);
            if (byEmail?.user) {
              user = byEmail.user as unknown as AuthUserRow;
            } else {
              user = (await ctx.context.internalAdapter.createUser(
                {
                  email: placeholderEmail,
                  emailVerified: true,
                  name: maskPhoneDisplay(phone),
                  isAnonymous: false,
                },
                { method: 'phone-number' },
              )) as unknown as AuthUserRow;
            }
            if (!user) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'user_create_failed' });
            await ctx.context.internalAdapter.createAccount({
              providerId: 'phone',
              accountId: phone,
              userId: user.id,
            });
          }

          if (guest?.user?.isAnonymous && guest.user.id !== user.id) {
            if (!deps.progress) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'progress_missing' });
            await deps.moveProgress(deps.db, deps.progress, guest.user.id, user.id);
          }

          if (isNative) {
            const code = await mintNativeAuthCode(deps.db, user.id);
            return ctx.json({ ok: true, code });
          }

          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({
            ok: true,
            user: { id: user.id, name: user.name, email: user.email },
          });
        },
      ),
      exchangeNativeAuthCode: createAuthEndpoint(
        '/native/exchange',
        { method: 'POST', metadata: { isAction: true } },
        async (ctx) => {
          const body = (ctx.body ?? {}) as { code?: unknown };
          const code = typeof body.code === 'string' ? body.code.trim() : '';
          const userId = await consumeNativeAuthCode(deps.db, code);
          if (!userId) throw new APIError('UNAUTHORIZED', { message: 'invalid_or_expired_code' });

          const user = (await ctx.context.internalAdapter.findUserById(userId)) as {
            id: string;
            email: string;
            name: string;
            image?: string | null;
            emailVerified: boolean;
            createdAt: Date;
            updatedAt: Date;
            isAnonymous?: boolean | null;
          } | null;
          if (!user) throw new APIError('UNAUTHORIZED', { message: 'user_not_found' });

          const guest = await getSessionFromCtx(ctx).catch(() => null);
          if (guest?.user?.isAnonymous && guest.user.id !== user.id) {
            if (!deps.progress) throw new APIError('INTERNAL_SERVER_ERROR', { message: 'progress_missing' });
            await deps.moveProgress(deps.db, deps.progress, guest.user.id, user.id);
          }

          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({
            ok: true,
            user: { id: user.id, name: user.name, email: user.email },
          });
        },
      ),
    },
  };
}
