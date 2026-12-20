import '../../global.css';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CookieConsent } from '@/components/cookie-consent';
import { useAppFonts } from '@/lib/fonts';
import { captureRef } from '@/lib/ref';
import { hydrate, settleKruDeletions, startSync } from '@/lib/store';
import { useAnalytics } from '@/lib/use-analytics';

// LINE: src/lib/liff*.ts and use-line-session.ts are kept but not imported, so LIFF stays inactive
// (and out of the bundle) until LINE sign-in is switched on. The page <title> is in +html.tsx.

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  // PostHog follows the learner's PDPA choice (nothing loads without "ยอมรับทั้งหมด").
  useAnalytics();
  useEffect(() => {
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
    // Read localStorage, then make sure there is a session (a guest if needed) and sync progress.
    captureRef(); // ?ref= from a QR / link, kept for the promo claim
    // Not on the ครูผู้ช่วย pages (/kru) or native (which redirects straight to /kru): they start at log-in or register, never as a guest.
    if (Platform.OS === 'web' && !/^\/kru(\/|$)/.test(window.location.pathname)) startSync();
    else {
      if (Platform.OS !== 'web') hydrate();
      settleKruDeletions();
    }
  }, []);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FBF7EF' } }} />
      {/* Every web page, the free daily exam included: shown once until the learner chooses. */}
      <CookieConsent />
    </SafeAreaProvider>
  );
}
