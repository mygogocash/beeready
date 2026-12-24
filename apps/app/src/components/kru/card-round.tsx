import type { Href } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Card, CircleButton, Highlight, Pop, ProgressLine, Sticker, Text, TextLink, type TextVariant, useReducedMotion } from '@/components/bee';
import { ArrowLeft } from '@/components/bee/icons';
import { color } from '@/components/bee/tokens';
import { KruRichText } from '@/components/kru/choices';
import { markSeen } from '@/lib/card-round';

export interface StudyCard {
  id: string;
  /** Subject or word group, on the honey tag. */
  tag: string;
  front: string;
  /** English word cards: part of speech under the word. */
  pos?: string;
  back: string;
  /** Under the answer: example sentence, law reference, trap note. */
  extra?: ReactNode;
}

const NATIVE = Platform.OS !== 'web';
/** How far a card must be pulled before it counts as a slide. */
const SLIDE = 64;

/** Short text is big, long text steps down so it always fits the card. */
const fit = (t: string): TextVariant => (t.length <= 26 ? 'display' : t.length <= 60 ? 'num' : t.length <= 110 ? 'h1' : 'h2');

/** Mouse and keyboard: no sliding there, so arrow buttons show. */
function useFinePointer() {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') setFine(window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  }, []);
  return fine;
}

/** One round of cards: tap = answer, slide left = next, slide right = back. Lessons and vocabulary share it. */
export function CardRound({ cards, title, unit = 'ใบ', backLabel, next, onNew, onExit }: { cards: StudyCard[]; title: string; unit?: 'ใบ' | 'คำ'; /** Names the page it returns to. */ backLabel: string; next?: { label: string; href: string }; onNew: () => void; onExit: () => void }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const { width, height } = useWindowDimensions();
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(0)).current;
  const busy = useRef(false);
  const card = cards[index];
  const id = card?.id;

  useEffect(() => {
    if (id) markSeen(id);
  }, [id]);

  const flip = useCallback(() => setFlipped((f) => !f), []);
  const go = useCallback(
    (step: 1 | -1) => {
      if (busy.current) return;
      const back = () => Animated.spring(x, { toValue: 0, friction: 7, tension: 90, useNativeDriver: NATIVE }).start();
      if (step === -1 && index === 0) return back();
      const land = () => {
        x.setValue(0);
        busy.current = false;
        setFlipped(false);
        setIndex(index + step);
      };
      if (reduced) return land();
      busy.current = true;
      Animated.timing(x, { toValue: -step * Math.min(width, 900), duration: 170, useNativeDriver: NATIVE }).start(land);
    },
    [index, reduced, width, x],
  );
  const goRef = useRef(go);
  goRef.current = go;
  const slide = useRef(
    PanResponder.create({
      // Only a clear sideways pull: taps still flip and the page still scrolls up and down.
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        if (!busy.current) x.setValue(g.dx);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dx <= -SLIDE || g.vx < -0.6) goRef.current(1);
        else if (g.dx >= SLIDE || g.vx > 0.6) goRef.current(-1);
        else Animated.spring(x, { toValue: 0, friction: 7, tension: 90, useNativeDriver: NATIVE }).start();
      },
      onPanResponderTerminate: () => x.setValue(0),
    }),
  ).current;

  // Computer keys: Space flips, the arrows change card.
  useEffect(() => {
    if (Platform.OS !== 'web' || !id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === ' ' && !(e.target as HTMLElement | null)?.closest?.('button,a,input,[role=button]')) {
        e.preventDefault();
        flip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id, flip, go]);

  if (!card) return <Finish total={cards.length} unit={unit} backLabel={backLabel} next={next} onNew={onNew} onExit={onExit} />;

  const tall = Math.max(400, Math.min(560, height - 370));
  const last = index + 1 === cards.length;
  const arrow = (step: 1 | -1) => (
    <View className={fine ? (step === -1 && index === 0 ? 'opacity-30' : '') : 'sr-only'}>
      <CircleButton icon={step === 1 ? 'right' : 'left'} size={52} onPress={() => go(step)} accessibilityLabel={step === -1 ? 'ใบก่อนหน้า' : last ? 'จบรอบ' : 'ใบถัดไป'} testID={step === 1 ? 'round-next' : 'round-prev'} />
    </View>
  );
  return (
    <View className="mx-auto w-full max-w-[900px] gap-5" testID="card-round">
      <Button variant="outline" icon={<ArrowLeft size={18} color={color.ink} />} label={backLabel} onPress={onExit} testID="round-exit" />
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="body" weight="medium" className="flex-1" numberOfLines={1}>{title}</Text>
        <Text variant="body" weight="bold" testID="round-count">{`${index + 1} / ${cards.length}`}</Text>
      </View>
      <ProgressLine pct={Math.round(((index + 1) / cards.length) * 100)} tone="sky" label="การ์ดในรอบนี้" />

      <View className="flex-row items-center gap-5">
        {arrow(-1)}
        <View className="min-w-0 flex-1">
          {/* The next card waits behind, so it is clear that this one can be pushed aside. */}
          {last ? null : <View className="absolute inset-x-3 -bottom-3 top-6 rounded-[30px] border-[1.5px] border-cocoa-900 bg-white" />}
          <Animated.View
            {...slide.panHandlers}
            style={[{ transform: [{ translateX: x }, { rotate: x.interpolate({ inputRange: [-400, 400], outputRange: ['-7deg', '7deg'] }) }] }, Platform.OS === 'web' ? ({ touchAction: 'pan-y', userSelect: 'none' } as object) : null]}
          >
            <Pressable accessibilityRole="button" accessibilityLabel={flipped ? `คำตอบ ${card.back}` : `${card.front} แตะเพื่อดูคำตอบ`} onPress={flip} testID="study-card">
              <Pop trigger={flipped}>
                <Card tone="white" size="panel" style={{ minHeight: tall }} className="gap-4">
                  <View className="items-center">
                    {/* One colour, and only on the answer: the card stays white, honey says "this side is the answer". */}
                    {flipped ? <Highlight size="body" className="self-center">คำตอบ</Highlight> : <Text variant="small" tone="muted">{card.tag}</Text>}
                  </View>
                  <View className="flex-1 items-center justify-center gap-4">
                    {flipped ? (
                      <>
                        {card.pos ? <Text variant="h2" className="text-center">{card.front}</Text> : null}
                        <KruRichText text={card.back} variant={fit(card.back.replace(/\*\*/g, ''))} className="text-center" />
                        {card.extra ? <View className="mt-2 w-full max-w-[620px]">{card.extra}</View> : null}
                      </>
                    ) : (
                      <>
                        <KruRichText text={card.front} variant={fit(card.front)} className="text-center" />
                        {card.pos ? <Text variant="lead" tone="muted">{card.pos}</Text> : null}
                      </>
                    )}
                  </View>
                  {index === 0 && !flipped ? (
                    <Text variant="small" tone="muted" className="text-center" testID="round-hint">
                      {fine ? 'คลิกการ์ดเพื่อดูคำตอบ' : 'แตะ = ดูคำตอบ\nปัดซ้าย = ใบถัดไป   ปัดขวา = ย้อนกลับ'}
                    </Text>
                  ) : null}
                </Card>
              </Pop>
            </Pressable>
          </Animated.View>
        </View>
        {arrow(1)}
      </View>
    </View>
  );
}

function Finish({ total, unit, backLabel, next, onNew, onExit }: { total: number; unit: string; backLabel: string; next?: { label: string; href: string }; onNew: () => void; onExit: () => void }) {
  return (
    <View className="mx-auto w-full max-w-[760px]" testID="round-finish">
      <Card tone="cream" size="panel" className="items-center gap-3">
        <Sticker name="bee-cheer-confetti" size={140} />
        <Text variant="h1" className="text-center">{`ครบ ${total} ${unit}แล้ว`}</Text>
        <Text variant="body" className="text-center">ฝึกอีกรอบ หรือกลับไปอ่านทวนก่อนก็ได้</Text>
        <View className="mt-2 w-full gap-3 md:w-auto md:flex-row">
          <Button size="lg" label="อีกรอบ" onPress={onNew} testID="round-new" className="self-stretch md:min-w-[180px]" />
          <Button size="lg" variant="outline" label={backLabel} onPress={onExit} testID="round-other" className="self-stretch md:min-w-[180px]" />
        </View>
        {next ? <TextLink label={next.label} href={next.href as Href} testID="round-next-lesson" /> : null}
      </Card>
    </View>
  );
}
