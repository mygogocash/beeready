import type { Href } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { CircleButton, LinkCard, Pill, Sticker, type StickerName, Text } from '@/components/bee';
import { EdgeRow } from '@/components/bee/edge-row';

export interface StudyDoor {
  id: string;
  art: StickerName;
  title: string;
  line: string;
  /** Left out while it is still loading. */
  count?: string;
  href: Href;
}

/** The ways to study a ภาค: lessons, flashcards, vocabulary. Side by side on iPad and desktop, a row that slides sideways on phones. */
export function StudyDoors({ doors }: { doors: StudyDoor[] }) {
  const narrow = useWindowDimensions().width < 768;
  const cards = doors.map((d) => (
    <LinkCard key={d.id} href={d.href} size="box" padded={false} className={narrow ? 'h-[248px] w-[240px]' : 'flex-1'} testID={`door-${d.id}`} accessibilityLabel={d.count ? `${d.title} ${d.count}` : d.title}>
      <View className="flex-1 gap-3 p-4 md:gap-4 md:p-5 lg:p-7">
        <View className="flex-row items-start justify-between">
          <DoorArt name={d.art} size={narrow ? 72 : 88} />
          <CircleButton icon="right" size={narrow ? 32 : 40} accessibilityLabel={d.title} />
        </View>
        <View className="flex-1 gap-0.5 md:gap-1">
          <Text variant="h2">{d.title}</Text>
          <Text variant={narrow ? 'small' : 'body'} className="flex-1">{d.line}</Text>
        </View>
        <View className={d.count ? undefined : 'opacity-0'}><Pill><Text variant="small" weight="medium">{d.count ?? ' '}</Text></Pill></View>
      </View>
    </LinkCard>
  ));
  if (narrow) return <EdgeRow testID="study-doors" gap="gap-3">{cards}</EdgeRow>;
  return <View className="flex-row gap-6" testID="study-doors">{cards}</View>;
}

/** Flashcards show as two cards, one behind the other; the rest are plain stickers. */
function DoorArt({ name, size }: { name: StickerName; size: number }) {
  if (name !== 'prop-sticky-note-yellow') return <Sticker name={name} size={size} />;
  return (
    <View style={{ width: size, height: size }}>
      <View className="absolute left-0 top-0" style={{ transform: [{ rotate: '-14deg' }] }}>
        <Sticker name="prop-sticky-note-pink" size={size * 0.78} />
      </View>
      <View className="absolute bottom-0 right-0">
        <Sticker name={name} size={size * 0.78} />
      </View>
    </View>
  );
}
