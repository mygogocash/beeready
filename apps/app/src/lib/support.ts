import { funnel } from '@/lib/funnel';
import { SITE_CONFIG } from '@beeready/shared';
import { Linking, Platform } from 'react-native';

/** The LINE Official Account that answers support (one place for every "ติดต่อทีมงาน" link). */
export const LINE_OA_URL = SITE_CONFIG.lineOaUrl;
export const LINE_OA_HANDLE = SITE_CONFIG.lineOaHandle;
export const SUPPORT_EMAIL = SITE_CONFIG.supportEmail;

/** The OA chat with `text` already typed in (LINE's oaMessage link). Phones and iPads only. */
export function lineOaMessageUrl(text: string): string {
  return `https://line.me/R/oaMessage/${LINE_OA_HANDLE}/?${encodeURIComponent(text)}`;
}

/** LINE for computers ignores the oaMessage link: a computer gets the add-friend page (with its QR) instead. */
function hasLineApp(): boolean {
  if (Platform.OS !== 'web') return true;
  if (typeof navigator === 'undefined') return false;
  // iPadOS Safari says it is a Mac: the touch points tell them apart.
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Opens the LINE OA chat (a new tab on the web, the LINE app on a phone), with `text` typed in if given. Never throws. */
export function openLineOa(text?: string): void {
  funnel('line_click');
  Linking.openURL(text && hasLineApp() ? lineOaMessageUrl(text) : LINE_OA_URL).catch(() => undefined);
}

export function openSupportEmail(): void {
  Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => undefined);
}
