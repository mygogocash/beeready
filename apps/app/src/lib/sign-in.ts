/**
 * Native stub: LINE sign-in on iOS/Android (LINE SDK or expo-web-browser + Better Auth Expo plugin)
 * is out of scope for the MINI App spike. This file only exists so native builds compile.
 */
export async function signInWithLiff(): Promise<{ ok: false; error: string }> {
  return { ok: false, error: 'LIFF is web-only' };
}

export async function signInWithRedirect(_returnTo = '/home'): Promise<void> {
  throw new Error('Native LINE sign-in is not part of this spike');
}
