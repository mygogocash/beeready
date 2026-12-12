import '../../global.css';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ErrorState, Loading, Screen } from '@/components/ui';
import { loadCatalog, useAsync } from '@/lib/content';
import { useAppFonts } from '@/lib/fonts';
import { startSync } from '@/lib/store';

// LINE: src/lib/liff*.ts and use-line-session.ts are kept but not imported, so LIFF stays inactive
// (and out of the bundle) until LINE sign-in is switched on. The page <title> is in +html.tsx.

export default function RootLayout() {
  const [fontsLoaded, fontError] = useAppFonts();
  const content = useAsync('catalog', loadCatalog);
  const ready = content.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    // First effect after hydration: React is attached and taps work. Used for TTI measurements.
    if (Platform.OS === 'web') performance.mark('bee:hydrated');
    // Read localStorage, then make sure there is a session (a guest if needed) and sync progress.
    startSync();
  }, [ready]);
  // Native: wait for fonts (splash screen stays up). Web: never block paint on fonts.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FBF7EF' } }} />
      {!ready && (
        <View style={{ position: 'absolute', inset: 0, backgroundColor: '#FBF7EF' }}>
          <Screen>
            {content.status === 'error'
              ? <ErrorState message={content.message} onRetry={content.retry} />
              : <Loading label="กำลังโหลดรายการข้อสอบ…" />}
          </Screen>
        </View>
      )}
    </SafeAreaProvider>
  );
}
