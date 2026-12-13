import { type Avatar, trialPillText } from '@beeready/shared';
import { Link, router } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { T } from '@/components/ui';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { setKruMe, useKruMe } from '@/lib/kru-hooks';
import { hideToast, useKruToast } from '@/lib/kru-toast';

/**
 * Page frame of the ครูผู้ช่วย app: the real header (logo, trial pill, avatar menu) and the footer
 * on every page, one centred column. Deliberately plain: the approved visual style is mapped on
 * later, so layout and colours live here and in the few kru components only.
 */

export function AvatarBadge({ avatar, size = 36 }: { avatar: Avatar; size?: number }) {
  return (
    <View
      accessibilityLabel={`รูปโปรไฟล์ ${avatar.id}`}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: avatar.color }}
      className="items-center justify-center"
    >
      <T className="text-xs font-bold">{avatar.id.slice(0, 2).toUpperCase()}</T>
    </View>
  );
}

function Header({ auth }: { auth?: 'login' | 'register' }) {
  const me = useKruMe(auth ? { redirect: false, requireProfile: false } : undefined);
  const [open, setOpen] = useState(false);
  const pill = me ? trialPillText(me.trial) : null;
  const name = me?.profile?.nickname ?? me?.user.name ?? '';
  return (
    <View testID="kru-header" className="z-10 flex-row items-center justify-between py-4">
      <Link href="/kru" accessibilityRole="link">
        <T className="text-xl font-bold">BeeReady</T>
      </Link>
      {auth === 'login' ? (
        <View className="flex-row items-center gap-2">
          <T className="text-sm text-ink-500">ยังไม่มีบัญชี?</T>
          <Link href="/kru/register">
            <T className="text-sm font-bold underline">สมัครฟรี 7 วัน</T>
          </Link>
        </View>
      ) : auth === 'register' ? (
        <View className="flex-row items-center gap-2">
          <T className="text-sm text-ink-500">มีบัญชีแล้ว?</T>
          <Link href="/kru/login">
            <T className="text-sm font-bold underline">เข้าสู่ระบบ</T>
          </Link>
        </View>
      ) : me ? (
        <View className="flex-row items-center gap-3">
          {pill ? (
            <View testID="trial-pill" className="rounded-full border border-ink-300 px-3 py-1">
              <T className="text-sm">{pill}</T>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="เมนูบัญชี"
            onPress={() => setOpen((o) => !o)}
            className="flex-row items-center gap-2 rounded-full border border-ink-300 py-1 pl-1 pr-3"
          >
            {me.profile ? <AvatarBadge avatar={me.profile.avatar} size={28} /> : null}
            <T className="text-sm">{name} ▾</T>
          </Pressable>
          {open ? <AccountMenu name={me.profile?.fullName || name} provider={me.user.provider} onClose={() => setOpen(false)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const PROVIDER_TEXT = { email: 'อีเมล', line: 'LINE', google: 'Google' } as const;

function AccountMenu({ name, provider, onClose }: { name: string; provider: keyof typeof PROVIDER_TEXT | null; onClose: () => void }) {
  const [signOutFailed, setSignOutFailed] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const go = (href: string) => {
    onClose();
    router.push(href);
  };
  const items: [string, () => void][] = [
    ['โปรไฟล์ของฉัน', () => go('/kru/profile')],
    ['ประวัติการฝึก', () => go('/kru/history?part=a')],
    ['ช่วยเหลือ', () => go('/kru/faq')],
    [
      'ออกจากระบบ',
      async () => {
        if (signingOut) return;
        // Leave only once the server ended the session: on a shared device, a sign-out that never
        // arrived would leave the account open. The menu stays open to try again.
        setSigningOut(true);
        setSignOutFailed(null);
        try {
          await kruApi.signOut();
        } catch (e) {
          setSignOutFailed(errorMessage(e, 'ออกจากระบบไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง'));
          return;
        } finally {
          setSigningOut(false);
        }
        onClose();
        setKruMe(null);
        router.replace('/kru/login');
      },
    ],
  ];
  return (
    <View testID="account-menu" className="absolute right-0 top-12 w-64 rounded-2xl border border-ink-300 bg-white p-2">
      <View className="border-b border-ink-100 px-3 pb-2">
        <T className="font-bold">{name}</T>
        {provider ? <T className="text-xs text-ink-500">เข้าสู่ระบบด้วย {PROVIDER_TEXT[provider]}</T> : null}
      </View>
      {items.map(([label, onPress]) => (
        <Pressable key={label} accessibilityRole="menuitem" onPress={onPress} className="rounded-xl px-3 py-2 active:bg-navy-50">
          <T>{label}</T>
        </Pressable>
      ))}
      {signOutFailed ? (
        <T testID="signout-error" className="px-3 pb-2 text-sm text-bad-500">
          {signOutFailed}
        </T>
      ) : null}
    </View>
  );
}

function Footer() {
  return (
    <View testID="kru-footer" className="mt-16 gap-4 rounded-t-3xl bg-navy-900 p-6">
      <View className="flex-row flex-wrap items-center gap-4">
        <T className="text-lg font-bold text-white">BeeReady</T>
        <Link href="/kru/about">
          <T className="text-white underline">เกี่ยวกับเรา</T>
        </Link>
        <Link href="/kru/faq">
          <T className="text-white underline">คำถามที่พบบ่อย</T>
        </Link>
        <Link href="/kru/contact">
          <T className="text-white underline">ติดต่อเรา</T>
        </Link>
        <T className="text-white">แอดไลน์ @beeready</T>
      </View>
      <T className="text-white">เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว เรียน ฝึก และดูว่าต้องเน้นตรงไหน</T>
      <T className="text-xs text-white">© 2026 BeeReady</T>
    </View>
  );
}

/** The page's toast (lib/kru-toast): pinned to the bottom of the screen, above the content. */
function KruToast() {
  const t = useKruToast();
  if (!t) return null;
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 bottom-6 z-50 items-center px-4">
      <View
        key={t.id}
        testID="kru-toast"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className={`max-w-[560px] flex-row items-center gap-3 rounded-2xl px-5 py-3 shadow-lg ${t.tone === 'error' ? 'bg-bad-500' : 'bg-navy-900'}`}
      >
        <T className="flex-1 font-bold text-white">{t.text}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="ปิดข้อความ" onPress={hideToast} hitSlop={12}>
          <T className="text-lg font-bold text-white">×</T>
        </Pressable>
      </View>
    </View>
  );
}

export function KruPage({
  children,
  auth,
  testID,
  onScroll,
}: {
  children: ReactNode;
  /** Log-in and register pages: the header links to the other one instead of the account menu. */
  auth?: 'login' | 'register';
  testID?: string;
  onScroll?: (y: number, height: number) => void;
}) {
  // Pages read the query string (?id=) and the session, which the static HTML cannot know: render
  // the content after mount only, so hydration always matches the exported page.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <View className="flex-1 bg-white">
    <ScrollView
      testID={testID}
      className="flex-1 bg-white"
      contentContainerClassName="mx-auto w-full max-w-[1240px] px-4 md:px-10"
      scrollEventThrottle={200}
      onScroll={onScroll ? (e) => onScroll(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height) : undefined}
    >
      <Header auth={auth} />
      <View className="gap-6">{mounted ? children : null}</View>
      <Footer />
    </ScrollView>
    <KruToast />
    </View>
  );
}

/** A section heading with its tag look ("Parts", "Overall Lessons"). */
export function SectionTitle({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <View className="mt-6 flex-row flex-wrap items-end justify-between gap-2">
      <View className="gap-1">
        <T className="text-2xl font-bold">{title}</T>
        {sub ? <T className="text-sm text-ink-500">{sub}</T> : null}
      </View>
      {right}
    </View>
  );
}

export function BackLink({ href, label = 'กลับ' }: { href: string; label?: string }) {
  return (
    <Link href={href} className="self-start rounded-xl border border-ink-300 px-4 py-2">
      <T>← {label}</T>
    </Link>
  );
}

/** Shown instead of a lesson or set after the free trial ends. */
export function TrialGate() {
  return (
    <View testID="trial-gate" className="items-center gap-3 rounded-3xl border border-ink-300 p-8">
      <T className="text-xl font-bold">ทดลองใช้ฟรีครบ 7 วันแล้ว</T>
      <T className="text-center text-ink-700">เลือกแพ็กเกจเพื่อเรียนและฝึกต่อ ผลการฝึกและเฉลยที่ทำไว้ยังดูได้ตามเดิม</T>
      <Link href="/kru/profile" className="rounded-2xl bg-navy-800 px-5 py-3">
        <T className="font-bold text-white">ดูแพ็กเกจ</T>
      </Link>
    </View>
  );
}
