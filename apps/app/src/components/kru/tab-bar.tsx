import { type Href, router, usePathname } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import type { IconName } from '@/components/icons';
import { LockSheet } from '@/components/kru/lock-sheet';

/**
 * Bottom tab bar of the phone app (L, 2026-12-20): หน้าแรก, บันทึกไว้, ประวัติ, โปรไฟล์. Native
 * apps only: the website and the LINE mini app keep the header menu. `?tabs=1` (or localStorage
 * br-tabs = 1) shows it on the web, for design shots.
 */
const TABS: { href: Href; match: string[]; icon: IconName; label: string }[] = [
  { href: '/kru', match: ['/kru'], icon: 'home', label: 'หน้าแรก' },
  { href: '/kru/saved', match: ['/kru/saved'], icon: 'bookmark', label: 'บันทึกไว้' },
  { href: '/kru/history?part=a', match: ['/kru/history', '/kru/mistakes'], icon: 'clock', label: 'ประวัติ' },
  { href: '/kru/profile', match: ['/kru/profile'], icon: 'user', label: 'โปรไฟล์' },
];

export const TAB_BAR_HEIGHT = 64;

export function showTabBar(): boolean {
  if (Platform.OS !== 'web') return true;
  try {
    return typeof window !== 'undefined' && (new URLSearchParams(window.location.search).get('tabs') === '1' || window.localStorage.getItem('br-tabs') === '1');
  } catch {
    return false;
  }
}

/**
 * `guest` (signed out, guest mode): the same bar; หน้าแรก works, the other tabs need an account and
 * open the sign-up sheet that names the tab and returns there after sign-up.
 */
export function KruTabBar({ guest = false }: { guest?: boolean }) {
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const [locked, setLocked] = useState<(typeof TABS)[number] | null>(null);
  return (
    <>
      <View
        testID="kru-tab-bar"
        accessibilityRole="tablist"
        style={{ paddingBottom: Math.max(insets.bottom, 8), boxShadow: '0px -3px 0px 0px rgba(43,26,16,0.06)' }}
        className="absolute bottom-0 left-0 right-0 flex-row border-t-[1.5px] border-cocoa-900 bg-white px-2 pt-2"
      >
        {TABS.map((t) => {
          const on = t.match.includes(path);
          return (
            <Pressable
              key={t.label}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={t.label}
              onPress={() => (on ? undefined : guest && t.icon !== 'home' ? setLocked(t) : router.navigate(t.href))}
              testID={`tab-${t.icon}`}
              className="h-12 flex-1 items-center justify-center gap-0.5 active:scale-95"
            >
              <View className={`h-7 w-12 items-center justify-center rounded-full ${on ? 'bg-hive-500' : ''}`}>
                <Icon name={t.icon} size={20} color="#2B1A10" filled={on && t.icon === 'bookmark'} />
              </View>
              <Text variant="caption" weight={on ? 'bold' : 'regular'} tone={on ? 'ink' : 'muted'}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {guest ? (
        <LockSheet
          visible={!!locked}
          onClose={() => setLocked(null)}
          kicker="สำหรับสมาชิก"
          title={locked?.label ?? ''}
          returnTo={locked ? String(locked.href) : undefined}
        />
      ) : null}
    </>
  );
}
