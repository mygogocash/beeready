/**
 * In-app browsers (the browser inside LINE, Facebook, Messenger, Instagram, TikTok, ...).
 *
 * Google refuses sign-in inside embedded browsers ("Error 403: disallowed_useragent"), so BeeReady
 * asks those learners to open the page in Safari or Chrome before they sign in with Google. Guest
 * practice works in-app as it is, so nothing else is blocked.
 *
 * Detection is by user agent only. Each app adds its own token:
 * - LINE: `Line/<version>` (Android adds `/IAB`);
 * - Facebook: `[FBAN/FBIOS;FBAV/...]` on iOS, `[FB_IAB/FB4A;FBAV/...]` on Android;
 * - Messenger: `FBAN/Messenger...` on iOS, `FB_IAB/Orca-Android` (Orca is Messenger) on Android;
 * - Instagram: `Instagram <version>`;
 * - TikTok: `musical_ly_<version>` (iOS), `trill_<version>` (TikTok's Asian app ID, Android),
 *   `BytedanceWebview`, `ByteLocale`.
 * Any other Android WebView (`; wv)` in the UA) is reported as `webview`: Google blocks those too.
 * Chrome Custom Tabs, installed web apps and the real browsers carry no such token.
 */

export type InAppApp = 'line' | 'facebook' | 'messenger' | 'instagram' | 'tiktok' | 'webview';
export type DeviceOs = 'ios' | 'android' | 'other';

export interface InAppBrowser {
  app: InAppApp;
  os: DeviceOs;
}

/** Display names, in Thai text. */
export const IN_APP_NAMES: Record<InAppApp, string> = {
  line: 'LINE',
  facebook: 'Facebook',
  messenger: 'Messenger',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  webview: 'แอปนี้',
};

export function deviceOs(ua: string): DeviceOs {
  if (/Android/i.test(ua)) return 'android';
  // iPadOS 13+ Safari says "Macintosh"; in-app browsers on iPad keep "iPad" in their UA.
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'other';
}

/** The in-app browser this user agent belongs to, or null for a real browser. */
export function detectInAppBrowser(ua: string | null | undefined): InAppBrowser | null {
  if (!ua) return null;
  const os = deviceOs(ua);
  // Order matters: Messenger also carries Facebook's FBAN/FB_IAB tokens.
  if (/FBAN\/Messenger|FB_IAB\/(Orca-Android|MESSENGER)|\bMessengerForiOS|\bMessengerLiteForiOS/i.test(ua)) {
    return { app: 'messenger', os };
  }
  if (/\bInstagram\s\d/.test(ua)) return { app: 'instagram', os };
  if (/FBAN\/|FBAV\/|FB_IAB\/|\bFBIOS\b|\bFB4A\b/.test(ua)) return { app: 'facebook', os };
  if (/\bLine\/\d/i.test(ua)) return { app: 'line', os };
  if (/musical_ly|\btrill_\d|BytedanceWebview|\bByteLocale\/|\bTikTok\b/i.test(ua)) return { app: 'tiktok', os };
  if (os === 'android' && /;\s*wv\)/.test(ua)) return { app: 'webview', os };
  return null;
}

/**
 * How to leave the in-app browser for the same URL:
 * - LINE (iOS and Android): add `openExternalBrowser=1`; LINE then opens the URL in the default browser;
 * - other apps on Android: an `intent:` URL that opens Chrome (or, without Chrome, the URL itself);
 * - other apps on iOS: no reliable way, so null (the app shows copy-link instructions instead).
 */
export function externalBrowserUrl(browser: InAppBrowser, pageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (browser.app === 'line') {
    url.searchParams.set('openExternalBrowser', '1');
    return url.toString();
  }
  if (browser.os === 'android') {
    const scheme = url.protocol.slice(0, -1);
    // `#Intent;...;end` is the intent's own fragment, so the page's fragment (never used here) is dropped.
    const target = `${url.host}${url.pathname}${url.search}`;
    return `intent://${target}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.toString())};end`;
  }
  return null;
}

/** The page URL to share or copy, without the parameter that asked LINE to open it outside. */
export function shareablePageUrl(pageUrl: string): string {
  try {
    const url = new URL(pageUrl);
    url.searchParams.delete('openExternalBrowser');
    return url.toString();
  } catch {
    return pageUrl;
  }
}
