import { SITE_CONFIG } from '@beeready/shared';
import { Linking } from 'react-native';

/** The LINE Official Account that answers support (one place for every "ติดต่อทีมงาน" link). */
export const LINE_OA_URL = SITE_CONFIG.lineOaUrl;
export const LINE_OA_HANDLE = SITE_CONFIG.lineOaHandle;
export const SUPPORT_EMAIL = SITE_CONFIG.supportEmail;

/** Opens the LINE OA chat (a new tab on the web, the LINE app on a phone). Never throws. */
export function openLineOa(): void {
  Linking.openURL(LINE_OA_URL).catch(() => undefined);
}

export function openSupportEmail(): void {
  Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => undefined);
}
