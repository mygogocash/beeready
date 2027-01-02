import { SITE_CONFIG } from '@beeready/shared';
import { Slot, useIsFocused, useLocalSearchParams, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConsentBanner } from '@/components/consent-banner';
import { TabBar } from '@/components/tab-bar';
import { useAppFonts } from '@/lib/fonts';

function LegacyTabsShell({ focused }: { focused: boolean }) {
  const [fontsLoaded, fontError] = useAppFonts();
  // Native: wait for legacy NotoSansThai before painting tab screens. Web: never block paint.
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;
  if (!focused) return <View className="flex-1 bg-cream" />;
  return (
    <View className="flex-1 bg-cream">
      <View className="flex-1">
        <Slot />
      </View>
      <ConsentBanner />
      <SafeAreaView edges={['bottom']} className="bg-white">
        <TabBar />
      </SafeAreaView>
    </View>
  );
}

/**
 * The four main tabs share one bottom bar. When `/` renders the public BeeReady landing page
 * (not `/?app=gp` and not an onboarded legacy ก.พ. session), the tab bar, legacy banner, and
 * NotoSansThai font stay off.
 */
export default function TabsLayout() {
  const focused = useIsFocused();
  const pathname = usePathname();
  const { app } = useLocalSearchParams<{ app?: string }>();
  const [showLegacyGp, setShowLegacyGp] = useState(app === 'gp');

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const isGpParam = app === 'gp' || new URLSearchParams(window.location.search).get('app') === 'gp';
    if (isGpParam) {
      setShowLegacyGp(true);
      return;
    }
    if (window.location.hostname === SITE_CONFIG.prodHost) {
      setShowLegacyGp(false);
      return;
    }
    try {
      setShowLegacyGp(Boolean(window.localStorage.getItem('bee.profile.v1')));
    } catch {
      setShowLegacyGp(false);
    }
  }, [app, pathname]);

  const isLandingRoot = Platform.OS === 'web' && pathname === '/' && app !== 'gp' && !showLegacyGp;
  if (isLandingRoot) return <Slot />;

  return <LegacyTabsShell focused={focused} />;
}
