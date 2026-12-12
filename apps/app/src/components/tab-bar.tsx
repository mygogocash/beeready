import { Link, usePathname } from 'expo-router';
import { Pressable, View } from 'react-native';

import { useStore } from '@/lib/store';

import { Icon, type IconName } from './icons';
import { Txt } from './lesson/txt';
import { T } from './ui';

const TABS: { href: '/' | '/practice' | '/ranking' | '/me'; label: string; icon: IconName; testID: string }[] = [
  { href: '/', label: 'เรียน', icon: 'path', testID: 'tab-learn' },
  { href: '/practice', label: 'ฝึก', icon: 'dumbbell', testID: 'tab-practice' },
  { href: '/ranking', label: 'อันดับ', icon: 'trophy', testID: 'tab-ranking' },
  { href: '/me', label: 'ฉัน', icon: 'user', testID: 'tab-me' },
];

/**
 * Bottom tab bar: เรียน · ฝึก · อันดับ · ฉัน. Centred and capped in width on tablet. The ฝึก tab
 * carries the number of mistakes due for review.
 */
export function TabBar() {
  const pathname = usePathname();
  const due = useStore((s) => s.summary.review.due);
  return (
    <View className="border-t border-ink-100 bg-white" accessibilityRole="tablist">
      <View className="mx-auto w-full max-w-[600px] flex-row">
        {TABS.map((t) => {
          const active = t.href === '/' ? pathname === '/' : pathname.startsWith(t.href);
          const color = active ? '#14224A' : '#687089';
          const badge = t.href === '/practice' && due > 0 ? (due > 99 ? '99+' : String(due)) : null;
          return (
            <Link key={t.href} href={t.href} asChild replace>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                aria-selected={active}
                testID={t.testID}
                accessibilityLabel={badge ? `${t.label} มีข้อที่ต้องทบทวน ${due} ข้อ` : undefined}
                className="flex-1 items-center gap-0.5 pb-2 pt-2"
              >
                <View className={`rounded-full px-4 py-1 ${active ? 'bg-honey-100' : ''}`}>
                  <Icon name={t.icon} size={22} color={color} />
                  {badge ? (
                    <View
                      testID="tab-practice-badge"
                      className="absolute -top-1 right-1 h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-bad-500 px-1"
                    >
                      <Txt className="text-[11px] font-bold leading-[14px] text-white">{badge}</Txt>
                    </View>
                  ) : null}
                </View>
                <T className={`text-xs ${active ? 'font-bold text-navy-800' : 'text-ink-500'}`}>{t.label}</T>
              </Pressable>
            </Link>
          );
        })}
      </View>
    </View>
  );
}
