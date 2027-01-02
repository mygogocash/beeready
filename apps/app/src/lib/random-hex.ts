/**
 * `bytes` random bytes as hex. crypto.getRandomValues works on the web (also outside secure
 * contexts) but is not always there on a phone's JS engine, where calling it unguarded threw (and
 * account deletion with it). The ids made by `randomHex` (a deletion request, a guest id) only need
 * to be unique, not secret, so its fallback is Math.random. Use `secureRandomHex` for nonces and
 * any security-sensitive value.
 */
export function randomHex(bytes: number): string {
  const out = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(out);
  else for (let i = 0; i < bytes; i++) out[i] = Math.floor(Math.random() * 256);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Cryptographically secure `bytes` random bytes as lowercase hex. Requires
 * `globalThis.crypto.getRandomValues` and throws instead of falling back to `Math.random()`.
 */
export function secureRandomHex(bytes: number): string {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('Cryptographically secure random generator (crypto.getRandomValues) is unavailable');
  }
  const out = new Uint8Array(bytes);
  c.getRandomValues(out);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}
