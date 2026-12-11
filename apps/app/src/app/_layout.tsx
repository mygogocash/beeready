import '../../global.css';

import { Stack } from 'expo-router';
import type { Metadata } from 'expo-router/server';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppFonts } from '@/lib/fonts';
import { startSync } from '@/lib/store';

// LINE: src/lib/liff*.ts and use-line-session.ts are kept but not imported, so LIFF stays inactive
// (and out of the bundle) until LINE sign-in is switched on.

export function generateMetadata(): Metadata {
  return {
    title: 'BeeReady · เตรียมสอบ ก.พ. ภาค ก',
    description: 'ฝึกข้อสอบ ก.พ. ภาค ก วันละนิด พร้อมข้อสอบเสมือนจริงแบบจับเวลา',
  };
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  useEffect(() => {
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
    // Read localStorage, then make sure there is a session (a guest if needed) and sync progress.
    startSync();
  }, []);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FBF7EF' } }} />
    </SafeAreaProvider>
  );
}
