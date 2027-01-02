import { isWeakPassword, WEAK_PASSWORD_MESSAGE, type KruSessionItem } from '@beeready/shared';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { anonymous } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';

import { anonymousBase, appleProvider, googleProvider, lineProvider, sharedOptions } from './auth-options';
import { beereadyAuthExtensions } from './auth-extensions';
import * as authSchema from './db/auth-schema';
import { type Env, appleNativeEnabled, appleWebEnabled, emailVerificationOn, googleEnabled, lineEnabled } from './env';
import type { verifyFirebasePhoneToken } from './phone-auth';
import { resetPasswordMail, verificationMail } from './kru/mail';
import { hashPassword, verifyPassword } from './kru/password';
import { endDevices, deviceLabel } from './admin-learners';
import { PLACEHOLDER_EMAIL } from './billing';
import { loadSettings, maxDevices } from './kru/settings';
import { isUserDeleted, type UserProgress } from './progress-do';
import { promoConfig } from './promo';
import { replaceUnverifiedByEmail } from './unverified-cleanup';
import { retireLinkedGuest } from './user-deletion';

export interface AuthDeps {
  /** D1 binding to use (e.g. a counting proxy); defaults to env.DB. */
  db?: D1Database;
  /** UserProgress namespace (ctx.exports.UserProgress), needed to move a guest's progress. */
  progress?: DurableObjectNamespace<UserProgress>;
  /** Optional test override for Firebase phone ID token verification. */
  verifyPhoneToken?: typeof verifyFirebasePhoneToken;
  /** Optional dynamically minted Sign in with Apple ES256 client secret JWT. */
  appleClientSecret?: string;
}

const VERIFY_BINDING_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_COOKIES = ['__Secure-better-auth.session_token', 'better-auth.session_token'] as const;
const SESSION_UPDATE_AGE_MS = (sharedOptions.session.updateAge ?? 60 * 60 * 24) * 1000;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

/** Account id each verify-email request was checked against (see beforeEmailVerification). */
const checkedForVerification = new WeakMap<Request, string>();

/** User id captured before /reset-password consumes its verification row (for push_token cleanup). */
const resetPasswordUserIds = new WeakMap<object, string>();

/** Number of older sessions evicted during the current request (see databaseHooks & hooks.after). */
const evictedSessions = new WeakMap<object, number>();

export interface FastSessionResult {
  session: {
    id: string;
    token: string;
    userId: string;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  };
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    createdAt: Date;
    updatedAt: Date;
    isAnonymous: boolean;
  };
}

function getHmacKey(secret: string): Promise<CryptoKey> {
  const existing = hmacKeyCache.get(secret);
  if (existing) return existing;
  if (hmacKeyCache.size >= 4) hmacKeyCache.clear();
  const promise = crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  hmacKeyCache.set(secret, promise);
  return promise;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function decodeBase64Strict(input: string): Uint8Array | null {
  try {
    const bin = atob(input);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Lightweight WebCrypto + single prepared D1 session verifier matching Better Auth's HMAC-SHA256
 * signed session_token cookie format (`<token>.<base64_sig>`). Returns `'fallback'` only when the
 * cookie format is unexpected or the session is due for daily `updateAge` sliding renewal.
 */
export async function verifySessionFast(
  env: Env,
  db: D1Database,
  headers: Headers,
  now = Date.now(),
): Promise<FastSessionResult | null | 'fallback'> {
  const cookieHeader = headers.get('cookie');
  if (!cookieHeader) return null;
  const cookies = parseCookieHeader(cookieHeader);
  const expectedName = env.BETTER_AUTH_URL.startsWith('https://')
    ? '__Secure-better-auth.session_token'
    : 'better-auth.session_token';
  const signed = cookies.get(expectedName);
  if (!signed) {
    // Unexpected prefix/name (e.g. legacy cookie): let Better Auth handle it.
    if (cookies.has('__Secure-better-auth.session_token') || cookies.has('better-auth.session_token')) {
      return 'fallback';
    }
    return null;
  }
  const dot = signed.lastIndexOf('.');
  if (dot < 1) return null;
  const token = signed.slice(0, dot);
  const sigB64 = signed.slice(dot + 1);
  if (sigB64.length !== 44 || !sigB64.endsWith('=')) return null;
  const sigBytes = decodeBase64Strict(sigB64);
  if (!sigBytes || sigBytes.byteLength !== 32) return null;
  const key = await getHmacKey(env.BETTER_AUTH_SECRET);
  const expectedSig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(token)));
  if (!timingSafeEqualBytes(sigBytes, expectedSig)) return null;

  const row = await db
    .prepare(
      `SELECT
         s.id AS s_id,
         s.token AS s_token,
         s.user_id AS s_user_id,
         s.expires_at AS s_expires_at,
         s.created_at AS s_created_at,
         s.updated_at AS s_updated_at,
         s.ip_address AS s_ip_address,
         s.user_agent AS s_user_agent,
         u.id AS u_id,
         u.name AS u_name,
         u.email AS u_email,
         u.email_verified AS u_email_verified,
         u.image AS u_image,
         u.created_at AS u_created_at,
         u.updated_at AS u_updated_at,
         u.is_anonymous AS u_is_anonymous
       FROM session s
       JOIN user u ON u.id = s.user_id
       WHERE s.token = ?1 AND s.expires_at > ?2
       LIMIT 1`,
    )
    .bind(token, now)
    .first<{
      s_id: string;
      s_token: string;
      s_user_id: string;
      s_expires_at: number;
      s_created_at: number;
      s_updated_at: number;
      s_ip_address: string | null;
      s_user_agent: string | null;
      u_id: string;
      u_name: string;
      u_email: string;
      u_email_verified: number;
      u_image: string | null;
      u_created_at: number;
      u_updated_at: number;
      u_is_anonymous: number | null;
    }>();
  if (!row) return null;
  // Let Better Auth perform sliding expiry renewal once per updateAge window.
  if (now - row.s_updated_at >= SESSION_UPDATE_AGE_MS) return 'fallback';

  return {
    session: {
      id: row.s_id,
      token: row.s_token,
      userId: row.s_user_id,
      expiresAt: new Date(row.s_expires_at),
      createdAt: new Date(row.s_created_at),
      updatedAt: new Date(row.s_updated_at),
      ipAddress: row.s_ip_address ?? null,
      userAgent: row.s_user_agent ?? null,
    },
    user: {
      id: row.u_id,
      name: row.u_name,
      email: row.u_email,
      emailVerified: row.u_email_verified === 1,
      image: row.u_image ?? null,
      createdAt: new Date(row.u_created_at),
      updatedAt: new Date(row.u_updated_at),
      isAnonymous: row.u_is_anonymous === 1,
    },
  };
}

/** SHA-256 hex digest of a session or verification token (never store raw tokens in audit tables). */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseCookieHeader(header: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    const raw = part.slice(eq + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // Keep raw value if malformed percent-encoding.
    }
    if (!out.has(name)) out.set(name, value);
  }
  return out;
}

function extractSessionToken(headers: Headers): string | null {
  const cookieHeader = headers.get('cookie');
  if (!cookieHeader) return null;
  const cookies = parseCookieHeader(cookieHeader);
  for (const name of SESSION_COOKIES) {
    const signed = cookies.get(name);
    if (!signed) continue;
    const dot = signed.lastIndexOf('.');
    const token = dot === -1 ? signed : signed.slice(0, dot);
    return token || null;
  }
  return null;
}

/** Returns true if the request's Better Auth session cookie belongs to a session evicted by maxDevices. */
export async function isSessionEvicted(db: D1Database, headers: Headers): Promise<boolean> {
  const token = extractSessionToken(headers);
  if (!token) return false;
  const tokenHash = await hashToken(token);
  const row = await db.prepare('SELECT 1 FROM session_eviction WHERE token_hash = ? LIMIT 1').bind(tokenHash).first();
  return row !== null;
}

/** Lists active (non-expired) sessions for a user, newest first. Never returns raw tokens. */
export async function listUserSessions(
  db: D1Database,
  userId: string,
  currentSessionId: string,
): Promise<KruSessionItem[]> {
  const now = Date.now();
  const { results } = await db
    .prepare(
      `SELECT id, created_at, updated_at, ip_address, user_agent
       FROM session
       WHERE user_id = ?1 AND expires_at > ?2
       ORDER BY created_at DESC, id DESC`,
    )
    .bind(userId, now)
    .all<{
      id: string;
      created_at: number;
      updated_at: number;
      ip_address: string | null;
      user_agent: string | null;
    }>();
  return results.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ipAddress: row.ip_address ?? null,
    userAgent: row.user_agent ?? null,
    current: row.id === currentSessionId,
  }));
}

/** Deletes a single session belonging to `userId`. Returns true if a row was deleted. */
export async function revokeUserSession(db: D1Database, userId: string, sessionId: string): Promise<boolean> {
  const now = Date.now();
  const [del] = await db.batch([
    db.prepare('DELETE FROM session WHERE id = ?1 AND user_id = ?2').bind(sessionId, userId),
    db
      .prepare(
        `UPDATE device_log SET ended_at = ?2, ended_by = 'user'
         WHERE id = ?1 AND user_id = ?3 AND ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM session WHERE id = ?1)`,
      )
      .bind(sessionId, now, userId),
  ]);
  return (del?.meta.changes ?? 0) > 0;
}

function isValidCallbackURL(value: unknown, baseURL: string): boolean {
  if (typeof value !== 'string' || !value) return false;
  if (CONTROL_CHAR_RE.test(value) || value.includes('\\')) return false;
  if (value.startsWith('//')) return false;
  try {
    return new URL(value, baseURL).origin === new URL(baseURL).origin;
  } catch {
    return false;
  }
}

function extractVerifyToken(url: string | undefined, fallbackToken?: string): string | null {
  if (fallbackToken) return fallbackToken;
  if (!url) return null;
  try {
    return new URL(url).searchParams.get('token') || null;
  } catch {
    return null;
  }
}

export function createAuth(env: Env, deps: AuthDeps = {}) {
  const db = deps.db ?? env.DB;
  const verify = emailVerificationOn(env);
  const socialProviders: NonNullable<BetterAuthOptions['socialProviders']> = {};
  if (googleEnabled(env)) socialProviders.google = googleProvider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET!);
  if (lineEnabled(env)) socialProviders.line = lineProvider(env.LINE_CHANNEL_ID, env.LINE_CHANNEL_SECRET!);
  if (appleWebEnabled(env)) {
    socialProviders.apple = appleProvider({
      clientId: env.APPLE_CLIENT_ID!,
      clientSecret: deps.appleClientSecret ?? env.APPLE_CLIENT_SECRET,
      appBundleIdentifier: env.APPLE_BUNDLE_ID || undefined,
    });
  } else if (appleNativeEnabled(env)) {
    socialProviders.apple = appleProvider({
      clientId: env.APPLE_BUNDLE_ID!,
      appBundleIdentifier: env.APPLE_BUNDLE_ID!,
    });
  }

  return betterAuth({
    ...sharedOptions,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [
      new URL(env.BETTER_AUTH_URL).origin,
      ...(appleWebEnabled(env) ? ['https://appleid.apple.com'] : []),
    ],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(db, { schema: authSchema }), {
      provider: 'sqlite',
      schema: authSchema,
      // D1 has no interactive transactions; Better Auth runs the steps sequentially.
      transaction: false,
    }),
    socialProviders,
    // A failed or stale sign-in callback lands on the login page's Thai message, not Better Auth's
    // English error page (the error code is added to the address as ?error=).
    onAPIError: { errorURL: '/login?signin=error' },
    // The ครูผู้ช่วย register page: email and password. PBKDF2 through WebCrypto instead of the
    // default scrypt (src/kru/password.ts). Sign-up signs in at once. With verification switched on
    // (env.ts emailVerificationOn), the address must be verified before signing in, and sign-up
    // answers a taken address like a new one (Better Auth's generic answer).
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: !verify,
      requireEmailVerification: verify,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        if (!env.RESEND_API_KEY) {
          console.warn(JSON.stringify({ event: 'reset_password_mail_skipped', reason: 'resend_unconfigured' }));
          return;
        }
        await resetPasswordMail(env, user, url);
      },
      password: { hash: hashPassword, verify: verifyPassword },
    },
    ...(verify
      ? {
          emailVerification: {
            sendOnSignUp: true,
            // Signing in before verifying sends a fresh link.
            sendOnSignIn: true,
            // Never: the browser that opens the link is not proof of who chose the password (someone
            // may have signed up with this address and their own password). The owner signs in.
            autoSignInAfterVerification: false,
            expiresIn: 24 * 60 * 60,
            // Better Auth checks the link's account, then writes "verified" by email. Bind every
            // issued token hash to the user it was sent for so a stale link from a replaced account
            // can never verify a newer replacement account (C-1).
            beforeEmailVerification: async (checked: { id: string }, request?: Request) => {
              const token = extractVerifyToken(request?.url);
              if (!token) throw new APIError('BAD_REQUEST', { message: 'invalid_token' });
              const tokenHash = await hashToken(token);
              const row = await db
                .prepare('SELECT user_id, expires_at FROM email_verify_binding WHERE token_hash = ?1')
                .bind(tokenHash)
                .first<{ user_id: string; expires_at: number }>();
              if (!row || row.user_id !== checked.id || row.expires_at <= Date.now()) {
                throw new APIError('BAD_REQUEST', { message: 'invalid_token' });
              }
              if (request) checkedForVerification.set(request, checked.id);
            },
            afterEmailVerification: async (updated: { id: string }, request?: Request) => {
              const token = extractVerifyToken(request?.url);
              const checkedId = request ? checkedForVerification.get(request) : undefined;
              const stmts: D1PreparedStatement[] = [];
              if (token) {
                const tokenHash = await hashToken(token);
                stmts.push(db.prepare('DELETE FROM email_verify_binding WHERE token_hash = ?1').bind(tokenHash));
              }
              if (checkedId !== updated.id) {
                stmts.push(db.prepare('UPDATE user SET email_verified = 0 WHERE id = ?1').bind(updated.id));
                stmts.push(db.prepare('DELETE FROM session WHERE user_id = ?1').bind(updated.id));
              }
              if (stmts.length) await db.batch(stmts);
            },
            sendVerificationEmail: async ({
              user,
              url,
              token,
            }: {
              user: { id: string; email: string; name: string };
              url: string;
              token?: string;
            }) => {
              const verifyToken = extractVerifyToken(url, token);
              if (verifyToken) {
                const tokenHash = await hashToken(verifyToken);
                await db
                  .prepare(
                    `INSERT INTO email_verify_binding (token_hash, user_id, expires_at)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT (token_hash) DO UPDATE SET user_id = excluded.user_id, expires_at = excluded.expires_at`,
                  )
                  .bind(tokenHash, user.id, Date.now() + VERIFY_BINDING_TTL_MS)
                  .run();
              }
              // The email names the trial length the admin set.
              await loadSettings(env.DB).catch(() => undefined);
              // A mail provider failure must not turn "send again" into a 500 (sign-up, which sends in the
              // background, already behaves this way): log it (no address) and answer as sent.
              try {
                await verificationMail(env, user, url, promoConfig(env).trialDays);
              } catch (e) {
                console.error(JSON.stringify({ event: 'verification_mail_failed', error: e instanceof Error ? e.message : 'unknown' }));
              }
            },
          },
        }
      : {}),
    databaseHooks: {
      session: {
        create: {
          after: async (created, ctx) => {
            await loadSettings(db);
            const limit = maxDevices();
            const now = Date.now();
            const req = (ctx as { request?: Request } | null | undefined)?.request as (Request & { cf?: { city?: unknown } }) | undefined;
            const city = typeof req?.cf?.city === 'string' ? req.cf.city.slice(0, 60) : null;
            const keepOthers = Math.max(0, limit - 1);
            // Batch device logging, expired-session cleanup, and eviction selection into one D1 round trip.
            const selectEvict = db
              .prepare(
                `SELECT id, token FROM session
                 WHERE user_id = ?1 AND id != ?2
                   AND id NOT IN (
                     SELECT id FROM session
                     WHERE user_id = ?1 AND id != ?2
                     ORDER BY created_at DESC, id DESC
                     LIMIT ?3
                   )`,
              )
              .bind(created.userId, created.id, keepOthers);
            const deleteExpired = db
              .prepare('DELETE FROM session WHERE user_id = ?1 AND expires_at <= ?2')
              .bind(created.userId, now);
            let toEvict: { id: string; token: string }[] = [];
            try {
              const [, , evictRes] = await db.batch([
                db
                  .prepare(`INSERT INTO device_log (id, user_id, device, city, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING`)
                  .bind(created.id, created.userId, deviceLabel(created.userAgent), city, now),
                deleteExpired,
                selectEvict,
              ]);
              toEvict = (evictRes?.results ?? []) as { id: string; token: string }[];
            } catch (e) {
              console.warn(JSON.stringify({ event: 'device_log_failed', error: String(e) }));
              const [, evictRes] = await db.batch([deleteExpired, selectEvict]);
              toEvict = (evictRes?.results ?? []) as { id: string; token: string }[];
            }
            if (!toEvict.length) return;
            const stmts: D1PreparedStatement[] = [];
            for (const s of toEvict) {
              const tokenHash = await hashToken(s.token);
              stmts.push(
                db
                  .prepare(
                    `INSERT INTO session_eviction (token_hash, evicted_at)
                     VALUES (?1, ?2)
                     ON CONFLICT (token_hash) DO UPDATE SET evicted_at = excluded.evicted_at`,
                  )
                  .bind(tokenHash, now),
              );
              stmts.push(db.prepare('DELETE FROM session WHERE id = ?1').bind(s.id));
            }
            stmts.push(...endDevices(db, toEvict.map((s) => s.id), 'limit', now));
            await db.batch(stmts);
            if (ctx) {
              const key = ctx.request ?? ctx;
              evictedSessions.set(key, (evictedSessions.get(key) ?? 0) + toEvict.length);
            }
          },
        },
      },
    },
    // Sign-up for an address held by an unverified account replaces that account (see
    // replaceUnverifiedByEmail): the person who proves the inbox is the one who last chose a password.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // A guessable password is refused wherever one is chosen (length is Better Auth's own rule).
        if (ctx.path === '/sign-up/email' || ctx.path === '/reset-password' || ctx.path === '/change-password') {
          const body = ctx.body as { password?: unknown; newPassword?: unknown } | undefined;
          const chosen = ctx.path === '/sign-up/email' ? body?.password : body?.newPassword;
          if (typeof chosen === 'string' && chosen.length >= 8 && isWeakPassword(chosen)) {
            throw new APIError('BAD_REQUEST', { message: 'Password is too easy to guess', code: 'PASSWORD_TOO_WEAK' });
          }
        }
        if (ctx.path === '/reset-password') {
          const b = ctx.body as { token?: unknown } | undefined;
          const q = ctx.query as { token?: unknown } | undefined;
          const token = typeof b?.token === 'string' && b.token ? b.token : typeof q?.token === 'string' && q.token ? q.token : null;
          if (token) {
            const row = await db
              .prepare(`SELECT value FROM verification WHERE identifier = ?1 AND expires_at > ?2 LIMIT 1`)
              .bind(`reset-password:${token}`, Date.now())
              .first<{ value: string }>()
              .catch(() => null);
            if (row?.value) resetPasswordUserIds.set(ctx.request ?? ctx, row.value);
          }
          return;
        }
        if (ctx.path !== '/sign-up/email') return;
        const b = ctx.body as { email?: unknown; password?: unknown; name?: unknown; callbackURL?: unknown } | undefined;
        if (typeof b?.email === 'string') {
          const normalized = b.email.trim().toLowerCase();
          if (normalized.endsWith('.invalid') || PLACEHOLDER_EMAIL.test(normalized)) {
            throw new APIError('BAD_REQUEST', { message: 'invalid_email', code: 'INVALID_EMAIL' });
          }
        }
        if (!verify) return;
        if (b?.callbackURL !== undefined && b?.callbackURL !== null && !isValidCallbackURL(b.callbackURL, env.BETTER_AUTH_URL)) {
          throw new APIError('BAD_REQUEST', { message: 'invalid_callback_url' });
        }
        const since = Number(env.EMAIL_VERIFY_SINCE);
        // Only a request Better Auth would accept replaces anything: a malformed one (an over-long
        // password, say) is refused later, and must not have deleted the pending account first.
        const ok =
          typeof b?.email === 'string' && b.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) &&
          typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128 &&
          typeof b.name === 'string' && b.name.trim().length > 0 && b.name.length <= 100;
        if (ok && since > 0) await replaceUnverifiedByEmail(db, b!.email as string, since);
      }),
      after: createAuthMiddleware(async (ctx) => {
        const path = ctx.path ?? '';
        if (path === '/reset-password' || path === '/change-password') {
          const key = ctx.request ?? ctx;
          const returned = ctx.context.returned;
          const ok =
            returned !== undefined &&
            returned !== null &&
            !(returned instanceof Error) &&
            !(returned instanceof APIError) &&
            (!(returned instanceof Response) || returned.ok);
          let userId: string | undefined;
          if (path === '/reset-password') {
            const captured = resetPasswordUserIds.get(key);
            resetPasswordUserIds.delete(key);
            if (ok && captured && (returned instanceof Response || (returned as { status?: unknown }).status === true)) {
              userId = captured;
            }
          } else if (ok) {
            const fromReturn = (returned as { user?: { id?: unknown } }).user?.id;
            const fromSession = ctx.context.session?.user?.id;
            if (typeof fromReturn === 'string' && fromReturn) userId = fromReturn;
            else if (typeof fromSession === 'string' && fromSession) userId = fromSession;
          }
          if (userId) {
            await db
              .prepare('DELETE FROM push_token WHERE user_id = ?1')
              .bind(userId)
              .run()
              .catch((e) => console.warn(JSON.stringify({ event: 'push_token_purge_failed', error: String(e) })));
          }
          return;
        }
        if (
          !path.startsWith('/sign-in/') &&
          !path.startsWith('/callback/') &&
          path !== '/phone/firebase' &&
          path !== '/line/liff' &&
          path !== '/native/exchange'
        ) {
          return;
        }
        const key = ctx.request ?? ctx;
        const count = evictedSessions.get(key) ?? 0;
        if (count > 0) {
          ctx.setHeader('X-Bee-Sessions-Evicted', String(count));
          evictedSessions.delete(key);
        }
      }),
    },
    plugins: [
      anonymous({
        ...anonymousBase,
        // Move the guest's progress, then retire their identity with a durable purge entry.
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (newUser.user.isAnonymous || newUser.user.id === anonymousUser.user.id) return;
          if (!deps.progress) throw new Error('UserProgress namespace missing: cannot move guest progress');
          await moveProgress(db, deps.progress, anonymousUser.user.id, newUser.user.id);
        },
      }),
      beereadyAuthExtensions({
        env,
        db,
        progress: deps.progress,
        moveProgress,
        verifyPhoneToken: deps.verifyPhoneToken,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Copies a guest's Durable Object into the target user's object (union of attempts, profile kept
 * if the target already has one), then erases the guest's object. Idempotent: attempts are keyed
 * by ID, so a retry after a partial failure does not double-count. The guest's weekly-league XP
 * moves too: its board rows are removed and the XP is added to the target's (see importData).
 * The guest's object refuses writes (and a second move) from the snapshot on (exportForMove), so
 * an attempt sent by another tab meanwhile is refused and sent again by the app, not accepted and
 * then erased; it is erased only while that fence still stands (finishMove).
 */
export async function moveProgress(
  db: D1Database,
  ns: DurableObjectNamespace<UserProgress>,
  fromUserId: string,
  toUserId: string,
  /**
   * The server time the import counts with (its weeks). By default the time just after the guest's
   * snapshot, so the weeks include every set the snapshot holds.
   */
  nowMs?: number,
): Promise<{ attemptsAdded: number }> {
  if (fromUserId === toUserId) return { attemptsAdded: 0 };
  const from = ns.getByName(fromUserId);
  const to = ns.getByName(toUserId);
  // Deletion (or an earlier link) already retired this source: there is nothing left to move.
  const exportForMove = () =>
    from.exportForMove(toUserId, fromUserId).catch((error: unknown) => {
      if (isUserDeleted(error)) return null;
      throw error;
    });
  let move = await exportForMove();
  if (move && 'error' in move && move.pending) {
    const { to, token } = move.pending;
    const imported = await ns.getByName(to).settleMove(fromUserId, token);
    await from.endMove(token, imported);
    move = await exportForMove();
  }
  if (!move) return { attemptsAdded: 0 };
  if ('error' in move) throw new Error('this guest is already being moved to an account');
  const { token, dump } = move;
  // Not the time the sign-in started: a set the guest finished just after Monday 00:00, before the
  // snapshot, must move with its week (the import charges its day and transfers only its weeks).
  const at = nowMs ?? Date.now();
  const owner = dump.ranking?.movedTo;
  let result: { attemptsAdded: number };
  try {
    const imported = await to.importData(dump, at, toUserId, { guestId: fromUserId, token });
    if (imported.cancelled) throw new Error('guest move was cancelled');
    result = imported;
    if (dump.ranking && owner && owner !== toUserId) {
      // The guest's weekly XP belongs to the account an earlier move went to: what the guest
      // earned since goes there too (only what it has not had), before the guest is erased. Only
      // the XP: that account's name stays its own (one it cleared is not brought back by a sign-in
      // with another account); its first move already offered it the guest's name.
      const ranking = { ...dump.ranking, displayName: null };
      await ns.getByName(owner).importData({ version: 1, profile: null, attempts: [], reports: [], ranking }, at, owner);
    }
  } catch (e) {
    // Resolve the claim at the destination because the reply can be lost after it commits.
    const imported = await to.settleMove(fromUserId, token).catch(() => null);
    await from.endMove(token, imported).catch(() => {});
    throw e;
  }
  // The import took longer than the fence: the guest may have saved more since the snapshot, so it
  // is not erased and the sign-in fails. Signing in again copies what was saved since: attempts are
  // keyed by ID, and the weekly XP the guest earned since is added (see mergeRanking). The weekly
  // XP stays with this first account: a sign-in with another one copies the progress there and
  // the newer weekly XP here.
  if (!(await from.finishMove(token, toUserId))) throw new Error('guest move took too long; the guest was kept');
  // Then the guest's identity goes (D1), and its object keeps only a tombstone (retireLinkedGuest).
  await retireLinkedGuest(db, ns, fromUserId);
  console.log(JSON.stringify({ event: 'guest_progress_moved', attempts: dump.attempts.length, added: result.attemptsAdded }));
  return result;
}
