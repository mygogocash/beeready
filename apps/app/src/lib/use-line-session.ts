import { useEffect, useRef, useState } from 'react';

import { authClient } from './auth-client';
import { signInWithLiff } from './sign-in';
import { useLiffStatus } from './use-liff';

export type LineSessionState =
  | { kind: 'loading'; detail: string }
  | { kind: 'signed-in'; name: string; image: string | null; via: 'liff-id-token' | 'existing-session' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

/**
 * Glue between LIFF and Better Auth:
 * - inside LINE, once liff.init() resolves and no session exists, sign in silently with the ID token;
 * - outside LINE, report signed-out and let the user press the LINE button (redirect flow).
 */
export function useLineSession(): LineSessionState {
  const liff = useLiffStatus();
  const session = authClient.useSession();
  const attempted = useRef(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [via, setVia] = useState<'liff-id-token' | 'existing-session'>('existing-session');

  const inLine = liff.state === 'ready' && liff.inClient && liff.loggedIn;
  const hasSession = !!session.data?.user;

  useEffect(() => {
    if (!inLine || hasSession || session.isPending || attempted.current) return;
    attempted.current = true;
    setVia('liff-id-token');
    signInWithLiff().then((r) => {
      if (!r.ok) setSignInError(r.error);
      // Better Auth's client refetches the session atom after signIn.social succeeds.
    });
  }, [inLine, hasSession, session.isPending]);

  if (signInError) return { kind: 'error', message: signInError };
  if (session.error) return { kind: 'error', message: session.error.message ?? 'session error' };
  if (hasSession) {
    const u = session.data!.user;
    return { kind: 'signed-in', name: u.name, image: u.image ?? null, via };
  }
  if (liff.state === 'pending') return { kind: 'loading', detail: 'liff.init()' };
  if (session.isPending) return { kind: 'loading', detail: 'session' };
  if (inLine) return { kind: 'loading', detail: 'signing in with LINE' };
  return { kind: 'signed-out' };
}
