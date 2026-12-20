import { DEFAULT_PRICING, type OfficialDate, type Pricing, OFFICIAL_DATES } from '@beeready/shared';
import { router } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, View } from 'react-native';

import { Button, color, Sticker, Text, useReducedMotion } from '@/components/bee';
import { api } from '@/lib/api';
import { setReturnTo } from '@/lib/onboarding';
import { useTrialDays } from '@/lib/trial-days';

/** Admin prices and official dates (GET /api/public-config), the built-ins until it answers. */
type PublicBits = { pricing: Pricing; officialDates: OfficialDate[] };
let knownCfg: PublicBits = {
  pricing: DEFAULT_PRICING,
  officialDates: OFFICIAL_DATES,
};
let askedCfg: Promise<void> | null = null;

export function usePublicConfig(): PublicBits {
  const [cfg, setCfg] = useState(knownCfg);
  useEffect(() => {
    let alive = true;
    askedCfg ??= api
      .publicConfig()
      .then((c) => {
        if (c?.pricing && Array.isArray(c.officialDates)) knownCfg = { pricing: c.pricing, officialDates: c.officialDates };
      })
      .catch(() => {
        askedCfg = null;
      });
    void askedCfg.then(() => {
      if (alive) setCfg(knownCfg);
    });
    return () => {
      alive = false;
    };
  }, []);
  return cfg;
}

/* ------------------------------------------------------------------ lock sheet */

const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);

/**
 * The lock prompt (frame 8): a bottom sheet over a faded page. It names the locked item, lists
 * what an account opens, offers the free trial first and the plans second, and promises to come
 * back to the same item after sign-up. Slides up and fades the backdrop in (off with reduced motion).
 */
export function LockSheet({
  visible,
  onClose,
  title,
  kicker = 'บทนี้สำหรับสมาชิก',
  returnTo,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  returnTo?: string;
}) {
  const days = useTrialDays();
  const { pricing } = usePublicConfig();
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(visible);
  useEffect(() => {
    if (visible) setShown(true);
    if (reduced) {
      v.setValue(visible ? 1 : 0);
      if (!visible) setShown(false);
      return;
    }
    const a = Animated.timing(v, {
      toValue: visible ? 1 : 0,
      duration: visible ? 320 : 200,
      easing: EASE,
      useNativeDriver: Platform.OS !== 'web',
    });
    a.start(({ finished }) => finished && !visible && setShown(false));
    return () => a.stop();
  }, [visible, reduced, v]);
  // Plans need an account too: sign up first, then the plans page opens.
  const go = (back: string | undefined) => {
    if (back) setReturnTo(back);
    onClose();
    router.push('/register' as never);
  };
  if (!shown) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} accessibilityLabel={title}>
      <View className="flex-1 justify-end">
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            opacity: v,
          }}
        >
          <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ flex: 1, backgroundColor: color.backdrop }} />
        </Animated.View>
        <Animated.View
          testID="lock-sheet"
          accessibilityViewIsModal
          style={{
            width: '100%',
            maxWidth: 560,
            alignSelf: 'center',
            transform: [
              {
                translateY: v.interpolate({
                  inputRange: [0, 1],
                  outputRange: [420, 0],
                }),
              },
            ],
          }}
        >
          {/* Animated.View takes no className (NativeWind doesn't wrap it): the sheet's look sits on this View. */}
          <View className="rounded-t-[24px] border-t-[1.5px] border-cocoa-900 bg-hive-50 px-5 pb-8 pt-2.5">
            <View className="mb-3 h-[5px] w-10 self-center rounded-full bg-[#E1BD82]" />
            <View className="mb-3.5 flex-row items-center gap-3">
              <Sticker name="bee-read-book" size={72} />
              <View className="flex-1">
                <Text variant="caption" tone="muted" weight="bold" className="text-[13px]">
                  {kicker}
                </Text>
                <Text variant="h2" weight="bold">
                  {title}
                </Text>
              </View>
            </View>
            <View className="mb-4 gap-2 rounded-[16px] border-[1.5px] border-[#E1BD82] bg-white px-3.5 py-3">
              {['เรียนครบทุกบท พร้อมลองทำ 5 ข้อท้ายบท', 'เฉลยพร้อมเหตุผลทุกข้อ', 'ฝึกจับเวลา และสอบชุดเต็ม'].map((l) => (
                <View key={l} className="flex-row gap-2.5">
                  <Text variant="body" weight="bold" tone="success">
                    ✓
                  </Text>
                  <Text variant="body" className="flex-1 text-[15px]">
                    {l}
                  </Text>
                </View>
              ))}
            </View>
            <Button variant="honey" size="lg" block label={`สมัครฟรี ${days} วัน แล้วเริ่มเลย`} onPress={() => go(returnTo)} testID="lock-sheet-signup" />
            <Text variant="caption" tone="muted" className="mb-2 mt-2.5 text-center text-[13px]">
              {returnTo ? `สมัครเสร็จ กลับมาที่${returnTo.startsWith('/kru/lesson?') ? 'บทนี้' : 'หน้านี้'}ทันที · ไม่ต้องใส่บัตร` : 'ไม่ต้องใส่บัตร'}
            </Text>
            <SheetLink label={`ดูแพ็กเกจ ${pricing.month} บาท/เดือน · ${pricing.year} บาท/ปี`} onPress={() => go('/kru/plans')} testID="lock-sheet-plans" />
            <SheetLink label="ไว้ก่อน" muted onPress={onClose} testID="lock-sheet-later" />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SheetLink({ label, onPress, muted, testID }: { label: string; onPress: () => void; muted?: boolean; testID?: string }): ReactNode {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[44px] items-center justify-center" testID={testID}>
      <Text variant="body" weight="bold" tone={muted ? 'muted' : 'ink'} className={muted ? '' : 'underline'}>
        {label}
      </Text>
    </Pressable>
  );
}
