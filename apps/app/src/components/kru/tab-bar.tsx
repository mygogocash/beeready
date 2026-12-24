import { type Href, router, usePathname } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text, useReducedMotion } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import type { IconName } from '@/components/icons';
import { useKruMe } from '@/lib/kru-hooks';
import { useNotices } from '@/lib/kru-notices';
import { LABEL_GAP, PILL_INSET, PILL_WIDTH, TAB_ICON, tabIndexFor, tabPositions } from '@/lib/tab-layout';
import { isLikelyLiffClient } from '@/lib/liff-client-detect';

/**
 * Bottom tab bar of the phone app (L, 2026-12-20): หน้าแรก, บันทึกไว้, แจ้งเตือน, โปรไฟล์. The
 * phone apps and the LINE mini app (L, 2026-12-21: "when we launch LINE mini app version I want
 * app version there"); the website keeps the header menu and a bell. `?tabs=1` (or localStorage
 * br-tabs = 1) shows it on the web, for design shots.
 *
 * แจ้งเตือน replaced ประวัติ (L, 2026-12-21): history stays in the account menu (ประวัติการฝึก).
 *
 * Look (L, 2026-12-23): a floating cocoa capsule with a thin cream line, so it stays visible over cocoa
 * blocks. The open tab is a pale blue pill with its icon and name, the same size on every tab and 8 from
 * the capsule on all sides; the others show a cream icon only. One bar sits above the page stack
 * (app/kru/_layout.tsx), so it stays still while pages change and the pill glides.
 */
const TABS: { href: Href; icon: IconName; label: string }[] = [
  { href: '/kru', icon: 'home-arch', label: 'หน้าแรก' },
  { href: '/kru/saved', icon: 'heart', label: 'บันทึกไว้' },
  { href: '/kru/notifications', icon: 'bell', label: 'แจ้งเตือน' },
  { href: '/kru/profile', icon: 'user', label: 'โปรไฟล์' },
];

export const TAB_BAR_HEIGHT = 64;
/** Space under the capsule when the phone has no home indicator. */
export const TAB_BAR_GAP = 12;
/** Page edge to capsule. In px, not rem classes: a rem is 14 on native and 16 on the web. */
const SIDE = 17.5;
const TOUCH = 48;
const GLIDE_MS = 450;
const GLIDE = Easing.bezier(0.45, 0.05, 0.2, 1);
const COCOA = '#4A2C1C';
const CREAM = '#FFF1D0';
const PICKED = '#D6EFFC';
const INK = '#2B1A10';

export function showTabBar(): boolean {
  if (Platform.OS !== 'web') return true;
  if (isLikelyLiffClient()) return true;
  try {
    return typeof window !== 'undefined' && (new URLSearchParams(window.location.search).get('tabs') === '1' || window.localStorage.getItem('br-tabs') === '1');
  } catch {
    return false;
  }
}

/** `unread`: the honey count on the bell. */
export function KruTabBar({ unread = 0 }: { unread?: number }) {
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const room = useWindowDimensions().width - insets.left - insets.right - SIDE * 2;
  const width = Math.min(room, 420);
  const picked = tabIndexFor(path);
  // Real label widths (they follow the phone's text size); the pill grows only if the longest name needs it.
  const [labels, setLabels] = useState<number[]>([50, 50, 54, 48]);
  const pill = Math.max(PILL_WIDTH, TAB_ICON + LABEL_GAP + Math.max(...labels) + 28);
  const to = useMemo(() => tabPositions(width, picked, labels, pill), [width, picked, labels, pill]);

  const v = useRef({
    pillX: new Animated.Value(to.pillX),
    pillOn: new Animated.Value(picked < 0 ? 0 : 1),
    x: to.iconX.map((x) => new Animated.Value(x)),
    on: TABS.map((_, i) => new Animated.Value(i === picked ? 1 : 0)),
  }).current;
  const was = useRef(picked);
  useEffect(() => {
    // Only a change of tab glides; a turned phone, a measured label and reduced motion jump into place.
    const glide = was.current !== picked && !reduced;
    // From a page with no tab the pill fades in where it belongs, instead of sliding from the last tab.
    if (was.current < 0) v.pillX.setValue(to.pillX);
    was.current = picked;
    const goals: [Animated.Value, number][] = [
      ...(picked < 0 ? [] : [[v.pillX, to.pillX] as [Animated.Value, number]]),
      [v.pillOn, picked < 0 ? 0 : 1],
      ...v.x.map((a, i) => [a, to.iconX[i]] as [Animated.Value, number]),
      ...v.on.map((a, i) => [a, i === picked ? 1 : 0] as [Animated.Value, number]),
    ];
    if (!glide) {
      for (const [a, value] of goals) a.setValue(value);
      return;
    }
    const run = Animated.parallel(goals.map(([a, toValue]) => Animated.timing(a, { toValue, duration: GLIDE_MS, easing: GLIDE, useNativeDriver: Platform.OS !== 'web' })));
    run.start();
    return () => run.stop();
  }, [to, picked, reduced, v]);

  return (
    <View
      testID="kru-tab-bar"
      accessibilityRole="tablist"
      style={{
        position: 'absolute',
        left: insets.left + SIDE + (room - width) / 2,
        width,
        bottom: Math.max(insets.bottom, TAB_BAR_GAP),
        height: TAB_BAR_HEIGHT,
        borderRadius: TAB_BAR_HEIGHT / 2,
        backgroundColor: COCOA,
        boxShadow: `0px 0px 0px 2px ${CREAM}, 0px 6px 16px 0px rgba(43,26,16,0.25)`,
      }}
    >
      <Animated.View
        testID="tab-pill"
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          top: PILL_INSET,
          width: pill,
          height: TAB_BAR_HEIGHT - PILL_INSET * 2,
          borderRadius: TAB_BAR_HEIGHT / 2 - PILL_INSET,
          backgroundColor: PICKED,
          opacity: v.pillOn,
          transform: [{ translateX: v.pillX }],
        }}
      />
      {TABS.map((t, i) => {
        const on = i === picked;
        const pad = (TOUCH - TAB_ICON) / 2;
        return (
          <Animated.View key={t.label} style={{ position: 'absolute', left: -pad, top: PILL_INSET, transform: [{ translateX: v.x[i] }] }}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              aria-selected={on}
              accessibilityLabel={t.icon === 'bell' && unread > 0 ? `${t.label} ${unread} รายการใหม่` : t.label}
              // A page opened from home keeps หน้าแรก blue, and a tap there still goes back to home.
              onPress={() => {
                if (path !== t.href) router.navigate(t.href);
              }}
              testID={`tab-${t.icon}`}
              // The open tab answers taps on its name too.
              style={{ width: on ? TOUCH + LABEL_GAP + labels[i] : TOUCH, height: TOUCH, padding: pad }}
              className="active:scale-90"
            >
              <View style={{ width: TAB_ICON, height: TAB_ICON }}>
                <Animated.View style={{ position: 'absolute', opacity: v.on[i].interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
                  <Icon name={t.icon} size={TAB_ICON} color={CREAM} />
                </Animated.View>
                <Animated.View style={{ position: 'absolute', opacity: v.on[i] }}>
                  <Icon name={t.icon} size={TAB_ICON} color={INK} />
                </Animated.View>
              </View>
              {t.icon === 'bell' && unread > 0 ? (
                <View testID="tab-bell-count" pointerEvents="none" style={{ left: pad + 14, top: pad - 8 }} className="absolute h-[18px] min-w-[18px] items-center justify-center rounded-full bg-hive-500 px-1">
                  <Text variant="caption" weight="bold" tone="ink" style={{ fontSize: 11, lineHeight: 14 }}>
                    {unread > 99 ? '99+' : String(unread)}
                  </Text>
                </View>
              ) : null}
              {/* The name comes in once the pill is most of the way there. */}
              <Animated.View
                aria-hidden
                pointerEvents="none"
                onLayout={(e) => {
                  const w = e.nativeEvent.layout.width;
                  if (w > 0) setLabels((l) => (Math.abs(l[i] - w) < 0.5 ? l : l.map((x, j) => (j === i ? w : x))));
                }}
                style={{
                  position: 'absolute',
                  left: pad + TAB_ICON + LABEL_GAP,
                  top: 0,
                  height: TOUCH,
                  justifyContent: 'center',
                  opacity: v.on[i].interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0, 1] }),
                }}
              >
                <Text variant="small" weight="bold" tone="ink" numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontSize: 14, lineHeight: 22, ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as object) : null) }}>
                  {t.label}
                </Text>
              </Animated.View>
            </Pressable>
          </Animated.View>
        );
      })}
    </View>
  );
}

/** The bar with the inbox's unread count on แจ้งเตือน. */
export function TabBarWithCount() {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const notices = useNotices(me?.user.id);
  return <KruTabBar unread={notices.unread} />;
}
