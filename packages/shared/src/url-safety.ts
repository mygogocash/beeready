/**
 * Runtime URL and internal path guards to prevent javascript:, data:, protocol-relative,
 * backslash, and control-character redirects or links.
 */

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const WS_OR_CONTROL_RE = /[\s\u0000-\u001f\u007f]/;

/** Returns true when `value` is a valid https: URL with no whitespace or ASCII control characters. */
export function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || WS_OR_CONTROL_RE.test(value)) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Returns true when `value` is a valid http: or https: URL with no ASCII control characters. */
export function isSafeExternalHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || CONTROL_CHAR_RE.test(value)) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** Returns true when `value` is a relative root-anchored internal path without `//`, `/\`, or control chars. */
export function isSafeInternalPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\') &&
    !CONTROL_CHAR_RE.test(value)
  );
}
