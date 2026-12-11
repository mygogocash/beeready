import { useWindowDimensions } from 'react-native';

/** Tablet breakpoint, the same as Tailwind's `md:` (768 px). */
export const TABLET_MIN_WIDTH = 768;

/**
 * Layout hints for JS-only decisions. Prefer Tailwind `md:` classes for anything visible on first
 * paint: on web they are CSS media queries, so the static HTML is already right on phone and tablet
 * and hydration never differs. This hook reports 0 width during static rendering.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  return { width, height, isTablet: width >= TABLET_MIN_WIDTH };
}
