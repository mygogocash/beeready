import { type Env, appleWebEnabled } from './env';

const APPLE_AUDIENCE = 'https://appleid.apple.com';
const DEFAULT_TTL_SEC = 300;
const MAX_TTL_SEC = 15_777_000;
const CACHE_MARGIN_SEC = 60;

interface CachedSecret {
  jwt: string;
  exp: number;
}

const secretCache = new Map<string, CachedSecret>();

function b64uBytes(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uJson(obj: unknown): string {
  return b64uBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToPkcs8Der(privateKeyPem: string): Uint8Array<ArrayBuffer> {
  const normalized = privateKeyPem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!normalized) throw new Error('empty_apple_private_key');
  const bin = atob(normalized);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Mints a short-lived ES256 client-secret JWT for Sign in with Apple using WebCrypto.
 * Supports both multiline PEM and literal `\n`-escaped single-line PEM.
 */
export async function mintAppleClientSecret(params: {
  teamId: string;
  keyId: string;
  clientId: string;
  privateKeyPem: string;
  nowSec?: number;
  ttlSec?: number;
}): Promise<string> {
  const now = params.nowSec ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(params.ttlSec ?? DEFAULT_TTL_SEC, MAX_TTL_SEC));
  const der = pemToPkcs8Der(params.privateKeyPem);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const header = { alg: 'ES256', kid: params.keyId, typ: 'JWT' };
  const payload = {
    iss: params.teamId,
    iat: now,
    exp: now + ttl,
    aud: APPLE_AUDIENCE,
    sub: params.clientId,
  };
  const signingInput = `${b64uJson(header)}.${b64uJson(payload)}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(signingInput),
    ),
  );
  if (sig.byteLength !== 64) {
    throw new Error(`unexpected_es256_sig_length_${sig.byteLength}`);
  }
  return `${signingInput}.${b64uBytes(sig)}`;
}

/** Clears the in-memory Apple client secret cache (used in tests). */
export function clearAppleSecretCache(): void {
  secretCache.clear();
}

/**
 * Resolves the active Sign in with Apple client secret for Web/Android OAuth.
 * Reuses cached minted JWTs until 60s before expiry (4 min cache for 5 min TTL).
 */
export async function resolveAppleClientSecret(env: Env, nowSec?: number): Promise<string | undefined> {
  if (env.APPLE_CLIENT_SECRET) return env.APPLE_CLIENT_SECRET;
  if (!appleWebEnabled(env)) return undefined;

  const teamId = env.APPLE_TEAM_ID!;
  const keyId = env.APPLE_KEY_ID!;
  const clientId = env.APPLE_CLIENT_ID!;
  const privateKeyPem = env.APPLE_PRIVATE_KEY!;
  const keyFingerprint = await sha256Hex(privateKeyPem);
  const cacheKey = `${teamId}:${keyId}:${clientId}:${keyFingerprint}`;
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const cached = secretCache.get(cacheKey);
  if (cached && now < cached.exp - CACHE_MARGIN_SEC) {
    return cached.jwt;
  }

  const jwt = await mintAppleClientSecret({
    teamId,
    keyId,
    clientId,
    privateKeyPem,
    nowSec: now,
    ttlSec: DEFAULT_TTL_SEC,
  });
  secretCache.set(cacheKey, { jwt, exp: now + DEFAULT_TTL_SEC });
  return jwt;
}
