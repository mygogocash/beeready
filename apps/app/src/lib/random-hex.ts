/**
 * `bytes` random bytes as hex. crypto.getRandomValues works on the web (also outside secure
 * contexts) but is not always there on a phone's JS engine, where calling it unguarded threw (and
 * account deletion with it). The ids made here (a deletion request, a guest id) only need to be
 * unique, not secret, so the fallback is Math.random.
 */
export function randomHex(bytes: number): string {
  const out = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(out);
  else for (let i = 0; i < bytes; i++) out[i] = Math.floor(Math.random() * 256);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}
