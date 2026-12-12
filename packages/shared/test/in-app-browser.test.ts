import { describe, expect, it } from 'vitest';

import { type InAppBrowser, detectInAppBrowser, deviceOs, externalBrowserUrl, shareablePageUrl } from '../src/in-app-browser';

/**
 * User agents as the apps send them (copied from real devices and published UA logs; versions
 * vary, the app tokens do not).
 */
const IN_APP: Record<string, { ua: string; expected: InAppBrowser }> = {
  'LINE on iPhone': {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0',
    expected: { app: 'line', os: 'ios' },
  },
  'LINE on iPad': {
    ua: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.14.0',
    expected: { app: 'line', os: 'ios' },
  },
  'LINE on Android': {
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-A536E Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.165 Mobile Safari/537.36 Line/14.9.1/IAB',
    expected: { app: 'line', os: 'android' },
  },
  'Facebook on iPhone': {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/468.0.0.39.106;FBBV/608398485;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBID/phone;FBLC/th_TH;FBOP/5;FBRV/610264012]',
    expected: { app: 'facebook', os: 'ios' },
  },
  'Facebook on Android': {
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.147 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/468.1.0.56.78;]',
    expected: { app: 'facebook', os: 'android' },
  },
  'Messenger on iPhone': {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerLiteForiOS;FBAV/458.0.0.38.108;FBBV/595810405;FBDV/iPhone13,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4.1;FBSS/3;FBCR/;FBID/phone;FBLC/th_TH;FBOP/0]',
    expected: { app: 'messenger', os: 'ios' },
  },
  'Messenger on Android': {
    ua: 'Mozilla/5.0 (Linux; Android 12; SM-A125F Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.179 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/455.0.0.44.88;]',
    expected: { app: 'messenger', os: 'android' },
  },
  'Instagram on iPhone': {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 335.0.3.21.86 (iPhone14,7; iOS 17_5_1; th_TH; th; scale=3.00; 1170x2532; 609751880; IABMV/1)',
    expected: { app: 'instagram', os: 'ios' },
  },
  'Instagram on Android': {
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/AP2A.240605.024; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.71 Mobile Safari/537.36 Instagram 337.0.0.35.102 Android (34/14; 420dpi; 1080x2205; Google/google; Pixel 7; panther; panther; th_TH; 614004410)',
    expected: { app: 'instagram', os: 'android' },
  },
  'TikTok on iPhone': {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_35.1.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/th Region/TH ByteFullLocale/th-TH isDarkMode/0 WKWebView/1 RevealType/Dialog BytedanceWebview/d8a21c6',
    expected: { app: 'tiktok', os: 'ios' },
  },
  'TikTok on Android': {
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-A715F Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.165 Mobile Safari/537.36 trill_350102 JsSdk/1.0 NetType/WIFI Channel/googleplay AppName/trill app_version/35.1.2 ByteLocale/th ByteFullLocale/th Region/TH Spark/1.5.8.3-bugfix AppVersion/35.1.2 BytedanceWebview/d8a21c6',
    expected: { app: 'tiktok', os: 'android' },
  },
  'another app on Android (plain WebView)': {
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-A536E Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.6422.165 Mobile Safari/537.36',
    expected: { app: 'webview', os: 'android' },
  },
};

/** Real browsers (and an installed web app): no warning. */
const BROWSERS: Record<string, string> = {
  'Safari on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Safari on iPad (desktop mode)': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  'home-screen web app on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  'Chrome on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  'Chrome on Android': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Samsung Internet': 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  'Firefox on Android': 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
  'Chrome on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Edge on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.2592.68',
  'Chrome on Linux desktop': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Chrome on macOS': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

describe('in-app browser detection', () => {
  for (const [name, { ua, expected }] of Object.entries(IN_APP)) {
    it(`detects ${name}`, () => {
      expect(detectInAppBrowser(ua)).toEqual(expected);
    });
  }

  for (const [name, ua] of Object.entries(BROWSERS)) {
    it(`does not flag ${name}`, () => {
      expect(detectInAppBrowser(ua)).toBeNull();
    });
  }

  it('handles a missing user agent', () => {
    expect(detectInAppBrowser('')).toBeNull();
    expect(detectInAppBrowser(undefined)).toBeNull();
    expect(detectInAppBrowser(null)).toBeNull();
  });

  it('tells iOS and Android apart', () => {
    expect(deviceOs(IN_APP['LINE on iPhone']!.ua)).toBe('ios');
    expect(deviceOs(IN_APP['LINE on Android']!.ua)).toBe('android');
    expect(deviceOs(BROWSERS['Chrome on Windows']!)).toBe('other');
  });
});

describe('leaving the in-app browser', () => {
  const page = 'https://beeready-dev.myinternal.workers.dev/me?x=1';

  it('LINE: adds openExternalBrowser=1, on iOS and Android', () => {
    for (const os of ['ios', 'android'] as const) {
      const url = new URL(externalBrowserUrl({ app: 'line', os }, page)!);
      expect(url.origin + url.pathname).toBe('https://beeready-dev.myinternal.workers.dev/me');
      expect(url.searchParams.get('openExternalBrowser')).toBe('1');
      expect(url.searchParams.get('x')).toBe('1');
    }
  });

  it('other apps on Android: an intent: URL for Chrome with the page as the fallback', () => {
    const href = externalBrowserUrl({ app: 'facebook', os: 'android' }, page)!;
    expect(href).toBe(
      `intent://beeready-dev.myinternal.workers.dev/me?x=1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(page)};end`,
    );
  });

  it('other apps on iOS: no automatic way (the app shows copy-link instructions)', () => {
    for (const app of ['facebook', 'messenger', 'instagram', 'tiktok'] as const) {
      expect(externalBrowserUrl({ app, os: 'ios' }, page)).toBeNull();
    }
  });

  it('rejects URLs that are not http(s)', () => {
    expect(externalBrowserUrl({ app: 'line', os: 'ios' }, 'javascript:alert(1)')).toBeNull();
    expect(externalBrowserUrl({ app: 'facebook', os: 'android' }, 'not a url')).toBeNull();
  });

  it('the copied link drops openExternalBrowser', () => {
    expect(shareablePageUrl('https://example.com/me?openExternalBrowser=1&a=b')).toBe('https://example.com/me?a=b');
    expect(shareablePageUrl('https://example.com/me')).toBe('https://example.com/me');
  });
});
