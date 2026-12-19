import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { anonymous } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';

import { anonymousBase, googleProvider, lineProvider, sharedOptions } from './auth-options';
import * as schema from './db/schema';
import { type Env, emailVerificationOn, googleEnabled, lineEnabled } from './env';
import { forgetSettings, loadSettings, maxDevices } from './kru/settings';
import { verificationMail } from './kru/mail';
import { hashPassword, verifyPassword } from './kru/password';
import { isUserDeleted, type UserProgress } from './progress-do';
import { replaceUnverifiedByEmail } from './unverified-cleanup';
import { retireLinkedGuest } from './user-deletion';

export interface AuthDeps {
  /** D1 binding to use (e.g. a counting proxy); defaults to env.DB. */
  db?: D1Database;
  /** UserProgress namespace (ctx.exports.UserProgress), needed to move a guest's progress. */
  progress?: DurableObjectNamespace<UserProgress>;
}

/** Account id each verify-email request was checked against (see beforeEmailVerification). */
const checkedForVerification = new WeakMap<Request, string>();

export function createAuth(env: Env, deps: AuthDeps = {}) {
  const verify = emailVerificationOn(env);
  const socialProviders: NonNullable<BetterAuthOptions['socialProviders']> = {};
  if (googleEnabled(env)) socialProviders.google = googleProvider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET!);
  if (lineEnabled(env)) socialProviders.line = lineProvider(env.LINE_CHANNEL_ID, env.LINE_CHANNEL_SECRET!);

  return betterAuth({
    ...sharedOptions,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(deps.db ?? env.DB, { schema }), {
      provider: 'sqlite',
      schema,
      // D1 has no interactive transactions; Better Auth runs the steps sequentially.
      transaction: false,
    }),
    socialProviders,
    // The ครูผู้ช่วย register page: email and password. PBKDF2 through WebCrypto instead of the
    // default scrypt (src/kru/password.ts). With a mail sender (RESEND_API_KEY), the address must be
    // verified before signing in: nobody can hold an address they don't own, and sign-up answers a
    // taken address like a new one (Better Auth's generic answer), so it no longer tells which
    // addresses have accounts. Without one (local runs, tests), sign-up signs in at once.
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: !verify,
      requireEmailVerification: verify,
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
            // Better Auth checks the link's account, then writes "verified" by email. A sign-up that
            // replaced the account in between would get verified without owning the mailbox, so remember
            // who was checked and undo the write if the verified row is someone else.
            beforeEmailVerification: async (checked: { id: string }, request?: Request) => {
              if (request) checkedForVerification.set(request, checked.id);
            },
            afterEmailVerification: async (updated: { id: string }, request?: Request) => {
              const checkedId = request ? checkedForVerification.get(request) : undefined;
              if (checkedId === updated.id) return;
              const db = deps.db ?? env.DB;
              await db.batch([
                db.prepare('UPDATE user SET email_verified = 0 WHERE id = ?').bind(updated.id),
                db.prepare('DELETE FROM session WHERE user_id = ?').bind(updated.id),
              ]);
            },
            sendVerificationEmail: async ({ user, url }: { user: { email: string; name: string }; url: string }) => {
              await verificationMail(env, user, url);
            },
          },
        }
      : {}),
    // Sign-up for an address held by an unverified account replaces that account (see
    // replaceUnverifiedByEmail): the person who proves the inbox is the one who last chose a password.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!verify || ctx.path !== '/sign-up/email') return;
        const since = Number(env.EMAIL_VERIFY_SINCE);
        const email = (ctx.body as { email?: unknown } | undefined)?.email;
        // Only a request Better Auth would accept replaces anything: a malformed one (an over-long
        // password, say) is refused later, and must not have deleted the pending account first.
        const b = ctx.body as { email?: unknown; password?: unknown; name?: unknown } | undefined;
        const ok =
          typeof b?.email === 'string' && b.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) &&
          typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128 &&
          typeof b.name === 'string' && b.name.trim().length > 0 && b.name.length <= 100;
        if (ok && since > 0) await replaceUnverifiedByEmail(deps.db ?? env.DB, b!.email as string, since);
      }),
    },
    // One account may be signed in on a limited number of devices at once (admin setting, 2 by
    // default). A newer sign-in signs the oldest devices out.
    databaseHooks: {
      session: {
        create: {
          after: async (created: { userId: string }) => {
            const db = deps.db ?? env.DB;
            await loadSettings(db);
            await db
              .prepare(
                `DELETE FROM session WHERE user_id = ?1 AND id NOT IN (SELECT id FROM session WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2)`,
              )
              .bind(created.userId, maxDevices())
              .run();
          },
        },
      },
    },
    plugins: [
      anonymous({
        ...anonymousBase,
        // Move the guest's progress, then retire their identity with a durable purge entry.
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          if (newUser.user.isAnonymous || newUser.user.id === anonymousUser.user.id) return;
          if (!deps.progress) throw new Error('UserProgress namespace missing: cannot move guest progress');
          await moveProgress(deps.db ?? env.DB, deps.progress, anonymousUser.user.id, newUser.user.id);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Copies a guest's Durable Object into the target user's object (union of attempts, profile kept
 * if the target already has one), then erases the guest's object. Idempotent: attempts are keyed
 * by ID, so a retry after a partial failure does not double-count.
 */
export async function moveProgress(
  db: D1Database,
  ns: DurableObjectNamespace<UserProgress>,
  fromUserId: string,
  toUserId: string,
): Promise<{ attemptsAdded: number }> {
  if (fromUserId === toUserId) return { attemptsAdded: 0 };
  const from = ns.getByName(fromUserId);
  const to = ns.getByName(toUserId);
  const dump = await from.exportData().catch((error: unknown) => {
    // Deletion (or an earlier link) already retired this source.
    if (isUserDeleted(error)) return null;
    throw error;
  });
  if (!dump) return { attemptsAdded: 0 };
  const result = await to.importData(dump);
  await retireLinkedGuest(db, ns, fromUserId);
  console.log(JSON.stringify({ event: 'guest_progress_moved', attempts: dump.attempts.length, added: result.attemptsAdded }));
  return result;
}
