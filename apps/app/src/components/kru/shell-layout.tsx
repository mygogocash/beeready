import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { useReducedMotion } from '@/components/bee';
import { useKruFonts } from '@/lib/fonts';
import { getKruMe, refreshKruMe } from '@/lib/kru-hooks';
import { useLiffAutoLogin } from '@/lib/liff-auto-login';
import { parseBeeReadyReturnUrl } from '@/lib/native-checkout';
import { isTabPage } from '@/lib/tab-layout';

/**
 * Shared layout shell for the ครูผู้ช่วย routes (`/kru/*`) and clean root auth/public routes
 * (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/phone-auth`, `/about`, `/faq`,
 * `/contact`). Loads Space Grotesk + Sarabun, wires LIFF auto-login, scopes `body.kru` on web, and
 * refreshes access when native returns from background or deep links.
 */
export function KruShellLayout() {
  useKruFonts();
  useLiffAutoLogin();
  const reduced = useReducedMotion();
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
  return (
    <Stack
      screenOptions={({ route }) => ({
        headerShown: false,
        contentStyle: { backgroundColor: '#FFFFFF' },
        // The four pages of the tab bar fade in under the bar (L, 2026-12-23); every other page slides in as usual.
        ...(isTabPage(route.name === 'index' ? '/kru' : `/kru/${route.name}`) ? { animation: reduced ? ('none' as const) : ('fade' as const), animationDuration: 225 } : null),
      })}
    />
  );
}
