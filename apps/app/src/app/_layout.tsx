import '../../global.css';

import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CookieConsent } from '@/components/cookie-consent';
import { PageHead } from '@/components/page-head';
import { useAppFonts } from '@/lib/fonts';
import { isLikelyLiffClient } from '@/lib/liff-client-detect';
import { captureRef } from '@/lib/ref';
import { useAnalytics } from '@/lib/use-analytics';
import { installNativeStorage } from '@/lib/native-storage';

// Start LIFF before React mounts or Expo Router mutates history (never loads @line/liff on normal browsers).
if (Platform.OS === 'web' && isLikelyLiffClient()) {
  void import('@/lib/liff').then((m) => m.startLiff());
}

// Native: load what the phone saved before the first screen reads it (a no-op on web).
const storageReady = Platform.OS === 'web' ? Promise.resolve() : installNativeStorage();

function hasPendingDeletionReceipt(): boolean {
  if (Platform.OS !== 'web') return false;
  try {
    if (window.localStorage.getItem('bee.delete.pending')) return true;
    for (let i = 0; i < window.localStorage.length; i++) {
      if (window.localStorage.key(i)?.startsWith('bee.delete.pending.')) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  const [storageLoaded, setStorageLoaded] = useState(Platform.OS === 'web');
  useEffect(() => {
    if (!storageLoaded) void storageReady.then(() => setStorageLoaded(true));
  }, [storageLoaded]);
  // PostHog follows the learner's PDPA choice (nothing loads without "ยอมรับทั้งหมด").
  useAnalytics();
  useEffect(() => {
    if (!storageLoaded) return; // native: what the phone saved is read first
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
    // Read localStorage, then make sure there is a session (a guest if needed) and sync progress.
    captureRef(); // ?ref= from a QR / link, kept for the promo claim
    // Not on the ครูผู้ช่วย pages (/kru), public auth/info routes, landing page, or native: they never start as a guest.
    const pathname = Platform.OS === 'web' ? window.location.pathname : '';
    const isLanding =
      Platform.OS === 'web' &&
      ((pathname === '/' && !/[?&]app=gp(?:&|$)/.test(window.location.search)) || /^\/landing(\/|$)/.test(pathname));
    const isKruOrPublic = /^\/(kru|login|register|forgot-password|reset-password|phone-auth|about|faq|contact|free|free-rank)(\/|$)/.test(pathname);
    if (Platform.OS === 'web' && !isKruOrPublic && !isLanding) {
      void import('@/lib/store').then((m) => m.startSync());
    } else if (Platform.OS !== 'web') {
      void import('@/lib/store').then((m) => {
        m.hydrate();
        m.settleKruDeletions();
      });
    } else if (!isLanding && hasPendingDeletionReceipt()) {
      void import('@/lib/store').then((m) => m.settleKruDeletions());
    }
  }, [storageLoaded]);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && ((!fontsLoaded && !fontError) || !storageLoaded)) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <PageHead />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FBF7EF' } }} />
      {/* Every web page, the free daily exam included: shown once until the learner chooses. */}
      <CookieConsent />
    </SafeAreaProvider>
  );
}

/**
 * Root Expo Router ErrorBoundary so an unexpected render error shows a friendly BeeReady recovery
 * screen instead of a blank page on Web, LINE MINI App, iOS, or Android.
 */
export function ErrorBoundary({ retry }: { error: Error; retry: () => Promise<void> }) {
  const goHome = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.location.assign('/');
      return;
    }
    try {
      router.replace('/kru');
    } catch {
      // ignore navigation error during recovery
    }
    void retry();
  };
  return (
    <SafeAreaProvider>
      <View
        testID="root-error-boundary"
        style={{ flex: 1, backgroundColor: '#FFF7E0', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}
      >
        <Text style={{ fontSize: 24, fontWeight: '700', color: '#2B1A10', textAlign: 'center' }}>
          เกิดข้อผิดพลาดชั่วคราว
        </Text>
        <Text style={{ fontSize: 16, color: '#6A5646', textAlign: 'center', maxWidth: 360, lineHeight: 24 }}>
          ระบบขัดข้องเล็กน้อย กรุณาลองโหลดหน้านี้อีกครั้ง หากยังไม่หายสามารถกลับไปหน้าแรกได้
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 8 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void retry()}
            style={{ backgroundColor: '#FFC93C', borderColor: '#2B1A10', borderWidth: 1.5, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#2B1A10' }}>ลองใหม่อีกครั้ง</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={goHome}
            style={{ backgroundColor: '#FFFFFF', borderColor: '#2B1A10', borderWidth: 1.5, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 }}
          >
            <Text style={{ fontSize: 16, fontWeight: '700', color: '#2B1A10' }}>กลับหน้าแรก</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaProvider>
  );
}
