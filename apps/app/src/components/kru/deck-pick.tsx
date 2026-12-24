import { type Href } from 'expo-router';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Card, Checkbox, InView, LinkCard, Popup, Sticker, type StickerName, Text, TextLink } from '@/components/bee';
import { EdgeRow } from '@/components/bee/edge-row';
import { type RoundSize, roundSteps } from '@/lib/card-round';

type Unit = 'ใบ' | 'คำ';

export interface ScopeGroup {
  title: string;
  items: { id: string; label: string; count: number }[];
}

export interface Scope {
  all: string;
  groups: ScopeGroup[];
  picked: string[];
  onPick: (ids: string[]) => void;
}

const PACK_ART: StickerName[] = ['bee-wave', 'bee-ready', 'bee-read-book', 'bee-flex', 'reward-trophy'];

/**
 * Start a round of cards: every size is its own pack, and one tap on a pack starts. With `scope` (the
 * flashcards page) the packs are big and the learner can pick lessons; above a table they are small,
 * because the table is what the page is for.
 */
export function StartBox({ onSize, total, unit, line, onStart, scope }: { onSize: (s: RoundSize) => void; total: number; unit: Unit; line: string; onStart: (n: number) => void; scope?: Scope }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const wide = useWindowDimensions().width >= 768;
  const big = !!scope;
  const packs = roundSteps(total).map(({ s, n }, i) => (
    <Pressable
      key={n}
      accessibilityRole="button"
      accessibilityLabel={`เริ่มฝึก ${n} ${unit}`}
      onPress={() => {
        onSize(s);
        onStart(Number(s));
      }}
      testID={`pack-${n}`}
      className={`active:scale-[0.96] ${big ? (wide ? 'min-w-0 max-w-[260px] flex-1 pt-3' : 'w-[124px] pt-3') : 'min-w-0 max-w-[132px] flex-1'}`}
    >
      {/* The paper edges behind: more cards, thicker pack. */}
      {big
        ? Array.from({ length: Math.min(i, 3) }, (_, k) => Math.min(i, 3) - k).map((k) => (
            <View key={k} style={{ position: 'absolute', left: k * 5, right: k * 5, top: 12 - k * 4, height: 40 }} className="rounded-t-[20px] border-[1.5px] border-cocoa-900 bg-hive-200" />
          ))
        : null}
      <Card tone="white" size="box" padded={false} className={big ? 'items-center gap-1 px-2 pb-4 pt-4' : 'items-center px-1 py-2'}>
        {big ? <Sticker name={PACK_ART[i] ?? 'bee-ready'} size={wide ? 92 : 72} /> : null}
        <View className="flex-row items-baseline gap-1">
          <Text variant={big ? 'num' : 'h3'}>{n}</Text>
          <Text variant={big ? 'body' : 'small'} weight="medium">{unit}</Text>
        </View>
      </Card>
    </Pressable>
  ));
  const heading = (
    <View className="min-w-0 flex-1">
      <Text variant={big ? 'h3' : 'h4'}>{`หยิบกี่${unit}ดี แตะแล้วเริ่มเลย`}</Text>
      <Text variant={big ? 'body' : 'small'} numberOfLines={2} testID="start-line">{line}</Text>
    </View>
  );
  if (!scope)
    return (
      <View className="gap-3 md:flex-row md:items-center md:gap-6" testID="start-box">
        {heading}
        <View className="flex-row gap-2 pb-1 md:w-[62%] md:justify-end md:gap-3">{packs}</View>
      </View>
    );
  return (
    <View className="gap-2" testID="start-box">
      <View className="flex-row items-center justify-between gap-3">
        {heading}
        <Pressable accessibilityRole="button" onPress={() => setDraft(scope.picked)} testID="scope-pick" className="min-h-[44px] justify-center">
          <Text variant="body" weight="medium" className="underline">{scope.picked.length ? 'เปลี่ยนบท' : 'เลือกบทเอง'}</Text>
        </Pressable>
      </View>
      {wide ? <View className="flex-row gap-4 pb-2 lg:gap-6">{packs}</View> : <EdgeRow gap="gap-3">{packs}</EdgeRow>}
      <ScopePopup scope={scope} unit={unit} draft={draft} setDraft={setDraft} />
    </View>
  );
}

/** Tick the lessons to practise. */
function ScopePopup({ scope, unit, draft, setDraft }: { scope: Scope; unit: Unit; draft: string[] | null; setDraft: Dispatch<SetStateAction<string[] | null>> }) {
  const drafted = scope.groups.flatMap((g) => g.items).filter((i) => draft?.includes(i.id));
  const have = drafted.reduce((n, i) => n + i.count, 0);
  return (
    <Popup visible={!!draft} onClose={() => setDraft(null)} title="เลือกบทที่จะฝึก" testID="scope-popup" width={680}>
      <View className="gap-5">
        {scope.groups.map((g) => (
          <View key={g.title} className="gap-3">
            <Text weight="bold">{g.title}</Text>
            <View className="flex-row flex-wrap gap-y-3">
              {g.items.map((i) => (
                <View key={i.id} className="w-full pr-3 md:w-1/2">
                  <Checkbox
                    checked={!!draft?.includes(i.id)}
                    onChange={(on) => setDraft((d) => (on ? [...(d ?? []), i.id] : (d ?? []).filter((x) => x !== i.id)))}
                    testID={`scope-${i.id}`}
                    label={
                      <View className="flex-row gap-2">
                        <Text variant="body" className="flex-1">{i.label}</Text>
                        <Text variant="small" tone="muted">{`${i.count} ${unit}`}</Text>
                      </View>
                    }
                  />
                </View>
              ))}
            </View>
          </View>
        ))}
        {/* Always in view, also when the list is longer than the screen. */}
        <View style={Platform.OS === 'web' ? ({ position: 'sticky', bottom: 0 } as object) : undefined} className="-mb-6 flex-row flex-wrap items-center justify-between gap-3 border-t border-cocoa-200 bg-white py-4 md:-mb-8">
          <TextLink label="ล้างทั้งหมด" onPress={() => setDraft([])} />
          <Button
            label={drafted.length ? `ใช้ ${drafted.length} บท ${have} ${unit}` : `ใช้${scope.all}`}
            testID="scope-apply"
            onPress={() => {
              scope.onPick(draft ?? []);
              setDraft(null);
            }}
          />
        </View>
      </View>
    </Popup>
  );
}

/** Tiles per row on every study page: 2 on phones, 3 on iPad upright, 4 on iPad sideways and desktop. */
export const TILE_WIDTH = 'w-[calc((100%-12px)/2)] md:w-[calc((100%-48px)/3)] lg:w-[calc((100%-72px)/4)]';

/** One lesson's cards: opens its set page. Every tile has the same height. */
export function DeckTile({ kicker, title, count, unit, href, testID }: { kicker?: string; title: string; count: number; unit: string; href: Href; testID?: string }) {
  return (
    <InView className={TILE_WIDTH}>
      <LinkCard href={href} tone="white" size="box" padded={false} className="h-[158px] w-full md:h-[172px]" accessibilityLabel={`${title} ${count} ${unit}`} testID={testID}>
        <View className="flex-1 p-3.5 md:p-5">
          {kicker ? <Text variant="caption" tone="muted" numberOfLines={1}>{kicker}</Text> : null}
          <View className="flex-1"><Text variant="h4" numberOfLines={2}>{title}</Text></View>
          <View className="flex-row items-end justify-between">
            <View className="flex-row items-baseline gap-1.5">
              <Text variant="num">{count}</Text>
              <Text variant="body" weight="medium">{unit}</Text>
            </View>
            <Text variant="small" weight="medium" className="pb-1 underline">อ่านสรุป</Text>
          </View>
        </View>
      </LinkCard>
    </InView>
  );
}
