import { type Href } from 'expo-router';
import { type Dispatch, type ReactNode, type SetStateAction, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Button, Card, Checkbox, InView, LinkCard, Popup, Sticker, Text, TextLink } from '@/components/bee';
import { StartBoxOption } from '@/components/kru/start-box-options';
import { ROUND_SIZES, type RoundSize } from '@/lib/card-round';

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

/** 10 to 50. Fewer cards than the round: the last step is all of them ("29"). */
export function roundSteps(total: number) {
  const steps = ROUND_SIZES.filter((s) => Number(s) < total || (Number(s) === 50 && total >= 50)).map((s) => ({ s, n: Number(s) }));
  if (total < 50) steps.push({ s: ROUND_SIZES.find((s) => Number(s) >= total) ?? '50', n: total });
  return steps;
}

/**
 * Start a round of cards, the same box on the flashcards, lesson set and vocabulary pages: what to
 * practise (everything shown, or picked lessons), how many, start.
 */
export function StartBox({ size, onSize, total, unit, line, onStart, scope, look, peek, onStartPicked }: { size: RoundSize; onSize: (s: RoundSize) => void; total: number; unit: Unit; line: string; onStart: (n?: number) => void; scope?: Scope; look?: string; peek?: string[]; onStartPicked?: (ids: string[]) => void }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const steps = roundSteps(total);
  const round = Math.min(Number(size), total);
  const some = !!scope?.picked.length;
  if (scope && look) return <StartBoxOption look={look} steps={steps} round={round} onSize={onSize} total={total} unit={unit} onStart={onStart} onStartPicked={onStartPicked!} scope={scope} peek={peek ?? []} />;
  const amount = (
    <Row label={`กี่${unit}`}>
      {steps.map(({ s, n }) => (
        <Choice key={n} on={n === round} label={String(n)} onPress={() => onSize(s)} testID={`round-size-${n}`} />
      ))}
    </Row>
  );
  // Above a table the box is a slim bar: the table is what the page is for.
  if (!scope)
    return (
      <Card tone="honey" size="box" padded={false} className="gap-3 p-4 md:flex-row md:items-center md:gap-6 md:px-6" testID="start-box">
        <View className="hidden md:flex md:w-[24%]">
          <Text variant="h4">ฝึกด้วยการ์ด</Text>
          <Text variant="small" numberOfLines={1}>{line}</Text>
        </View>
        <View className="md:flex-1">{amount}</View>
        <View className="flex-row items-center gap-3">
          <Text variant="small" numberOfLines={2} className="flex-1 md:hidden">{line}</Text>
          <Button label="เริ่มเลย" onPress={() => onStart()} testID="start-round" className="min-w-[132px]" />
        </View>
      </Card>
    );
  return (
    <Card tone="honey" className="gap-4 md:flex-row md:items-center md:gap-8" testID="start-box">
      <View className="flex-row items-center gap-3 md:w-[30%] md:gap-5">
        <Sticker name="bee-ready" size={64} />
        <View className="flex-1">
          <Text variant="h3">ฝึกด้วยการ์ด</Text>
          <Text variant="small" numberOfLines={2} testID="start-line">{line}</Text>
        </View>
      </View>
      <View className="gap-3 md:flex-1">
          <Row label="บทไหน">
            <Choice on={!some} label={scope.all} onPress={() => scope.onPick([])} testID="scope-all" />
            <Choice on={some} label={some ? `เลือกไว้ ${scope.picked.length} บท` : 'เลือกบทเอง'} onPress={() => setDraft(scope.picked)} testID="scope-pick" />
          </Row>
        {amount}
        <Button size="lg" block label="เริ่มเลย" onPress={() => onStart()} testID="start-round" />
      </View>
      <ScopePopup scope={scope} unit={unit} draft={draft} setDraft={setDraft} />
    </Card>
  );
}

/** Tick the lessons to practise. `onUse`: the button starts the round at once instead of only keeping the ticks. */
export function ScopePopup({ scope, unit, draft, setDraft, onUse, round }: { round?: number; scope: Scope; unit: Unit; draft: string[] | null; setDraft: Dispatch<SetStateAction<string[] | null>>; onUse?: (ids: string[]) => void }) {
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
            label={onUse ? (have ? `เริ่มฝึก ${Math.min(round ?? 50, have)} ${unit}` : 'เริ่มฝึก') : drafted.length ? `ใช้ ${drafted.length} บท ${have} ${unit}` : `ใช้${scope.all}`}
            disabled={!!onUse && !drafted.length}
            testID="scope-apply"
            onPress={() => {
              if (onUse) onUse(draft ?? []);
              else scope.onPick(draft ?? []);
              setDraft(null);
            }}
          />
        </View>
      </View>
    </Popup>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-center gap-3">
      <Text variant="small" weight="bold" className="w-[46px]">{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-1 flex-row gap-2">{children}</View>
    </View>
  );
}

export function Choice({ on, label, onPress, testID }: { on: boolean; label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} onPress={onPress} testID={testID} className={`min-h-[44px] flex-1 items-center justify-center rounded-[12px] border-[1.5px] border-cocoa-900 px-1 ${on ? 'bg-cocoa-900' : 'bg-white active:bg-hive-200'}`}>
      <Text variant="body" weight="medium" tone={on ? 'white' : 'ink'} numberOfLines={1}>{label}</Text>
    </Pressable>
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
