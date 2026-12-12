import { authClient } from './auth-client';
import { getLiffTokens } from './liff';

/**
 * Inside LINE: exchange the LIFF ID token + access token for a Better Auth session. No redirect.
 * Better Auth verifies the ID token with LINE's /oauth2/v2.1/verify endpoint using our channel ID
 * as client_id, so the LIFF app must belong to the same LINE Login channel as LINE_CLIENT_ID.
 */
export async function signInWithLiff(): Promise<{ ok: true } | { ok: false; error: string }> {
  const tokens = getLiffTokens();
  if (!tokens) return { ok: false, error: 'LIFF is not logged in' };
  const { error } = await authClient.signIn.social({
    provider: 'line',
    idToken: {
      token: tokens.idToken,
      accessToken: tokens.accessToken,
      ...(tokens.nonce ? { nonce: tokens.nonce } : {}),
    },
  });
  if (error) return { ok: false, error: `${error.status ?? ''} ${error.code ?? ''} ${error.message ?? ''}`.trim() };
  return { ok: true };
}

/** Outside LINE (Safari, Chrome, iPad): classic OAuth redirect through access.line.me. */
export async function signInWithRedirect(returnTo = '/home'): Promise<void> {
  await authClient.signIn.social({
    provider: 'line',
    callbackURL: returnTo,
    errorCallbackURL: '/?authError=1',
  });
}
