/**
 * Whether this device has seen the app intro (/kru/welcome). Kept in localStorage where there is one
 * (web, LINE MINI App); native apps have no storage here, so a signed-out learner sees the intro once
 * per app launch until they sign in.
 */
const KEY = 'bee.kru.welcomed.v1';
let seenThisLaunch = false;

function ls(): Storage | null {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function hasSeenWelcome(): boolean {
  if (seenThisLaunch) return true;
  try {
    return ls()?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomeSeen(): void {
  seenThisLaunch = true;
  try {
    ls()?.setItem(KEY, '1');
  } catch {
    // Private mode or full storage: the in-memory flag still covers this launch.
  }
}

/**
 * Guest mode: the locked item a guest tapped before signing up or logging in (one /kru/ path), so
 * the home page can open it again right after (the lock sheet promises "กลับมาที่บทนี้ทันที").
 */
const RETURN_KEY = 'bee.kru.return.v1';
let returnTo: string | null = null;

export function setReturnTo(path: string): void {
  if (!/^\/kru\/[a-z-]+(\?[\w=&%-]*)?$/.test(path)) return;
  returnTo = path;
  try {
    ls()?.setItem(RETURN_KEY, path);
  } catch {
    // The in-memory copy still covers this launch.
  }
}

export function takeReturnTo(): string | null {
  let path = returnTo;
  try {
    path ??= ls()?.getItem(RETURN_KEY) ?? null;
    ls()?.removeItem(RETURN_KEY);
  } catch {
    // ignore
  }
  returnTo = null;
  return path && /^\/kru\/[a-z-]+(\?[\w=&%-]*)?$/.test(path) ? path : null;
}
