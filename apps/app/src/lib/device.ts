import { type InAppBrowser, detectInAppBrowser, deviceOs } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Facts about the browser the app runs in, read on the client only: during static rendering there
 * is no user agent, so every value starts as "unknown" (null) and is filled in after hydration,
 * which keeps the server HTML and the first client render identical.
 */
export interface DeviceInfo {
  /** The in-app browser (LINE, Facebook, ...) or null for a real browser. */
  inApp: InAppBrowser | null;
  os: 'ios' | 'android' | 'other';
  /** Opened from the home screen (an installed web app). */
  standalone: boolean;
}

export function readDevice(): DeviceInfo | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined' || typeof window === 'undefined') return null;
  const ua = navigator.userAgent;
  // iPadOS Safari reports itself as a Mac; a touch screen gives it away.
  const ipad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const standalone =
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { inApp: detectInAppBrowser(ua), os: ipad ? 'ios' : deviceOs(ua), standalone };
}

/** DeviceInfo after hydration; null before (and on native). */
export function useDevice(): DeviceInfo | null {
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  useEffect(() => setDevice(readDevice()), []);
  return device;
}
