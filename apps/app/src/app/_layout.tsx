import '../../global.css';

import { Stack } from 'expo-router';
import type { Metadata } from 'expo-router/server';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppFonts } from '@/lib/fonts';
import { startLiff } from '@/lib/liff';

// Start liff.init() during module evaluation of the root layout: before React renders and before
// Expo Router writes its first history entry, so LIFF sees the untouched endpoint URL
// (?liff.state=..., #access_token=... inside LINE, ?code=... after an external-browser login).
// No-op on native and during static rendering.
startLiff();

export function generateMetadata(): Metadata {
  return {
    title: 'BeeReady · เตรียมสอบ ก.พ.',
    description: 'ฝึกทำข้อสอบ ก.พ. ภาค ก แบบจับเวลา',
  };
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  useEffect(() => {
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
  }, []);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#FFF9E8' },
        }}
      />
    </SafeAreaProvider>
  );
}
