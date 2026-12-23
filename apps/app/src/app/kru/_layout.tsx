import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { KruShellLayout } from '@/components/kru/shell-layout';
import { TabBarWithCount, showTabBar } from '@/components/kru/tab-bar';
import { pathHasTabs } from '@/lib/tab-layout';

/** The phone app's tab bar sits above the page stack, so it stays still while pages change. */
export default function KruLayout() {
  // After mount only: the static HTML cannot know whether this is the LINE mini app.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const path = usePathname();
  return (
    <View className="flex-1 bg-white">
      <KruShellLayout />
      {mounted && pathHasTabs(path) && showTabBar() ? <TabBarWithCount /> : null}
    </View>
  );
}
