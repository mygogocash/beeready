import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { useKruFonts } from '@/lib/fonts';
import { getKruMe, refreshKruMe } from '@/lib/kru-hooks';
import { useLiffAutoLogin } from '@/lib/liff-auto-login';
import { parseBeeReadyReturnUrl } from '@/lib/native-checkout';

/**
 * The ครูผู้ช่วย app (the approved designs, final style). Each page draws its own header and footer
 * (KruPage). Loads Space Grotesk + Sarabun; on web text paints with the fallback, then swaps.
 */
export default function KruLayout() {
  useKruFonts();
  useLiffAutoLogin();
  // global.css scopes the kit's focus ring, hover and press styles to body.kru (web only).
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.add('kru');
    return () => document.body.classList.remove('kru');
  }, []);
  // Native companion: passes are activated on the website, so re-sync access when the app returns to the
  // foreground or is opened from a beeready:// return link.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && getKruMe()) refreshKruMe().catch(() => undefined);
    });
    const linking = Linking.addEventListener('url', ({ url }) => {
      if (getKruMe()) refreshKruMe().catch(() => undefined);
      const path = parseBeeReadyReturnUrl(url);
      if (path) router.push(path as never);
    });
    return () => {
      appState.remove();
      linking.remove();
    };
  }, []);
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }} />;
}
