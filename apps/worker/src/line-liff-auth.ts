export const LINE_VERIFY_ENDPOINT = 'https://api.line.me/oauth2/v2.1/verify';

export interface VerifiedLineLiffToken {
  sub: string;
  aud: string;
  name?: string;
  picture?: string;
  email?: string;
}

/**
 * Safely base64url-decodes the JWT payload solely as an unverified `aud` hint so we know which
 * allowed LINE channel ID to pass to LINE's official verification endpoint.
 */
function peekJwtAudience(idToken: string): string | undefined {
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const binary = atob(b64 + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { aud?: unknown };
    return typeof parsed.aud === 'string' && parsed.aud.trim() ? parsed.aud.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Verifies a LINE LIFF ID token against LINE's official `/oauth2/v2.1/verify` endpoint,
 * accepting tokens issued for any channel ID in `allowedChannelIds` (MINI App + LINE Login
 * under the same LINE Provider).
 */
export async function verifyLineLiffIdToken(
  idToken: string,
  allowedChannelIds: string[],
  nonce?: string,
): Promise<VerifiedLineLiffToken> {
  const token = idToken.trim();
  if (!token) throw new Error('missing_id_token');
  const allowed = Array.from(new Set(allowedChannelIds.map((id) => id.trim()).filter(Boolean)));
  if (allowed.length === 0) throw new Error('line_liff_disabled');

  const audHint = peekJwtAudience(token);
  if (audHint !== undefined && !allowed.includes(audHint)) {
    throw new Error('invalid_audience');
  }
  const clientId = audHint && allowed.includes(audHint) ? audHint : allowed[0]!;

  const params = new URLSearchParams({
    id_token: token,
    client_id: clientId,
    ...(nonce ? { nonce } : {}),
  });

  const res = await fetch(LINE_VERIFY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error('invalid_token');
  }

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') throw new Error('invalid_token');

  const sub = typeof data.sub === 'string' ? data.sub.trim() : '';
  const aud = typeof data.aud === 'string' ? data.aud.trim() : '';
  if (!sub) throw new Error('invalid_token');
  if (aud !== clientId || !allowed.includes(aud)) throw new Error('invalid_audience');
  if (data.iss !== undefined && data.iss !== 'https://access.line.me') throw new Error('invalid_issuer');
  if (nonce && data.nonce !== nonce) throw new Error('invalid_nonce');

  return {
    sub,
    aud,
    name: typeof data.name === 'string' ? data.name.trim() || undefined : undefined,
    picture: typeof data.picture === 'string' ? data.picture.trim() || undefined : undefined,
    email: typeof data.email === 'string' ? data.email.trim() || undefined : undefined,
  };
}
