import { router, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Modal, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { pick } from '@/components/bee/pick';
import { Text } from '@/components/bee/text';
import { TAB_BAR_GAP, TAB_BAR_HEIGHT, showTabBar } from '@/components/kru/tab-bar';
import { setConsent, useConsent } from '@/lib/consent';

const BEE_WAVE_SRC = pick(
  require('../../assets/kru/stickers/bee-wave.svg'),
  require('../../assets/kru/stickers/bee-wave.webp'),
);
const BEE_THUMBS_UP_SRC = pick(
  require('../../assets/kru/stickers/bee-thumbs-up.svg'),
  require('../../assets/kru/stickers/bee-thumbs-up.webp'),
);

function BeeWaveSticker({ size }: { size: number }) {
  return (
    <View style={{ width: size, height: size, maxWidth: '100%' }}>
      <Image
        source={BEE_WAVE_SRC}
        accessibilityElementsHidden
        importantForAccessibility="no"
        alt=""
        resizeMode="contain"
        style={{ width: '100%', height: '100%' }}
      />
    </View>
  );
}

function CookieSavedToast() {
  return (
    <View
      testID="cookie-toast"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ boxShadow: '0 18px 34px -12px rgba(40,22,12,.45)' } as object}
      className="max-w-full flex-row items-center gap-3 rounded-[32px] border-[1.5px] border-[#2a160b] bg-cocoa-900 px-3.5 py-3 md:gap-4 md:px-[22px] md:py-3.5"
    >
      <Image
        source={BEE_THUMBS_UP_SRC}
        accessibilityElementsHidden
        importantForAccessibility="no"
        alt=""
        resizeMode="contain"
        style={{ width: 44, height: 44 }}
      />
      <View className="flex-shrink">
        <Text variant="h4" tone="white">
          บันทึกแล้ว
        </Text>
        <Text variant="small" tone="white">
          เปลี่ยนได้ที่ปุ่มคุกกี้มุมซ้ายล่าง
        </Text>
      </View>
    </View>
  );
}

/**
 * Cookie consent, the approved design (L, 2026-12-19): cocoa, at the bottom. Desktop is bar A
 * (bee, text, ตั้งค่า / ไม่ยอมรับ / ยอมรับทั้งหมด); phones get card B. After a choice: the cocoa
 * toast and a "คุกกี้" chip bottom-left to change it. Web only; the choice stays in this browser.
 *
 * Shown on the kru pages and the free exam only: the ก.พ. app has its own ConsentBanner. Both write
 * the same PDPA choice (lib/consent), so analytics follows whichever banner was answered, and a
 * choice made on one never brings the other back.
 */
const KEY = 'bee-cookie-consent';
type Choice = { necessary: true; analytics: boolean; marketing: boolean; at: number };

function readChoice(): Choice | null {
  if (Platform.OS !== 'web') return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Choice) : null;
  } catch {
    return null;
  }
}

function saveChoice(c: Omit<Choice, 'necessary' | 'at'>) {
  if (Platform.OS !== 'web') return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ necessary: true, ...c, at: Date.now() }));
  } catch {
    // Private mode: the banner shows again next visit.
  }
}

/**
 * L (2026-12-20): the bar keeps its cocoa colour, but turns white (with a short colour transition) while it sits over
 * a dark band, such as the cocoa footer with its links, so it never melts into it. Same on phone, iPad and desktop.
 * We look at what is painted behind the bar's middle line and check whether it is dark.
 */
function bgBehind(el: Element | null, skip: Element): string | null {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (n === skip || skip.contains(n)) return null;
    const c = getComputedStyle(n).backgroundColor;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) continue;
    const [r, g, b, a = '1'] = m[1]!.split(',').map((x) => x.trim());
    if (Number(a) < 0.5) continue;
    return `${r},${g},${b}`;
  }
  return '255,255,255';
}
function isDark(rgb: string) {
  const [r, g, b] = rgb.split(',').map(Number) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
}
export function useOverDark(testID: string, active: boolean) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const bar = document.querySelector(`[data-testid="${testID}"]`);
      if (!bar) return;
      const r = bar.getBoundingClientRect();
      const y = r.top + r.height / 2;
      let hits = 0;
      for (const x of [r.left + 8, r.left + r.width / 2, r.right - 8]) {
        const under = document.elementsFromPoint(x, y).find((e) => e !== bar && !bar.contains(e)) ?? null;
        const bg = bgBehind(under, bar);
        if (bg && isDark(bg)) hits += 1;
      }
      setDark(hits >= 2);
    };
    const queue = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    queue();
    window.addEventListener('scroll', queue, { passive: true, capture: true });
    window.addEventListener('resize', queue);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(queue) : null;
    if (ro && document.body) ro.observe(document.body);
    const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(queue, { threshold: [0, 0.25, 0.5, 0.75, 1] }) : null;
    if (io) {
      for (const el of document.querySelectorAll('footer, [data-testid="kru-footer"]')) io.observe(el);
    }
    return () => {
      window.removeEventListener('scroll', queue, { capture: true });
      window.removeEventListener('resize', queue);
      ro?.disconnect();
      io?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [testID, active]);
  return dark;
}
const FADE_CSS = '[data-testid="cookie-banner"],[data-testid="cookie-banner"] *{transition:background-color .35s ease,border-color .35s ease,color .35s ease}';

const COCOA = '#4A2C1C';
const HONEY = '#FFD24D';
const SHADOW = { boxShadow: '0 18px 34px -12px rgba(40,22,12,.45)' } as object;

function Btn({ label, kind, onPress, dark, testID }: { label: string; kind: 'fill' | 'line' | 'ghost'; onPress: () => void; dark?: boolean; testID?: string }) {
  const narrow = useWindowDimensions().width < 700;
  const box =
    kind === 'fill'
      ? { backgroundColor: dark ? HONEY : COCOA, borderColor: dark ? HONEY : COCOA }
      : kind === 'line'
        ? { backgroundColor: dark ? 'transparent' : '#fff', borderColor: dark ? '#fff' : COCOA }
        : { backgroundColor: 'transparent', borderColor: 'transparent' };
  const ink = kind === 'fill' ? (dark ? COCOA : '#fff') : dark ? '#fff' : COCOA;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={[box, { borderWidth: 1.5, borderRadius: 999, minHeight: 40, paddingHorizontal: kind === 'ghost' ? 10 : narrow ? 8 : 18, alignItems: 'center', justifyContent: 'center' }]}
    >
      <Text weight="bold" style={{ color: ink, fontSize: 15, textDecorationLine: kind === 'ghost' ? 'underline' : 'none', textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}

function Copy({ dark }: { dark: boolean }) {
  const ink = dark ? '#fff' : COCOA;
  return (
    <View className="gap-1.5">
      <Text variant="h4" style={{ color: ink }}>
        BeeReady ใช้คุกกี้
      </Text>
      <Text variant="small" style={{ color: ink }}>
        คุกกี้ที่จำเป็นช่วยให้คุณเข้าสู่ระบบและเก็บความคืบหน้าไว้ ส่วนคุกกี้เสริมช่วยให้เรารู้ว่าอะไรควรปรับปรุง คุณเลือกได้ว่าจะเปิดอะไร{' '}
        <Text weight="bold" style={{ color: dark ? HONEY : COCOA, textDecorationLine: 'underline' }} onPress={() => router.push('/kru/privacy')}>
          อ่านนโยบายความเป็นส่วนตัว
        </Text>
      </Text>
    </View>
  );
}

function Toggle({ on, locked, onChange, label }: { on: boolean; locked?: boolean; onChange?: (v: boolean) => void; label: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: locked }}
      disabled={locked}
      onPress={() => onChange?.(!on)}
      style={{ width: 56, height: 32, borderRadius: 999, borderWidth: 1.5, borderColor: COCOA, backgroundColor: on ? HONEY : '#fff', opacity: locked ? 0.6 : 1 }}
    >
      <View style={{ position: 'absolute', top: 3, left: on ? 27 : 3, width: 22, height: 22, borderRadius: 11, backgroundColor: COCOA }} />
    </Pressable>
  );
}

function Prefs({ visible, initial, onSave, onAll, onClose }: { visible: boolean; initial: { analytics: boolean; marketing: boolean }; onSave: (c: { analytics: boolean; marketing: boolean }) => void; onAll: () => void; onClose: () => void }) {
  const [analytics, setAnalytics] = useState(initial.analytics);
  const [marketing, setMarketing] = useState(initial.marketing);
  const rows: { title: string; line: string; on: boolean; locked?: boolean; set?: (v: boolean) => void }[] = [
    { title: 'จำเป็น', line: 'เข้าสู่ระบบและเก็บความคืบหน้า ปิดไม่ได้', on: true, locked: true },
    { title: 'วิเคราะห์การใช้งาน', line: 'นับการใช้งานแบบไม่ระบุตัวตน เพื่อปรับปรุงเว็บ', on: analytics, set: setAnalytics },
    { title: 'การตลาด', line: 'วัดผลโฆษณา เช่น Facebook', on: marketing, set: setMarketing },
  ];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center p-4">
        <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ backgroundColor: 'rgba(40,22,12,.55)' }} className="absolute inset-0" />
        <View testID="cookie-prefs" style={[{ maxWidth: 640, boxShadow: '0 5px 0 rgba(74,44,28,.9),0 22px 34px -14px rgba(74,44,28,.3)' } as object]} className="w-full gap-3.5 rounded-[28px] border-[1.5px] border-cocoa-900 bg-white px-[18px] py-[22px] md:gap-5 md:rounded-[32px] md:p-8">
          <View className="flex-row items-center gap-4">
            <BeeWaveSticker size={64} />
            <View className="flex-1 gap-1">
              <Text variant="h4">ตั้งค่าคุกกี้</Text>
              <Text variant="small">เปิดเฉพาะที่คุณสบายใจ เปลี่ยนได้ทุกเมื่อ</Text>
            </View>
          </View>
          {rows.map((r) => (
            <View key={r.title} className="flex-row items-center justify-between gap-4 rounded-[24px] border-[1.5px] border-cocoa-900 bg-[#FFF8E6] px-3.5 py-3 md:px-5 md:py-4">
              <View className="flex-1">
                <Text weight="bold" className="text-[16px] md:text-[17px]">
                  {r.title}
                </Text>
                <Text variant="small">{r.line}</Text>
              </View>
              <Toggle on={r.on} locked={r.locked} onChange={r.set} label={r.title} />
            </View>
          ))}
          <View className="flex-row gap-2.5 md:gap-3">
            <View className="flex-1">
              <Btn label="บันทึกการตั้งค่า" kind="line" onPress={() => onSave({ analytics, marketing })} testID="cookie-save" />
            </View>
            <View className="flex-1">
              <Btn label="ยอมรับทั้งหมด" kind="fill" onPress={onAll} />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function CookieConsent() {
  const wide = useWindowDimensions().width >= 700;
  // The free exam's buttons and the full ranking's own row sit at the bottom: no chip over them.
  const path = usePathname();
  const noChip = path === '/free-rank' || path === '/free' || path === '/kru/receipt' || path === '/kru/lesson';
  // Signed-in pages in LINE have the bottom tab bar: the chip sits above it, never over its first tab.
  const overTabs = /^\/kru(\/|$)/.test(path) && path !== '/kru/privacy' && path !== '/kru/terms' && showTabBar();
  const ours = /^\/(kru|free|login|register|forgot-password|reset-password|phone-auth|about|faq|contact)(\/|$)/.test(path);
  const shared = useConsent();
  const [ready, setReady] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [prefs, setPrefs] = useState(false);
  const [toast, setToast] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    setChoice(readChoice());
    setReady(true);
    if (Platform.OS === 'web' && !document.getElementById('cookie-fade')) {
      const st = document.createElement('style');
      st.id = 'cookie-fade';
      st.textContent = FADE_CSS;
      document.head.appendChild(st);
    }
  }, []);
  const known0 = choice ?? (shared ? true : null);
  const overDark = useOverDark('cookie-banner', ready && ours && !known0);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(false), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (Platform.OS !== 'web' || !ready || !ours || shared === undefined) return null;
  // A choice from the ก.พ. banner counts too (marketing stays off until set here).
  const known = choice ?? (shared ? { necessary: true as const, analytics: shared.choice === 'all', marketing: false, at: shared.at } : null);

  const decide = (c: { analytics: boolean; marketing: boolean }) => {
    saveChoice(c);
    setConsent(c.analytics ? 'all' : 'essential');
    setChoice(readChoice() ?? { necessary: true, ...c, at: Date.now() });
    setPrefs(false);
    setToast(true);
  };
  const all = () => decide({ analytics: true, marketing: true });
  const none = () => decide({ analytics: false, marketing: false });

  return (
    <>
      {!known ? (
        <View
          testID="cookie-banner"
          style={[{ position: 'fixed', backgroundColor: overDark ? '#fff' : COCOA, borderColor: overDark ? COCOA : '#2a160b' } as object, SHADOW]}
          className={
            wide
              ? 'bottom-6 left-1/2 z-40 w-[min(1120px,calc(100%-40px))] -translate-x-1/2 flex-row items-center gap-5 rounded-[24px] border-[1.5px] px-6 py-4'
              : 'bottom-3 left-3 right-3 z-40 gap-3 rounded-[22px] border-[1.5px] p-4'
          }
        >
          {wide ? (
            <>
              <BeeWaveSticker size={56} />
              <View className="flex-1">
                <Copy dark={!overDark} />
              </View>
              <View className="flex-row items-center gap-3">
                <Btn label="ตั้งค่า" kind="ghost" dark={!overDark} onPress={() => setPrefs(true)} />
                <Btn label="ไม่ยอมรับ" kind="line" dark={!overDark} onPress={none} testID="cookie-reject" />
                <Btn label="ยอมรับทั้งหมด" kind="fill" dark={!overDark} onPress={all} testID="cookie-accept" />
              </View>
            </>
          ) : (
            <>
              <View className="flex-row items-start gap-4">
                <BeeWaveSticker size={48} />
                <View className="flex-1">
                  <Copy dark={!overDark} />
                </View>
              </View>
              <View className="flex-row gap-3">
                <View className="flex-1">
                  <Btn label="ไม่ยอมรับ" kind="line" dark={!overDark} onPress={none} testID="cookie-reject" />
                </View>
                <View className="flex-1">
                  <Btn label="ยอมรับทั้งหมด" kind="fill" dark={!overDark} onPress={all} testID="cookie-accept" />
                </View>
              </View>
              <Btn label="ตั้งค่าคุกกี้" kind="ghost" dark={!overDark} onPress={() => setPrefs(true)} />
            </>
          )}
        </View>
      ) : noChip ? null : (
        <Pressable
          testID="cookie-chip"
          accessibilityRole="button"
          accessibilityLabel="ตั้งค่าคุกกี้"
          onPress={() => setPrefs(true)}
          style={[{ position: 'fixed', boxShadow: '0 4px 0 rgba(74,44,28,.9)', ...(overTabs ? { bottom: `calc(${TAB_BAR_HEIGHT + TAB_BAR_GAP}px + max(12px, env(safe-area-inset-bottom)))` } : null) } as object]}
          className="bottom-3 left-3 z-30 min-h-[40px] flex-row items-center gap-2 rounded-full border-[1.5px] border-cocoa-900 bg-white px-4 md:bottom-6 md:left-6"
        >
          <Text weight="bold" className="text-[15px]">
            🍪 คุกกี้
          </Text>
        </Pressable>
      )}
      {toast ? (
        <View pointerEvents="none" style={{ position: 'fixed' } as object} className="inset-x-0 top-[88px] z-50 items-center px-3 md:top-4">
          <CookieSavedToast />
        </View>
      ) : null}
      {prefs ? (
        <Prefs
          visible
          initial={{ analytics: known?.analytics ?? true, marketing: known?.marketing ?? false }}
          onSave={decide}
          onAll={all}
          onClose={() => setPrefs(false)}
        />
      ) : null}
    </>
  );
}
