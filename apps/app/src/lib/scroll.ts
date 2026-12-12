import { Platform } from 'react-native';

/** The nearest ancestor that scrolls vertically (React Native Web's ScrollView is a scrolling div). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  const page = document.scrollingElement as HTMLElement | null;
  return page && page.scrollHeight > page.clientHeight ? page : null;
}

/**
 * Scrolls the element with `testID` fully into its scroll area, `margin` px clear of the edges, when
 * part of it is hidden; an element taller than the area shows its top. Used after the lesson footer
 * grows (feedback panel, check error), which shortens the area above it: on a phone the chosen
 * answer could otherwise end up under the panel. Web only (testID is data-testid there).
 */
export function revealInScroll(testID: string, margin = 16): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const el = document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  const area = el ? scrollParent(el) : null;
  if (!el || !area) return;
  const box = el.getBoundingClientRect();
  const view = area === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : area.getBoundingClientRect();
  let delta = 0;
  if (box.bottom > view.bottom - margin) delta = box.bottom - view.bottom + margin;
  if (box.top - delta < view.top + margin) delta = box.top - view.top - margin;
  if (Math.abs(delta) < 1) return;
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  area.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' });
}
