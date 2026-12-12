import { Slot, router, useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TabBar } from '@/components/tab-bar';
import { getState, useStore } from '@/lib/store';

/**
 * The four main tabs share one bottom bar. Each tab page renders its own <Screen>.
 *
 * While another screen covers this one (lesson, exam, settings), the tabs render nothing, so the
 * hidden home never re-renders behind a lesson and its testIDs are never in the DOM twice. Flows
 * return with router.dismissTo('/home'), which pops back to this instance. Store-backed pages come back
 * instantly when focused again.
 */
export default function TabsLayout() {
  const focused = useIsFocused();
  const hydrated = useStore((s) => s.hydrated);
  // The tabs need an onboarding profile. A full page load without one never gets here (the pre-paint
  // script in +html.tsx sends it to /welcome); this covers client-side arrivals, e.g. a new visitor
  // who took the mock exam from the landing page and then pressed "กลับหน้าหลัก".
  useEffect(() => {
    if (hydrated && !getState().profile) router.replace('/welcome');
  }, [hydrated]);
  if (!focused) return <View className="flex-1 bg-cream" />;
  return (
    <View className="flex-1 bg-cream">
      <View className="flex-1">
        <Slot />
      </View>
      <SafeAreaView edges={['bottom']} className="bg-white">
        <TabBar />
      </SafeAreaView>
    </View>
  );
}
