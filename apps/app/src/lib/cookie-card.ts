/** How much of the screen's bottom the open cookie card takes (0 once answered), so a page can keep its main button above it. */
import { useSyncExternalStore } from 'react';

let space = 0;
const subs = new Set<() => void>();

export function setCookieCardSpace(px: number) {
  if (px === space) return;
  space = px;
  subs.forEach((f) => f());
}

export function useCookieCardSpace(): number {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => space,
    () => 0,
  );
}

/** Opens the cookie settings from a link in the page (there is no floating cookie button). */
let open: (() => void) | null = null;
export const onOpenCookieSettings = (f: (() => void) | null) => void (open = f);
export const openCookieSettings = () => open?.();
