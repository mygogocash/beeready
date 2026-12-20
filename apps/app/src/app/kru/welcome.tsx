import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandMark, Button, color, Sticker, type StickerName, Text, useReducedMotion } from '@/components/bee';
import { markWelcomeSeen } from '@/lib/onboarding';
import { useTrialDays } from '@/lib/trial-days';

/**
 * App intro (approved by L, 2026-12-20, frames 1-4): three swipe screens, each with a skip link, a
 * bee on a paper disc and "ถัดไป", then a last screen with sign-up, "ลองดูก่อน" (guest mode) and
 * log-in. Motion: the bee pops in and its props float on each screen, the dots stretch to the
 * current one, and the text rises in (all off with reduced motion).
 */

type Slide = {
  bee: StickerName;
  a: { name: StickerName; size: number; pos: object };
  b: { name: StickerName; size: number; pos: object };
  title: string;
  body: string;
};

const SLIDES: Slide[] = [
  {
    bee: 'bee-read-book',
    a: { name: 'reward-sparkles', size: 64, pos: { left: -8, top: 10 } },
    b: { name: 'prop-lightbulb', size: 72, pos: { right: -10, bottom: 10 } },
    title: 'เรียนแล้วรู้เฉลย',
    body: 'เรียนทีละบท ทำโจทย์ แล้วดูเฉลยพร้อมเหตุผลได้ทุกข้อ',
  },
  {
    bee: 'bee-stopwatch',
    a: { name: 'prop-exam-paper', size: 72, pos: { left: -10, bottom: 20 } },
    b: { name: 'reward-star', size: 64, pos: { right: -4, top: 12 } },
    title: 'ฝึกจับเวลาเหมือนสนามจริง',
    body: 'ทำข้อสอบชุดเต็มหรือแยกวิชา ให้ชินกับเวลาก่อนวันสอบ',
  },
  {
    bee: 'bee-study-plan',
    a: { name: 'prop-calendar-circled', size: 72, pos: { left: -10, top: 14 } },
    b: { name: 'reward-medal', size: 72, pos: { right: -8, bottom: 14 } },
    title: 'เห็นความก้าวหน้าทุกวัน',
    body: 'บีจดคะแนนและจุดที่ควรทบทวนให้ แล้ววางแผนอ่านให้ทันวันสอบ',
  },
  {
    bee: 'bee-free-trial',
    a: { name: 'reward-confetti', size: 56, pos: { left: -4, top: 10 } },
    b: { name: 'reward-sparkle', size: 56, pos: { right: -2, top: 14 } },
    title: 'พร้อมเริ่มกับบีหรือยัง?',
    body: 'ใช้ได้ทุกบทและทุกเฉลย ไม่ต้องใส่บัตร',
  },
];
const LAST = SLIDES.length - 1;
const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);
const nativeDriver = Platform.OS !== 'web';

export default function Welcome() {
  const { width, height } = useWindowDimensions();
  const trialDays = useTrialDays();
  const scroller = useRef<{
    scrollTo: (o: { x: number; animated: boolean }) => void;
  } | null>(null);
  const [page, setPage] = useState(0);
  const pageW = Math.min(width, 560);

  const go = (i: number) => {
    setPage(i);
    scroller.current?.scrollTo({ x: i * pageW, animated: true });
  };
  const leave = (to: '/kru' | '/kru/register' | '/kru/login') => {
    markWelcomeSeen();
    router.replace(to as never);
  };
  const disc = Math.min(300, pageW - 80, Math.max(200, height * 0.36));

  const body = (
    <View testID="kru-welcome" className="flex-1 items-center" style={{ backgroundColor: color.honey50 }}>
      <View style={{ width: pageW }} className="flex-1">
        <View className="h-[52px] flex-row items-center justify-between px-5 mt-2">
          <BrandMark size={26} />
          {page < LAST ? (
            <Pressable accessibilityRole="button" onPress={() => go(LAST)} hitSlop={12} testID="welcome-skip" className="min-h-[44px] justify-center px-1">
              <Text variant="body" weight="bold" tone="muted">
                ข้าม
              </Text>
            </Pressable>
          ) : null}
        </View>
        <ScrollView
          ref={scroller as never}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={32}
          onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / pageW))}
          onScroll={Platform.OS === 'web' ? (e) => setPage(Math.round(e.nativeEvent.contentOffset.x / pageW)) : undefined}
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1 }}
        >
          {SLIDES.map((s, i) => (
            <SlideView key={s.bee} slide={s} active={page === i} width={pageW} disc={disc} />
          ))}
        </ScrollView>
        <View className="px-5 pb-7 pt-2 gap-5">
          {page < LAST ? (
            <>
              <Dots page={page} />
              <Button variant="honey" size="lg" block label="ถัดไป" onPress={() => go(page + 1)} testID="welcome-next" />
            </>
          ) : (
            <View className="gap-3">
              <Button variant="honey" size="lg" block label={`สมัครฟรี ${trialDays} วัน`} onPress={() => leave('/kru/register')} testID="welcome-register" />
              <Button variant="outline" size="lg" block label="ลองดูก่อน" onPress={() => leave('/kru')} testID="welcome-guest" />
              <Pressable
                accessibilityRole="link"
                onPress={() => leave('/kru/login')}
                className="min-h-[44px] items-center justify-center"
                testID="welcome-login"
              >
                <Text variant="body" weight="bold" className="underline">
                  มีบัญชีแล้ว? เข้าสู่ระบบ
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </View>
  );
  if (Platform.OS === 'web') return body;
  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: color.honey50 }}>
      {body}
    </SafeAreaView>
  );
}

function SlideView({ slide, active, width, disc }: { slide: Slide; active: boolean; width: number; disc: number }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return v.setValue(1);
    if (!active) return v.setValue(0);
    const a = Animated.spring(v, {
      toValue: 1,
      friction: 6,
      tension: 70,
      useNativeDriver: nativeDriver,
    });
    a.start();
    return () => a.stop();
  }, [active, reduced, v]);
  const scale = v.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] });
  const rise = v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] });
  const k = disc / 300;
  return (
    <View style={{ width }} className="flex-1 px-5">
      <View className="flex-1 items-center justify-center">
        <Animated.View
          style={{
            width: disc,
            height: disc,
            opacity: v.interpolate({
              inputRange: [0, 1],
              outputRange: [0.4, 1],
            }),
            transform: [{ scale }],
          }}
        >
          <View
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: disc / 2,
              backgroundColor: '#F8E3BB',
              borderWidth: 1.5,
              borderColor: '#E1BD82',
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: disc * 0.083,
              top: disc * 0.083,
            }}
          >
            <Sticker name={slide.bee} size={disc * 0.834} />
          </View>
          <View style={{ position: 'absolute', ...slide.a.pos }}>
            <Sticker name={slide.a.name} size={slide.a.size * k} float />
          </View>
          <View style={{ position: 'absolute', ...slide.b.pos }}>
            <Sticker name={slide.b.name} size={slide.b.size * k} float />
          </View>
        </Animated.View>
      </View>
      {/* Animated.View takes no className (NativeWind doesn't wrap it): layout goes in style. */}
      <Animated.View
        style={{
          opacity: v,
          transform: [{ translateY: rise }],
          alignItems: 'center',
          gap: 10,
          paddingBottom: 8,
        }}
      >
        <Text variant="h1" weight="bold" className="text-center text-[28px] leading-[36px]">
          {slide.title}
        </Text>
        <Text variant="body" tone="muted" className="text-center text-[15px] leading-[23px]">
          {slide.body}
        </Text>
      </Animated.View>
    </View>
  );
}

/** Three dots; the current one stretches into a bar. */
function Dots({ page }: { page: number }) {
  return (
    <View className="flex-row justify-center gap-2" accessibilityLabel={`หน้า ${page + 1} จาก ${LAST}`}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} on={i === page} />
      ))}
    </View>
  );
}

function Dot({ on }: { on: boolean }) {
  const reduced = useReducedMotion();
  const w = useRef(new Animated.Value(on ? 24 : 8)).current;
  useEffect(() => {
    if (reduced) return w.setValue(on ? 24 : 8);
    const a = Animated.timing(w, {
      toValue: on ? 24 : 8,
      duration: 260,
      easing: EASE,
      useNativeDriver: false,
    });
    a.start();
    return () => a.stop();
  }, [on, reduced, w]);
  return (
    <Animated.View
      style={{
        width: w,
        height: 8,
        borderRadius: 8,
        backgroundColor: on ? color.cocoa : '#E1BD82',
      }}
    />
  );
}
