/** Where the pill and the icons of the bottom tab bar sit (components/kru/tab-bar.tsx). Pure, so it can be tested. */

export const TAB_ICON = 22;
export const LABEL_GAP = 6;
/** Pill to capsule: the same above, below and at the side. */
export const PILL_INSET = 8;
/** Same pill on every tab, whatever the length of its name. */
export const PILL_WIDTH = 114;
/** Capsule edge to a plain icon at either end. */
const END = 34;

const TAB_PATHS = [['/kru'], ['/kru/saved'], ['/kru/notifications', '/kru/notification-settings'], ['/kru/profile']];
/** Study pages opened from home keep หน้าแรก blue (L, 2026-12-23). */
const HOME_CHILDREN = ['part', 'lessons', 'lesson', 'flashcards', 'round', 'vocab', 'set', 'attempt', 'mistakes', 'history', 'portfolio', 'portfolio-section'].map((p) => `/kru/${p}`);
/** /kru pages that never had the tab bar: sign-in, public pages, the printable receipt. */
const NO_TABS = ['login', 'register', 'forgot-password', 'reset-password', 'phone-auth', 'about', 'faq', 'contact', 'privacy', 'terms', 'receipt', 'ui-kit'].map((p) => `/kru/${p}`);

/** The blue tab for a page, or -1 (account pages such as the plans). */
export function tabIndexFor(path: string): number {
  if (HOME_CHILDREN.includes(path)) return 0;
  return TAB_PATHS.findIndex((paths) => paths.includes(path));
}

export function pathHasTabs(path: string): boolean {
  return (path === '/kru' || path.startsWith('/kru/')) && !NO_TABS.includes(path);
}

/** Is this page itself one of the four tabs (it changes with a fade, not a slide)? */
export function isTabPage(path: string): boolean {
  return TAB_PATHS.some(([main]) => main === path);
}

/**
 * Left edge of the pill and of each icon in a bar `width` wide. The empty gaps between neighbours are
 * all equal, whichever tab is picked.
 */
export function tabPositions(width: number, picked: number, labels: number[], pill = PILL_WIDTH): { pillX: number; iconX: number[] } {
  const last = labels.length - 1;
  const sizes = labels.map((_, i) => (i === picked ? pill : TAB_ICON));
  const start = picked === 0 ? PILL_INSET : END;
  const end = picked === last ? PILL_INSET : END;
  const gap = (width - start - end - sizes.reduce((a, b) => a + b, 0)) / last;
  let x = start;
  const left = sizes.map((s) => {
    const at = x;
    x += s + gap;
    return at;
  });
  return {
    pillX: picked < 0 ? 0 : left[picked],
    iconX: left.map((at, i) => (i === picked ? at + (pill - TAB_ICON - LABEL_GAP - labels[i]) / 2 : at)),
  };
}
