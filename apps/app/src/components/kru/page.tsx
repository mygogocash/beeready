import { type Avatar, bangkokDay, copyrightLine, formatThaiDate, trialPillText } from '@beeready/shared';
import { type Href, router, useGlobalSearchParams, usePathname } from 'expo-router';
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, type ScrollViewInstance, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AvatarButton,
  AvatarCircle,
  BackButton,
  Button,
  Byline,
  Card,
  FooterBar,
  HeaderBar,
  MenuPanel,
  NoticePopup,
  NoticeToast,
  PAGE_COLUMN,
  Popup,
  Reveal,
  SectionHeading,
  SlideUp,
  Sticker,
  Text,
  ToastView,
  TrialPill,
} from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { TAB_BAR_GAP, TAB_BAR_HEIGHT, showTabBar } from '@/components/kru/tab-bar';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { openCookieSettings } from '@/lib/cookie-card';
import { openLineOa } from '@/lib/support';
import { clearKruSessionEvicted, refreshKruMe, useKruMe, useKruMeFailed, useKruSessionEvicted } from '@/lib/kru-hooks';
import { useNotices } from '@/lib/kru-notices';
import { hideToast, useKruToast } from '@/lib/kru-toast';
import { unregisterPushToken, usePushRouting } from '@/lib/push';
import { signOutKru } from '@/lib/sign-out';
import { useMaxDevices } from '@/lib/max-devices';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { isTabPage } from '@/lib/tab-layout';
import { useTrialDays } from '@/lib/trial-days';

/**
 * Page frame of the ครูผู้ช่วย app: the real header (logo, trial pill, avatar menu) and the footer
 * on every page, one centred column (1120 at desktop). Built from the UI kit (components/bee).
 */

export function AvatarBadge({ avatar, size = 36 }: { avatar: Avatar; size?: number }) {
  return <AvatarCircle id={avatar.id} bg={avatar.color} size={size} />;
}

/** Paid header pill (approved): "⭐ รายปี ถึง 19 ธ.ค. 70". */
function paidPill(me: { trial: { state: string }; passUntil?: number | null; passPlan?: 'month' | 'year' | null }): string | null {
  if (me.trial.state !== 'paid' || !me.passUntil || !me.passPlan) return null;
  return `⭐ ${me.passPlan === 'year' ? 'รายปี' : 'รายเดือน'} ถึง ${formatThaiDate(bangkokDay(me.passUntil)).replace(/\d\d(\d\d)$/, '$1')}`;
}

/** Phone-size website (L, 2026-12-21): a smaller logo, so the bell fits beside the avatar. After mount only (hydration). */
function useNarrowWeb(): boolean {
  const width = useWindowDimensions().width;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return Platform.OS === 'web' && mounted && width < 768;
}

/** The website's bell (header, beside the avatar): opens the inbox; the honey count = unread. */
function BellButton({ unread }: { unread: number }) {
  return (
    <Pressable
      testID="header-bell"
      accessibilityRole="link"
      accessibilityLabel={unread > 0 ? `การแจ้งเตือน ${unread} รายการใหม่` : 'การแจ้งเตือน'}
      onPress={() => router.push('/kru/notifications')}
      className="h-11 w-11 items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-white active:bg-hive-200"
    >
      <Icon name="bell" size={20} color="#2B1A10" />
      {unread > 0 ? (
        <View pointerEvents="none" className="absolute -right-2 -top-1.5 h-[22px] min-w-[22px] items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-hive-500 px-1">
          <Text variant="caption" weight="bold" style={{ fontSize: 12, lineHeight: 16 }}>
            {unread > 99 ? '99+' : String(unread)}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Header({ auth, tabs }: { auth?: 'login' | 'register' | 'public'; tabs?: boolean }) {
  const trialDays = useTrialDays();
  const me = useKruMe(auth ? { redirect: false, requireProfile: false, enabled: auth !== 'login' } : undefined);
  const [open, setOpen] = useState(false);
  const narrow = useNarrowWeb();
  // The app and the LINE mini app have the แจ้งเตือน tab instead of the bell.
  const bell = !!me?.profile && !tabs && Platform.OS === 'web';
  const notices = useNotices(bell ? me.user.id : null);
  usePushRouting(me?.user.id);
  const pill = me ? paidPill(me) ?? trialPillText(me.trial) : null;
  const name = me?.profile?.nickname ?? me?.user.name ?? '';
  const toLanding = Platform.OS === 'web' && !me;
  return (
    <HeaderBar
      homeHref={toLanding ? '/' : '/kru'}
      fullReload={toLanding}
      logoSize={narrow ? 48 : undefined}
      right={
        auth === 'login' ? (
          <>
            <Text variant="small" tone="muted" className="hidden md:flex">
              ยังไม่มีบัญชี?
            </Text>
            <Button href="/register" variant="honey" size="sm" label={`สมัครฟรี ${trialDays} วัน`} />
          </>
        ) : auth === 'register' && !me ? (
          <>
            <Text variant="small" tone="muted" className="hidden md:flex">
              มีบัญชีแล้ว?
            </Text>
            <Button href="/login" variant="outline" size="sm" label="เข้าสู่ระบบ" />
          </>
        ) : auth === 'public' && !me ? (
          <Button href="/login" variant="outline" size="sm" label="เข้าสู่ระบบ" />
        ) : me ? (
          <View className="flex-row items-center gap-2 md:gap-3">
            {pill ? (
              <View className="hidden md:flex">
                <TrialPill text={pill} testID="trial-pill" />
              </View>
            ) : null}
            {bell ? <BellButton unread={notices.unread} /> : null}
            <View>
              <AvatarButton avatar={<AvatarBadge avatar={me.profile?.avatar ?? { id: 'bee', color: '#F6B23E' }} size={34} />} name={name} open={open} onPress={() => setOpen((o) => !o)} />
              {open && Platform.OS === 'web' ? (
                <>
                  <AccountMenu name={me.profile?.username || me.profile?.nickname || name} provider={me.user.provider} trial={pill} onClose={() => setOpen(false)} />
                  <MenuDismiss onClose={() => setOpen(false)} />
                </>
              ) : null}
              {open && Platform.OS !== 'web' ? (
                <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
                  <Pressable accessibilityLabel="ปิดเมนู" onPress={() => setOpen(false)} style={{ flex: 1 }}>
                    <SafeAreaView edges={['top', 'right']} style={{ flex: 1 }}>
                      <View className="mx-4 pt-14" style={{ position: 'relative' }}>
                        <AccountMenu name={me.profile?.username || me.profile?.nickname || name} provider={me.user.provider} trial={pill} onClose={() => setOpen(false)} />
                      </View>
                    </SafeAreaView>
                  </Pressable>
                </Modal>
              ) : null}
            </View>
          </View>
        ) : null
      }
    />
  );
}

/** Closes the open account menu on Escape or on a tap anywhere outside it. */
function MenuDismiss({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener?.('keydown', onKey);
  }, [onClose]);
  // A clear layer under the menu (fixed to the screen on web): a tap on it closes the menu.
  return <Pressable accessible={false} onPress={onClose} style={{ position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 }} />;
}

const PROVIDER_TEXT = { email: 'อีเมล', line: 'LINE', google: 'Google', phone: 'เบอร์โทรศัพท์', apple: 'Apple' } as const;

function AccountMenu({ name, provider, trial, onClose }: { name: string; provider: keyof typeof PROVIDER_TEXT | null; trial: string | null; onClose: () => void }) {
  const [signOutFailed, setSignOutFailed] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const go = (href: Href) => {
    onClose();
    router.push(href);
  };
  const signOut = async () => {
    if (signingOut) return;
    // Leave only once the server ended the session: on a shared device, a sign-out that never
    // arrived would leave the account open. The menu stays open to try again.
    setSigningOut(true);
    setSignOutFailed(null);
    try {
      await unregisterPushToken();
      await kruApi.signOut();
    } catch (e) {
      setSignOutFailed(errorMessage(e, 'ออกจากระบบไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง'));
      return;
    } finally {
      setSigningOut(false);
    }
    onClose();
    signOutKru({ skipPush: true });
    router.replace('/login');
  };
  return (
    <MenuPanel
      title={name}
      subtitle={provider ? `เข้าสู่ระบบด้วย ${PROVIDER_TEXT[provider]}` : undefined}
      // Phones have no room for the trial pill in the header: it shows here instead.
      note={trial ?? undefined}
      items={[
        { label: 'โปรไฟล์ของฉัน', onPress: () => go('/kru/profile') },
        { label: 'ประวัติการฝึก', onPress: () => go('/kru/history?part=a') },
        { label: 'บันทึกไว้', onPress: () => go('/kru/saved') },
        { label: 'ช่วยเหลือ', onPress: () => go('/faq') },
        { label: 'ทักไลน์ทีมงาน', onPress: () => { onClose(); openLineOa(); } },
        { label: 'ออกจากระบบ', onPress: () => void signOut() },
      ]}
      footer={
        signOutFailed ? (
          <Text testID="signout-error" variant="small" tone="danger" className="px-3 pb-2">
            {signOutFailed}
          </Text>
        ) : null
      }
    />
  );
}

/** Where the page has no footer (the LINE mini app): the way back to the cookie choice, small and quiet. */
function CookieLink() {
  return (
    <Pressable accessibilityRole="button" onPress={openCookieSettings} testID="cookie-link" className="min-h-[44px] justify-center px-3">
      <Text variant="caption" tone="muted" className="underline">
        ตั้งค่าคุกกี้
      </Text>
    </Pressable>
  );
}

function Footer({ auth }: { auth?: 'login' | 'register' | 'public' }) {
  const me = useKruMe({ redirect: false, requireProfile: false, enabled: auth !== 'login' });
  const toLanding = Platform.OS === 'web' && !me;
  return (
    <FooterBar
      homeHref={toLanding ? '/' : '/kru'}
      fullReload={toLanding}
      links={[
        { label: 'เกี่ยวกับเรา', href: '/about' },
        { label: 'คำถามที่พบบ่อย', href: '/faq' },
        { label: 'ติดต่อเรา', href: '/contact' },
        { label: 'นโยบายความเป็นส่วนตัว', href: '/kru/privacy' },
        { label: 'เงื่อนไขการใช้งาน', href: '/kru/terms' },
      ]}
      onCookies={Platform.OS === 'web' ? openCookieSettings : undefined}
      tagline="เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว เรียน ฝึก และดูว่าต้องเน้นตรงไหน"
      copyright={copyrightLine()}
    />
  );
}

/** The page's toast (lib/kru-toast): pinned to the top of the screen, above the content. */
function KruToast({ top = 0 }: { top?: number }) {
  const t = useKruToast();
  if (!t) return null;
  if (t.tone === 'done')
    return (
      // Top of the screen; on phones under the header, so its button stays tappable.
      <View pointerEvents="box-none" style={{ position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute', marginTop: top } as object} className="inset-x-0 top-[88px] z-50 items-center px-3 md:top-4">
        <SlideUp key={t.id}>
          <NoticeToast title={t.text} line={t.line} />
        </SlideUp>
      </View>
    );
  return (
    // Top of the screen like the done toast (L's toast rule), clear of the cookie banner at the bottom.
    <View pointerEvents="box-none" style={{ position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute', marginTop: top } as object} className="inset-x-0 top-[88px] z-50 items-center px-4 md:top-4">
      <SlideUp key={t.id}>
        <ToastView text={t.text} tone={t.tone === 'error' ? 'error' : 'info'} onClose={hideToast} />
      </SlideUp>
    </View>
  );
}

/**
 * The page's blocks, with fragments opened up, so each block keeps the page's gap. Each block is
 * keyed by where it stands in the page's source (Children.toArray keys, prefixed by the fragment's),
 * not by its count from the top: a block appearing above another (e.g. analysis loaded) never
 * remounts the ones below it (an open calendar editor keeps its draft).
 */
function blocks(children: ReactNode, prefix = ''): { key: string; node: ReactNode }[] {
  return Children.toArray(children).flatMap((c, i) => {
    const key = `${prefix}${isValidElement(c) && c.key != null ? String(c.key) : i}`;
    return isValidElement(c) && c.type === Fragment ? blocks((c as ReactElement<{ children?: ReactNode }>).props.children, `${key}/`) : [{ key, node: c }];
  });
}

export function KruPage({
  children,
  auth,
  ssr = false,
  testID,
  onScroll,
  noByline = false,
  pinned,
}: {
  children: ReactNode;
  /**
   * Log-in and register pages: the header links to the other one instead of the account menu.
   * 'public' (privacy, terms): open without signing in; the account menu when signed in.
   */
  auth?: 'login' | 'register' | 'public';
  /** Render children immediately during static SSR & initial hydration (zero CLS, instant LCP). */
  ssr?: boolean;
  testID?: string;
  onScroll?: (y: number, height: number) => void;
  /** Phone app: leave out the maker's line (a test in progress, or a page that places it itself). */
  noByline?: boolean;
  /** Phone app: stays at the top of the screen while the page scrolls (the web uses position: sticky instead). */
  pinned?: ReactNode;
}) {
  // Pages read the query string (?id=) and the session, which the static HTML cannot know: render
  // the content after mount only unless `ssr` is explicitly enabled for static-safe public pages.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Phone app: signed-in pages leave room for the bottom tab bar, which app/kru/_layout.tsx draws above the page stack.
  const tabs = mounted && auth === undefined && showTabBar();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  // A step or lesson that swaps content on the same screen (register step 1 -> 2, ?id= changes) must open at the top,
  // not at the old scroll offset.
  const scroller = useRef<ScrollViewInstance>(null);
  const where = `${path}?${JSON.stringify(useGlobalSearchParams())}`;
  useEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [where]);
  const page = (
    <View className="flex-1 bg-white">
      {pinned ? <View style={{ paddingTop: insets.top }}>{pinned}</View> : null}
      <ScrollView
        ref={scroller}
        testID={testID}
        // iPhone: the keyboard must not cover the field being typed in, and a tap on a button while it is open must
        // press the button instead of only closing the keyboard.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1 bg-white"
        // No white band past the footer when the page is pulled at its end (L, 2026-12-21); native shows cocoa there.
        style={Platform.OS === 'web' ? ({ overscrollBehaviorY: 'none' } as object) : undefined}
        contentContainerClassName={PAGE_COLUMN}
        // Native: the page runs under the status bar (L, 2026-12-21: "content fill up all the way up"); the header starts below it.
        contentContainerStyle={{
          ...(Platform.OS === 'web' ? null : { paddingTop: pinned ? 0 : insets.top }),
          ...(tabs ? { flexGrow: 1, paddingBottom: TAB_BAR_HEIGHT + Math.max(insets.bottom, TAB_BAR_GAP) + 24 } : null),
        }}
        scrollEventThrottle={200}
        onScroll={(e) => {
          onScroll?.(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height);
        }}
      >
        <Header auth={auth} tabs={tabs} />
        {mounted && auth === undefined ? <MeRetry /> : null}
        {/* Blocks fade up into place top to bottom when the page opens (off with reduced motion and SSR pages). */}
        <View className="gap-6 pt-4 md:gap-8 md:pt-8">
          {ssr
            ? children
            : mounted
              ? blocks(children).map(({ key, node: c }, i) =>
                  // A popup is a layer, not a block: leave it unwrapped so it adds no gap.
                  isValidElement(c) && c.type === Popup ? (
                    <Fragment key={key}>{c}</Fragment>
                  ) : (
                    <Reveal key={key} index={i} quick={tabs && isTabPage(path)}>
                      {c}
                    </Reveal>
                  ),
                )
              : null}
        </View>
        {/* The phone app has the tab bar only (L, 2026-12-21: "why 2 nav bars"): no web footer there. */}
        {!tabs ? <Footer auth={auth} /> : noByline ? null : <View className="mt-auto items-center pt-10"><Byline />{Platform.OS === 'web' ? <CookieLink /> : null}</View>}
      </ScrollView>
      <KruToast top={Platform.OS === 'web' ? 0 : insets.top} />
      {mounted && auth !== 'login' && auth !== 'register' ? <SessionEvictedPopup /> : null}
      {mounted && auth === undefined ? <TrialEndedPopup /> : null}
    </View>
  );
  if (Platform.OS === 'web') return page;
  return (
    <SafeAreaView edges={['left', 'right']} className="flex-1 bg-white">
      {page}
    </SafeAreaView>
  );
}

/** Shown when any /api/kru/* call fails with 401 session_evicted (#50): the approved signed-out popup. */
const LOCK_SEEN = 'bee-trial-ended-seen';
const NO_LOCK = ['/kru/plans', '/kru/checkout', '/kru/profile', '/kru/receipt'];

/** Approved lock popup: once per visit after the free trial ends, never on the pay pages. */
function TrialEndedPopup() {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const path = usePathname();
  const trialDays = useTrialDays();
  const [seen, setSeen] = useState(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(LOCK_SEEN) === '1';
    } catch {
      return false;
    }
  });
  const close = () => {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(LOCK_SEEN, '1');
    } catch {
      // ignore storage errors in private mode
    }
    setSeen(true);
  };
  const show = !!me && me.trial.state === 'expired' && !me.trial.choosingPlan && !seen && !NO_LOCK.includes(path);
  return (
    <NoticePopup
      visible={show}
      onClose={close}
      sticker="bee-point"
      title={`ทดลองฟรีครบ ${trialDays} วันแล้ว`}
      line="ความคืบหน้าและโน้ตยังอยู่ครบ"
      action={{ label: isNativeCompanionMode() ? 'ตรวจสอบสิทธิ์การใช้งาน' : 'ดูแพ็กเกจ', onPress: () => { close(); router.push('/kru/plans'); }, testID: 'trial-ended-plans' }}
      secondary={{ label: 'ไว้ทีหลัง', onPress: close, testID: 'trial-ended-later' }}
      testID="trial-ended-popup"
    />
  );
}

function SessionEvictedPopup() {
  const evicted = useKruSessionEvicted();
  const devices = useMaxDevices();
  const goLogin = () => {
    clearKruSessionEvicted();
    router.replace('/login');
  };
  return (
    <NoticePopup
      visible={evicted}
      sticker="bee-goodbye"
      title="คุณถูกออกจากระบบ"
      line={`ใช้ได้พร้อมกัน ${devices} เครื่อง`}
      action={{ label: 'เข้าสู่ระบบอีกครั้ง', onPress: goLogin, testID: 'session-evicted-login' }}
      testID="session-evicted-popup"
    />
  );
}

/**
 * Loading the learner failed (offline, a server error, not a sign-in problem): say so with a retry,
 * so a page waiting on the learner never stays on "Loading" (it also retries when back online).
 */
function MeRetry() {
  const failed = useKruMeFailed();
  const [busy, setBusy] = useState(false);
  if (!failed) return null;
  return (
    <Card testID="kru-me-failed" tone="cream" size="box" outline={false} className="flex-row flex-wrap items-center gap-3" accessibilityRole="alert">
      <Text variant="small" tone="danger" className="flex-1">
        โหลดข้อมูลบัญชีไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง
      </Text>
      <Button
        variant="outline"
        size="sm"
        label="ลองอีกครั้ง"
        busy={busy}
        onPress={() => {
          setBusy(true);
          void refreshKruMe()
            .catch(() => undefined)
            .finally(() => setBusy(false));
        }}
      />
    </Card>
  );
}

/** A section heading with its highlight tag ("Parts", "Overall Lessons"). */
export function SectionTitle({ title, sub, right, testID, tight }: { title: string; sub?: string; right?: ReactNode; testID?: string; tight?: boolean }) {
  return <SectionHeading title={title} sub={sub} right={right} testID={testID} tight={tight} />;
}

export function BackLink({ href, label = 'กลับ' }: { href: Href; label?: string }) {
  return <BackButton href={href} label={label} />;
}

/**
 * Shown instead of a lesson or set after the free trial ends; with `paidPart`, instead of ภาค ข
 * content, which only paid plans open (the trial and the launch promo cover ภาค ก and ค).
 */
export function TrialGate({ paidPart = false }: { paidPart?: boolean } = {}) {
  const trialDays = useTrialDays();
  const me = useKruMe({ redirect: false, requireProfile: false });
  const choosing = !!me?.trial.choosingPlan;
  if (paidPart && !choosing) {
    return (
      <Card testID="part-b-gate" tone="cream" size="panel" className="items-center gap-4">
        <Sticker name="state-lock" size={104} />
        <Text variant="h3" className="text-center">ภาค ข. พร้อมให้ฝึกเมื่อเลือกแพ็กเกจ</Text>
        <Text className="max-w-[520px] text-center">
          {isNativeCompanionMode()
            ? 'ตรวจสอบสิทธิ์การใช้งาน แล้วฝึกวิชาเอก การสอน และกฎหมายได้ครบทุกชุด ส่วน ภาค ก. ยังฝึกได้ตามปกติ'
            : 'ฝึกวิชาเอก การสอน และกฎหมายได้ครบทุกชุด ส่วน ภาค ก. ยังฝึกได้ตามปกติ'}
        </Text>
        <Button href="/kru/plans" label={isNativeCompanionMode() ? 'ตรวจสอบสิทธิ์การใช้งาน' : 'ดูแพ็กเกจ'} className="self-center" testID="part-b-gate-plans" />
      </Card>
    );
  }
  return (
    <Card testID="trial-gate" tone="cream" size="panel" className="items-center gap-4">
      <Sticker name="state-lock" size={104} />
      <Text variant="h3" className="text-center">
        {choosing ? 'เลือกแพ็กเกจเพื่อเริ่มเรียน' : `ทดลองใช้ฟรีครบ ${trialDays} วันแล้ว`}
      </Text>
      <Text className="max-w-[520px] text-center">
        {isNativeCompanionMode()
          ? 'ตรวจสอบสิทธิ์การใช้งานของคุณเพื่อเรียนและฝึกต่อ ผลการฝึกและเฉลยที่ทำไว้ยังดูได้ตามเดิม'
          : 'เลือกแพ็กเกจเพื่อเรียนและฝึกต่อ ผลการฝึกและเฉลยที่ทำไว้ยังดูได้ตามเดิม'}
      </Text>
      <Button href="/kru/plans" label={isNativeCompanionMode() ? 'ตรวจสอบสิทธิ์การใช้งาน' : 'ดูแพ็กเกจ'} className="self-center" testID="trial-gate-plans" />
    </Card>
  );
}
