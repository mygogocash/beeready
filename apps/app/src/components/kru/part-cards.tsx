import type { KruPartId } from '@beeready/shared';
import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { ArrowUpRight, Art, type ArtName, Card, type CardTone, color, EdgeRow, hardShadow, Highlight, Text } from '@/components/bee';
import { useKruCatalog } from '@/lib/kru-hooks';

/** Parts cards: one tone per ภาค (cream, honey, cocoa) with its art and Thai subtitle. */
const PART_LOOK: Record<KruPartId, { tone: CardTone; art: ArtName; tag: string }> = {
  a: { tone: 'cream', art: 'part-a', tag: 'ความรู้ทั่วไป' },
  b: { tone: 'honey', art: 'part-b', tag: 'วิชาชีพครู' },
  c: { tone: 'cocoa', art: 'part-c', tag: 'สัมภาษณ์และแฟ้ม' },
};

/** "เร็ว ๆ นี้" sticker in the top-right corner of a part card whose content is not ready (L picked 5B). */
function SoonBadge({ dark, testID }: { dark: boolean; testID?: string }) {
  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[{ transform: [{ rotate: '8deg' }] }, hardShadow(4, color.ink)]}
      className={`absolute right-6 top-6 rounded-[14px] border-[1.5px] border-cocoa-900 px-4 py-2 md:right-8 md:top-8 ${dark ? 'bg-hive-500' : 'bg-white'}`}
    >
      <Text variant="h4" weight="bold">
        เร็ว ๆ นี้
      </Text>
    </View>
  );
}

/**
 * The 3 ภาค cards of the home page (members and guests see the same cards). `onOpen` replaces the
 * link to the ภาค page (guest mode opens the lesson list or the sign-up sheet instead).
 */
export function PartCards({ onOpen }: { onOpen?: (id: KruPartId) => void }) {
  const narrow = useWindowDimensions().width < 700;
  const { catalog, source: catalogSource } = useKruCatalog();
  return (
    <>
      {/* Phones: the 3 ภาค cards slide sideways (L, 2026-12-20); tablets stack, desktop sits in one row. */}
      <PartRow narrow={narrow}>
        {catalog.parts.map((p) => {
          const look = PART_LOOK[p.id];
          const dark = look.tone === 'cocoa';
          const partSetCount = catalog.sets.filter((s) => s.partId === p.id).length;
          const isReady = p.contentReady || partSetCount > 0 || p.format === 'portfolio';
          const card = (
            <Card
              tone={look.tone}
              size="panel"
              shadow
              className={`relative justify-between gap-4 ${narrow ? 'min-h-[360px] w-[272px]' : 'min-h-[440px] lg:min-h-[515px]'}`}
              outline
            >
              <View className="gap-1">
                <Highlight size="h3" tone={look.tone === 'cream' ? 'honey' : 'white'}>
                  {p.title}
                </Highlight>
                <Highlight size="h3" tone={look.tone === 'cream' ? 'honey' : 'white'}>
                  {look.tag}
                </Highlight>
                {partSetCount > 0 && catalogSource === 'r2' ? (
                  <Text variant="caption" tone={dark ? 'white70' : 'muted'} className="mt-1">
                    {`${partSetCount} ชุดฝึกพร้อมทำ`}
                  </Text>
                ) : null}
              </View>
              <View className="items-center">
                <Art name={look.art} width={narrow ? 210 : 280} />
              </View>
              <View className="flex-row items-center gap-3">
                <View className={`h-[41px] w-[41px] items-center justify-center rounded-full ${dark ? 'bg-white' : 'bg-cocoa-900'}`}>
                  <ArrowUpRight size={20} color={color.sky} />
                </View>
                <Text variant="lead" tone={dark ? 'white' : 'ink'}>
                  เข้าไปดู
                </Text>
              </View>
              {isReady ? null : <SoonBadge dark={dark} testID={`part-soon-${p.id}`} />}
            </Card>
          );
          // Not ready yet (เร็ว ๆ นี้): the card shows but can't be tapped.
          if (!isReady)
            return (
              <View key={p.id} testID={`part-card-${p.id}`} className="lg:flex-1">
                {card}
              </View>
            );
          if (onOpen)
            return (
              <Pressable
                key={p.id}
                accessibilityRole="link"
                accessibilityLabel={p.title}
                testID={`part-card-${p.id}`}
                className="lg:flex-1"
                onPress={() => onOpen(p.id)}
              >
                {card}
              </Pressable>
            );
          return (
            <Link key={p.id} href={`/kru/part?id=${p.id}`} asChild>
              <Pressable accessibilityRole="link" accessibilityLabel={p.title} testID={`part-card-${p.id}`} className="lg:flex-1">
                {card}
              </Pressable>
            </Link>
          );
        })}
      </PartRow>
    </>
  );
}

function PartRow({ narrow, children }: { narrow: boolean; children: ReactNode }) {
  return narrow ? <EdgeRow testID="part-row">{children}</EdgeRow> : <View className="flex-col gap-6 lg:flex-row lg:gap-10">{children}</View>;
}
