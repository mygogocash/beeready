import { type ReactNode, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Card, Sticker, type StickerName, Text } from '@/components/bee';
import { EdgeRow } from '@/components/bee/edge-row';
import { onDarkSurface } from '@/components/bee/tokens';
import { KruRichText } from '@/components/kru/choices';
import { type Scope, ScopePopup } from '@/components/kru/deck-pick';
import type { RoundSize } from '@/lib/card-round';

type Props = {
  look: string;
  steps: { s: RoundSize; n: number }[];
  round: number;
  onSize: (s: RoundSize) => void;
  total: number;
  unit: 'ใบ' | 'คำ';
  /** `n`: start with this many instead of the picked number. */
  onStart: (n?: number) => void;
  onStartPicked: (ids: string[]) => void;
  scope: Scope;
  /** Real questions for the drawn cards. */
  peek: string[];
};

/** DRAFT: three start boxes for L to try (1, 2 or 3). Only the picked one stays. */
export function StartBoxOption(p: Props) {
  if (p.look === '1') return <Fan {...p} />;
  if (p.look === '2') return <Deck {...p} />;
  return <Packs {...p} />;
}

const from = (s: Scope) => (s.picked.length ? `จาก ${s.picked.length} บทที่เลือก` : `จาก${s.all.replace('คละ', '')}`);

function LinkText({ label, onPress, dark, testID }: { label: string; onPress: () => void; dark?: boolean; testID: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} className="min-h-[44px] justify-center self-start">
      <Text variant="body" weight="medium" tone={dark ? 'white' : 'ink'} className="underline">{label}</Text>
    </Pressable>
  );
}

/** 1: real cards fanned out on the dark lesson banner. */
function Fan({ steps, round, onSize, unit, onStart, scope, peek }: Props) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const wide = useWindowDimensions().width >= 768;
  const [w, h] = wide ? [210, 250] : [150, 160];
  const tilt = [{ r: '-11deg', x: -46, y: 14 }, { r: '9deg', x: 46, y: 10 }, { r: '-2deg', x: 0, y: 0 }];
  return (
    <View {...onDarkSurface} className="overflow-hidden rounded-[32px] bg-cocoa-900 px-5 pb-6 pt-7 md:flex-row md:items-center md:gap-8 md:rounded-[45px] md:px-9 md:py-9 lg:gap-14 lg:px-14" testID="start-box">
      <Pressable accessibilityRole="button" accessibilityLabel="เริ่มฝึก" onPress={() => onStart()} className="items-center md:w-[320px]" style={{ height: h + 30 }}>
        {tilt.map((t, i) => (
          <View key={i} style={{ position: 'absolute', top: t.y, width: w, height: h, transform: [{ translateX: t.x }, { rotate: t.r }] }} className={`items-center justify-center rounded-[22px] border-[1.5px] border-cocoa-900 p-4 ${i === 2 ? 'bg-white' : i ? 'bg-hive-200' : 'bg-hive-500'}`}>
            {i === 2 ? <KruRichText text={peek[0] ?? ''} variant="h3" className="text-center" /> : null}
          </View>
        ))}
      </Pressable>
      <View className="mt-5 gap-4 md:mt-0 md:flex-1">
        <View>
          <Text variant="h1" tone="white">{`สุ่มมา ${round} ${unit}`}</Text>
          <Text variant="body" tone="white">{from(scope)}</Text>
        </View>
        <View className="flex-row gap-2" accessibilityRole="radiogroup" accessibilityLabel={`กี่${unit}`}>
          {steps.map(({ s, n }) => (
            <Pressable key={n} accessibilityRole="radio" accessibilityState={{ checked: n === round }} aria-checked={n === round} onPress={() => onSize(s)} testID={`round-size-${n}`} className={`h-12 max-w-[64px] flex-1 items-center justify-center rounded-full ${n === round ? 'bg-hive-500' : 'bg-white/10 active:bg-white/20'}`}>
              <Text variant="h4" tone={n === round ? 'ink' : 'white'}>{n}</Text>
            </Pressable>
          ))}
        </View>
        <View className="gap-x-6 gap-y-1 md:flex-row md:items-center">
          <Button size="lg" variant="honey" label="เริ่มฝึก" onPress={() => onStart()} testID="start-round" className="self-stretch md:min-w-[190px] md:self-center" />
          <LinkText dark label={scope.picked.length ? 'เปลี่ยนบท' : 'เลือกบทเอง'} onPress={() => setDraft(scope.picked)} testID="scope-pick" />
        </View>
      </View>
      <ScopePopup scope={scope} unit={unit} draft={draft} setDraft={setDraft} />
    </View>
  );
}

/** 2: no box at all. A deck of playing cards to tap, and the number in big type. */
function Deck({ steps, round, onSize, unit, onStart, scope }: Props) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const wide = useWindowDimensions().width >= 768;
  const [w, h] = wide ? [200, 264] : [138, 184];
  const depth = Math.max(1, steps.findIndex((x) => x.n === round) + 1);
  return (
    <View className="flex-row items-center gap-6 py-2 md:gap-12 md:py-4" testID="start-box">
      <Pressable accessibilityRole="button" accessibilityLabel={`เริ่มฝึก ${round} ${unit}`} onPress={() => onStart()} style={{ width: w + 18, height: h + 18 }} className="active:scale-[0.97]">
        {Array.from({ length: depth }, (_, i) => (depth - i) * 3.5).map((d) => (
          <View key={d} style={{ position: 'absolute', left: d, top: d, width: w, height: h }} className="rounded-[22px] border-[1.5px] border-cocoa-900 bg-white" />
        ))}
        <View style={{ width: w, height: h }} className="rounded-[22px] border-[1.5px] border-cocoa-900 bg-white p-2">
          <View className="flex-1 items-center justify-center overflow-hidden rounded-[15px] bg-hive-500">
            <View className="absolute opacity-40"><Sticker name="prop-honeycomb-pattern" size={h * 1.75} /></View>
            <Sticker name="bee-ready" size={wide ? 128 : 92} />
          </View>
        </View>
      </Pressable>
      <View className="min-w-0 flex-1 gap-2 md:gap-3">
        <View className="flex-row items-baseline gap-2">
          <Text variant="display">{round}</Text>
          <Text variant="h2">{unit}</Text>
        </View>
        <Text variant="body">{from(scope)}</Text>
        <View className="-mx-2 flex-row md:gap-2" accessibilityRole="radiogroup" accessibilityLabel={`กี่${unit}`}>
          {steps.map(({ s, n }) => (
            <Pressable key={n} accessibilityRole="radio" accessibilityState={{ checked: n === round }} aria-checked={n === round} onPress={() => onSize(s)} testID={`round-size-${n}`} className="min-h-[44px] flex-1 items-center justify-center md:max-w-[56px]">
              <Text variant="h4" tone={n === round ? 'ink' : 'muted'}>{n}</Text>
              <View className={`mt-0.5 h-[4px] w-6 rounded-full ${n === round ? 'bg-hive-500' : 'bg-transparent'}`} />
            </Pressable>
          ))}
        </View>
        <View className="gap-x-6 md:flex-row md:items-center">
          <Button size="lg" label="เริ่มฝึก" onPress={() => onStart()} testID="start-round" className="self-stretch md:min-w-[190px] md:self-center" />
          <LinkText label={scope.picked.length ? 'เปลี่ยนบท' : 'เลือกบทเอง'} onPress={() => setDraft(scope.picked)} testID="scope-pick" />
        </View>
      </View>
      <ScopePopup scope={scope} unit={unit} draft={draft} setDraft={setDraft} />
    </View>
  );
}

const PACK_ART: StickerName[] = ['bee-wave', 'bee-ready', 'bee-read-book', 'bee-flex', 'reward-trophy'];

/** 3: every size is its own pack. One tap on a pack starts. */
function Packs({ steps, onSize, unit, onStart, scope }: Props) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const wide = useWindowDimensions().width >= 768;
  const packs: ReactNode[] = steps.map(({ s, n }, i) => (
    <Pressable
      key={n}
      accessibilityRole="button"
      accessibilityLabel={`เริ่มฝึก ${n} ${unit}`}
      onPress={() => {
        onSize(s);
        onStart(Number(s));
      }}
      testID={`pack-${n}`}
      className={`pt-3 active:scale-[0.96] ${wide ? 'min-w-0 flex-1' : 'w-[124px]'}`}
    >
      {/* The paper edges behind: more cards, thicker pack. */}
      {Array.from({ length: Math.min(i, 3) }, (_, k) => Math.min(i, 3) - k).map((k) => (
        <View key={k} style={{ position: 'absolute', left: k * 5, right: k * 5, top: 12 - k * 4, height: 40 }} className="rounded-t-[20px] border-[1.5px] border-cocoa-900 bg-hive-200" />
      ))}
      <Card tone="white" size="box" padded={false} className="items-center gap-1 px-2 pb-4 pt-4">
        <Sticker name={PACK_ART[i] ?? 'bee-ready'} size={wide ? 92 : 72} />
        <View className="flex-row items-baseline gap-1">
          <Text variant="num">{n}</Text>
          <Text variant="body" weight="medium">{unit}</Text>
        </View>
      </Card>
    </Pressable>
  ));
  return (
    <View className="gap-2" testID="start-box">
      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text variant="h3">หยิบกี่ใบดี แตะแล้วเริ่มเลย</Text>
          <Text variant="body">{`สุ่ม${from(scope)}`}</Text>
        </View>
        <LinkText label={scope.picked.length ? 'เปลี่ยนบท' : 'เลือกบทเอง'} onPress={() => setDraft(scope.picked)} testID="scope-pick" />
      </View>
      {wide ? <View className="flex-row gap-4 pb-2 lg:gap-6">{packs}</View> : <EdgeRow gap="gap-3">{packs}</EdgeRow>}
      <ScopePopup scope={scope} unit={unit} draft={draft} setDraft={setDraft} />
    </View>
  );
}
