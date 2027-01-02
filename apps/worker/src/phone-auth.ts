/**
 * Firebase Phone Auth ID-token verification for Cloudflare Workers (pure WebCrypto, zero Node/Admin SDK).
 * Fetches Google's public JWKS for Firebase secure tokens and validates RS256 signature + claims.
 */

export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const E164_RE = /^\+[1-9]\d{7,14}$/;
const CLOCK_SKEW_SEC = 60;

export interface VerifiedPhoneToken {
  uid: string;
  phoneNumber: string;
  authTime: number;
}

export interface VerifyPhoneTokenOptions {
  fetchImpl?: typeof fetch;
  nowSec?: number;
  jwksOverride?: { keys: JsonWebKeyWithKid[] };
}

type JsonWebKeyWithKid = JsonWebKey & { kid?: string; alg?: string };

const JWKS_FORCE_REFRESH_COOLDOWN_MS = 60_000;

let cachedJwks: { keys: JsonWebKeyWithKid[]; expiresAt: number } | null = null;
let lastForcedRefreshAt = 0;
let inflightJwksRefresh: Promise<JsonWebKeyWithKid[]> | null = null;

function base64UrlToBytes(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(input)) throw new Error('invalid_token');
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseJsonPart<T>(b64url: string): T {
  const text = new TextDecoder().decode(base64UrlToBytes(b64url));
  return JSON.parse(text) as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMaxAge(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const m = /max-age=(\d+)/i.exec(cacheControl);
  return m ? Math.max(60, Math.min(86_400, Number(m[1]))) : 3600;
}

async function doFetchFirebaseJwks(fetchImpl: typeof fetch, now: number): Promise<JsonWebKeyWithKid[]> {
  const res = await fetchImpl(FIREBASE_JWKS_URL, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error('firebase_jwks_unavailable');
  }
  const body = (await res.json()) as { keys?: JsonWebKeyWithKid[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) throw new Error('firebase_jwks_empty');
  const maxAge = parseMaxAge(res.headers.get('cache-control'));
  cachedJwks = { keys: body.keys, expiresAt: now + maxAge * 1000 };
  return body.keys;
}

async function fetchFirebaseJwks(fetchImpl: typeof fetch, forceRefresh = false): Promise<JsonWebKeyWithKid[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) return cachedJwks.keys;
  if (forceRefresh) {
    if (inflightJwksRefresh) return inflightJwksRefresh;
    if (now - lastForcedRefreshAt < JWKS_FORCE_REFRESH_COOLDOWN_MS) {
      return cachedJwks?.keys ?? [];
    }
    lastForcedRefreshAt = now;
    inflightJwksRefresh = doFetchFirebaseJwks(fetchImpl, now).finally(() => {
      inflightJwksRefresh = null;
    });
    return inflightJwksRefresh;
  }
  return doFetchFirebaseJwks(fetchImpl, now);
}

export function clearFirebaseJwksCache() {
  cachedJwks = null;
  lastForcedRefreshAt = 0;
  inflightJwksRefresh = null;
}

/**
 * Verifies a Firebase Auth ID token issued via Phone Number sign-in.
 * Throws a short error code string on any failure so callers can safely return 401.
 */
export async function verifyFirebasePhoneToken(
  idToken: string,
  projectId: string,
  opts: VerifyPhoneTokenOptions = {},
): Promise<VerifiedPhoneToken> {
  if (typeof idToken !== 'string' || !idToken || idToken.length > 8192) throw new Error('invalid_token');
  if (!projectId) throw new Error('phone_auth_unconfigured');

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('invalid_token');
  const [headerPart, payloadPart, sigPart] = parts as [string, string, string];

  let headerRaw: unknown;
  let payloadRaw: unknown;
  try {
    headerRaw = parseJsonPart(headerPart);
    payloadRaw = parseJsonPart(payloadPart);
  } catch {
    throw new Error('invalid_token');
  }
  if (!isPlainObject(headerRaw) || !isPlainObject(payloadRaw)) {
    throw new Error('invalid_token');
  }
  const header = headerRaw as { alg?: unknown; kid?: unknown };
  const payload = payloadRaw as {
    iss?: unknown;
    aud?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    phone_number?: unknown;
    firebase?: unknown;
  };

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.kid.length > 256) {
    throw new Error('invalid_token_alg');
  }

  // Validate structural and claim predicates before any JWKS fetch or forced refresh so forged
  // tokens with arbitrary `kid` values cannot trigger upstream refreshes.
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.iss !== expectedIssuer) throw new Error('invalid_issuer');
  if (payload.aud !== projectId) throw new Error('invalid_audience');
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) throw new Error('invalid_subject');
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new Error('token_expired');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + CLOCK_SKEW_SEC) {
    throw new Error('invalid_iat');
  }
  if (
    typeof payload.auth_time !== 'number' ||
    !Number.isFinite(payload.auth_time) ||
    payload.auth_time > nowSec + CLOCK_SKEW_SEC
  ) {
    throw new Error('invalid_auth_time');
  }
  const firebaseClaim = isPlainObject(payload.firebase) ? payload.firebase : null;
  if (firebaseClaim?.sign_in_provider !== 'phone') throw new Error('not_phone_provider');
  if (typeof payload.phone_number !== 'string' || !E164_RE.test(payload.phone_number)) {
    throw new Error('missing_phone_number');
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const hadCache = !opts.jwksOverride?.keys && !!cachedJwks && cachedJwks.expiresAt > Date.now();
  let keys = opts.jwksOverride?.keys ?? (await fetchFirebaseJwks(fetchImpl));
  let jwk = keys.find((k) => k.kid === header.kid);
  // Single cooldown-gated, single-flight cache-bypassing retry for Firebase key rotation.
  if (!jwk && !opts.jwksOverride?.keys && hadCache) {
    keys = await fetchFirebaseJwks(fetchImpl, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('unknown_signing_key');

  let validSig = false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signedData = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
    const signature = base64UrlToBytes(sigPart);
    validSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signedData);
  } catch {
    throw new Error('invalid_token');
  }
  if (!validSig) throw new Error('invalid_signature');

  return {
    uid: payload.sub,
    phoneNumber: payload.phone_number,
    authTime: payload.auth_time,
  };
}

/** Normalizes Thai mobile input (`08x-xxx-xxxx`, `+66...`, `66...`) to E.164 (`+66xxxxxxxxx`), or null if invalid. */
export function normalizeThaiPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (/^\+66[689]\d{8}$/.test(cleaned)) return cleaned;
  if (/^66[689]\d{8}$/.test(cleaned)) return `+${cleaned}`;
  if (/^0[689]\d{8}$/.test(cleaned)) return `+66${cleaned.slice(1)}`;
  return null;
}

/** Formats an E.164 number into a masked default display name (e.g. `08x-xxx-1234`). */
export function maskPhoneDisplay(e164: string): string {
  if (/^\+66[689]\d{8}$/.test(e164)) {
    const local = `0${e164.slice(3)}`;
    return `${local.slice(0, 2)}x-xxx-${local.slice(-4)}`;
  }
  const tail = e164.replace(/\D/g, '').slice(-4);
  return `ผู้ใช้ ••••${tail}`;
}
