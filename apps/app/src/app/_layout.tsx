import '../../global.css';

import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppFonts } from '@/lib/fonts';
import { titleFor } from '@/lib/metadata';
import { isPublicPath } from '@/lib/site';
import { hydrate, startSync } from '@/lib/store';

// LINE: src/lib/liff*.ts and use-line-session.ts are kept but not imported, so LIFF stays inactive
// (and out of the bundle) until LINE sign-in is switched on.

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  const pathname = usePathname();
  const onApp = !isPublicPath(pathname);
  useEffect(() => {
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
    // Read localStorage (the public pages use it to tell a returning learner from a new visitor).
    hydrate();
  }, []);
  useEffect(() => {
    // Make sure there is a session (a guest if needed) and sync progress, once an app screen opens.
    // The public pages (landing, FAQ, contact) never start one, so crawlers, link previews and ad
    // clicks create no guest users.
    if (onApp) startSync();
  }, [onApp]);
  useEffect(() => {
    // The static HTML has each page's <title>; keep it right after client-side navigation too.
    if (Platform.OS === 'web') document.title = titleFor(pathname);
  }, [pathname]);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FBF7EF' } }} />
    </SafeAreaProvider>
  );
}
