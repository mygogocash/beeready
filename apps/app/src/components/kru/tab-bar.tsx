import { type Href, router, usePathname } from 'expo-router';
import { LayoutAnimation, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Pop, Text, useReducedMotion, webTransition } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import type { IconName } from '@/components/icons';
import { isLikelyLiffClient } from '@/lib/liff-client-detect';

/**
 * Bottom tab bar of the phone app (L, 2026-12-20): หน้าแรก, บันทึกไว้, แจ้งเตือน, โปรไฟล์. The
 * phone apps and the LINE mini app (L, 2026-12-21: "when we launch LINE mini app version I want
 * app version there"); the website keeps the header menu and a bell. `?tabs=1` (or localStorage
 * br-tabs = 1) shows it on the web, for design shots.
 *
 * แจ้งเตือน replaced ประวัติ (L, 2026-12-21): history stays in the account menu (ประวัติการฝึก).
 *
 * Look B (L, 2026-12-21): a floating cocoa capsule. The open tab is a pale blue pill with its icon and
 * name; the others show a cream icon only. Icons picked by L: arched house, heart, calendar with a
 * check, person.
 */
const TABS: { href: Href; match: string[]; icon: IconName; label: string }[] = [
  { href: '/kru', match: ['/kru'], icon: 'home-arch', label: 'หน้าแรก' },
  { href: '/kru/saved', match: ['/kru/saved'], icon: 'heart', label: 'บันทึกไว้' },
  { href: '/kru/notifications', match: ['/kru/notifications', '/kru/notification-settings'], icon: 'bell', label: 'แจ้งเตือน' },
  { href: '/kru/profile', match: ['/kru/profile'], icon: 'user', label: 'โปรไฟล์' },
];

export const TAB_BAR_HEIGHT = 64;
/** Space under the capsule when the phone has no home indicator. */
export const TAB_BAR_GAP = 12;
const CREAM = '#FFF1D0';
const PICKED = '#D6EFFC';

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
  return (
    <View
      testID="kru-tab-bar"
      accessibilityRole="tablist"
      style={{ bottom: Math.max(insets.bottom, TAB_BAR_GAP), height: TAB_BAR_HEIGHT, backgroundColor: '#4A2C1C', boxShadow: '0px 6px 16px 0px rgba(43,26,16,0.25)' }}
      className="absolute left-5 right-5 flex-row items-center justify-between rounded-full px-2.5"
    >
      {TABS.map((t) => {
        const on = t.match.includes(path);
        return (
          <Pressable
            key={t.label}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.icon === 'bell' && unread > 0 ? `${t.label} ${unread} รายการใหม่` : t.label}
            onPress={() => {
              if (on) return;
              // The pill slides over to the new tab (native); the web eases its colour.
              if (Platform.OS !== 'web' && !reduced) LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
              router.navigate(t.href);
            }}
            testID={`tab-${t.icon}`}
            style={webTransition('transform', 150)}
            className="h-12 min-w-[56px] items-center justify-center active:scale-90"
          >
            <Pop trigger={on}>
              <View
                style={{ backgroundColor: on ? PICKED : 'transparent', ...webTransition('background-color, padding', 220) }}
                className={`h-11 flex-row items-center justify-center gap-1.5 rounded-full ${on ? 'px-3.5' : 'px-0'}`}
              >
                <View>
                  <Icon name={t.icon} size={22} color={on ? '#2B1A10' : CREAM} />
                  {t.icon === 'bell' && unread > 0 ? (
                    <View testID="tab-bell-count" pointerEvents="none" className="absolute -right-2.5 -top-2 h-[18px] min-w-[18px] items-center justify-center rounded-full bg-hive-500 px-1">
                      <Text variant="caption" weight="bold" tone="ink" style={{ fontSize: 11, lineHeight: 14 }}>
                        {unread > 99 ? '99+' : String(unread)}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {on ? (
                  <Text variant="small" weight="bold" tone="ink">
                    {t.label}
                  </Text>
                ) : null}
              </View>
            </Pop>
          </Pressable>
        );
      })}
    </View>
  );
}
