import { Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { Text, webTransition } from '@/components/bee';
import { spaceActivates } from '@/components/bee/keys';

/** Sticks the chips to the top of the scrolling page (web); plain on native. */
const STICKY: ViewStyle = Platform.OS === 'web' ? ({ position: 'sticky', top: 0, zIndex: 5 } as unknown as ViewStyle) : {};

/**
 * The one filter row of the lessons, flashcards and vocabulary pages: chips with counts that stay on
 * screen while scrolling. `multi`: several can be on at once (word groups).
 */
export function StudyFilter({ items, picked, onPick, multi, label, testID }: { items: { id: string; label: string; count?: number }[]; picked: string[]; onPick: (id: string) => void; multi?: boolean; label: string; testID?: string }) {
  const narrow = useWindowDimensions().width < 768;
  const chips = items.map((it) => {
    const on = picked.includes(it.id);
    return (
      <Pressable
        key={it.id}
        accessibilityRole={multi ? 'checkbox' : 'radio'}
        accessibilityState={{ checked: on }}
        aria-checked={on}
        onPress={() => onPick(it.id)}
        {...spaceActivates(() => onPick(it.id))}
        testID={testID ? `${testID}-${it.id}` : undefined}
        style={webTransition('transform, background-color', 160)}
        className={`min-h-[44px] flex-row items-center gap-1.5 rounded-full border-[1.5px] border-cocoa-900 px-4 active:scale-95 ${on ? 'bg-cocoa-900 md:bg-sky-100' : 'bg-white active:bg-hive-200'}`}
      >
        <Text variant="small" weight="bold" tone={on && narrow ? 'white' : 'ink'} className="whitespace-nowrap">{it.label}</Text>
        {it.count === undefined ? null : <Text variant="caption" tone={on && narrow ? 'white70' : 'muted'}>{it.count.toLocaleString('en-US')}</Text>}
      </Pressable>
    );
  });
  const role = multi ? undefined : ('radiogroup' as const);
  return narrow ? (
    <View style={STICKY} className="-mx-4 bg-white py-2">
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole={role} accessibilityLabel={label} testID={testID} contentContainerClassName="gap-2 px-4">
        {chips}
      </ScrollView>
    </View>
  ) : (
    <View style={STICKY} accessibilityRole={role} accessibilityLabel={label} testID={testID} className="-mx-1 flex-row flex-wrap gap-2 bg-white px-1 py-2">
      {chips}
    </View>
  );
}
