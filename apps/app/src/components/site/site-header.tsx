import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Bee } from '../mascot';
import { T } from '../ui';
import { LinkButton } from './link-button';
import { useStore } from '@/lib/store';

/**
 * Top bar of the public pages: the logo (home), FAQ and contact links (tablet and up), and the one
 * call to action. Someone who already uses BeeReady (an onboarding profile on this device) gets
 * "ไปหน้าเรียน" instead of "เริ่มฝึกฟรี"; the static HTML always has the first-visit version.
 */
export function SiteHeader() {
  const returning = useStore((s) => s.hydrated && !!s.profile);
  return (
    <View role="banner" className="border-b border-ink-100 bg-cream">
      <View className="mx-auto w-full max-w-[1100px] flex-row items-center gap-3 px-4 py-2">
        <Link href="/" asChild>
          <Pressable testID="site-logo" accessibilityLabel="BeeReady หน้าแรก" className="flex-row items-center gap-2 rounded-xl py-1 pr-2">
            <Bee mood="happy" size={36} />
            <T className="text-lg font-bold text-navy-900">BeeReady</T>
          </Pressable>
        </Link>
        <View role="navigation" aria-label="เมนูหลัก" className="flex-1 flex-row items-center justify-end gap-1">
          <NavLink href="/faq" label="คำถามที่พบบ่อย" />
          <NavLink href="/contact" label="ติดต่อเรา" />
          <LinkButton
            testID="header-cta"
            href={returning ? '/home' : '/welcome'}
            label={returning ? 'ไปหน้าเรียน' : 'เริ่มฝึกฟรี'}
            variant="honey"
            size="sm"
            className="ml-1"
          />
        </View>
      </View>
    </View>
  );
}

function NavLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} asChild>
      <Pressable className="hidden rounded-xl px-3 py-2 hover:bg-honey-50 md:flex">
        <T className="text-sm font-bold text-navy-700">{label}</T>
      </Pressable>
    </Link>
  );
}
