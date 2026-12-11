import { View } from 'react-native';

/** Neutral placeholder block, shown before the store has read localStorage. */
export function Block({ className = '' }: { className?: string }) {
  return <View className={`rounded-2xl bg-ink-100/70 ${className}`} />;
}

/** Home before hydration: stat tiles, goal card, subject tabs and a few path nodes. */
export function HomeSkeleton() {
  return (
    <View className="gap-4 pt-4" accessibilityLabel="กำลังโหลด" testID="home-skeleton">
      <View className="gap-4 md:flex-row">
        <View className="flex-row gap-2 md:flex-1">
          <Block className="h-16 flex-1" />
          <Block className="h-16 flex-1" />
          <Block className="h-16 flex-1" />
        </View>
        <Block className="h-24 md:h-16 md:w-[340px] lg:w-[400px]" />
      </View>
      <Block className="h-12" />
      <View className="items-center gap-10 py-6">
        <Block className="h-20 w-20 rounded-full" />
        <Block className="ml-28 h-16 w-16 rounded-full" />
        <Block className="h-16 w-16 rounded-full" />
        <Block className="mr-28 h-16 w-16 rounded-full" />
      </View>
    </View>
  );
}

/** Generic list page before hydration (practice, me). */
export function CardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <View className="gap-4 pt-4" accessibilityLabel="กำลังโหลด">
      <Block className="h-10 w-40" />
      {Array.from({ length: count }, (_, i) => (
        <Block key={i} className="h-36" />
      ))}
    </View>
  );
}
