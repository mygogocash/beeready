import { Slot, useIsFocused } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TabBar } from '@/components/tab-bar';

/**
 * The four main tabs share one bottom bar. Each tab page renders its own <Screen>.
 *
 * While another screen covers this one (lesson, exam, settings), the tabs render nothing, so the
 * hidden home never re-renders behind a lesson and its testIDs are never in the DOM twice. Flows
 * return with router.dismissTo('/'), which pops back to this instance. Store-backed pages come back
 * instantly when focused again.
 */
export default function TabsLayout() {
  const focused = useIsFocused();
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
