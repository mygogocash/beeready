import { thaiLineBreaks } from '@beeready/shared';
import { type ReactNode, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

/**
 * Thai line breaking for on-screen text (see packages/shared/src/thai.ts): invisible hints that stop
 * Chrome from breaking a line inside a syllable ("ตามพ|ระราชบัญญัติ"). Used by T, RichText, Txt
 * and RichTxt.
 */

const THAI = /[ก-๎]/;
const cache = new Map<string, string>();
const CACHE_MAX = 4000;

/** `text` with Thai line-break hints (cached; text without Thai is returned as is). */
export function hintThai(text: string): string {
  if (!THAI.test(text)) return text;
  let out = cache.get(text);
  if (out === undefined) {
    out = thaiLineBreaks(text);
    if (cache.size >= CACHE_MAX) cache.clear();
    cache.set(text, out);
  }
  return out;
}

const subscribe = () => () => {};

/**
 * True on web once the page is hydrated. The static HTML is rendered without hints and hydrated
 * without them, so it matches whatever the build machine's segmenter would have said; the hints
 * come in on the next render, from the browser's own segmenter. Native has no Intl.Segmenter.
 */
export function useThaiHints(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => Platform.OS === 'web',
    () => false,
  );
}

/** Text children with hints (other children untouched). */
export function withThaiHints(children: ReactNode, on: boolean): ReactNode {
  if (!on) return children;
  if (typeof children === 'string') return hintThai(children);
  if (Array.isArray(children)) return children.map((c: ReactNode) => (typeof c === 'string' ? hintThai(c) : c));
  return children;
}
