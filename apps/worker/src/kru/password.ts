/**
 * Email sign-up passwords: PBKDF2-SHA-256 through WebCrypto, which runs natively in workerd.
 * Better Auth's default (scrypt in JavaScript) costs far more CPU per sign-in on a Worker.
 * 100,000 iterations is the most workerd allows for PBKDF2 (the admin uses the same, see PR #2).
 *
 * Stored as "pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>", so the cost can change later.
 */
const ITERATIONS = 100_000;
const PREFIX = 'pbkdf2-sha256';

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${PREFIX}$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

export async function verifyPassword({ hash, password }: { hash: string; password: string }): Promise<boolean> {
  const parts = hash.split('$');
  if (parts.length !== 4) return false;
  const [prefix, iter, salt, expected] = parts;
  const iterations = Number(iter);
  if (prefix !== PREFIX || !salt || !expected || !Number.isInteger(iterations) || iterations < 1 || iterations > ITERATIONS) return false;
  let saltBytes: Uint8Array;
  let want: Uint8Array;
  try {
    saltBytes = unb64(salt);
    want = unb64(expected);
  } catch {
    return false;
  }
  const actual = await derive(password, saltBytes, iterations);
  if (actual.length !== want.length) return false;
  return crypto.subtle.timingSafeEqual(actual, want);
}
