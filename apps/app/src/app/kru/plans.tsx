import { funnel } from '@/lib/funnel';
import { type BillingStatus, DEFAULT_PRICING, KRU_CATALOG, type PassPlan, bangkokDay, formatThaiDate } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, View, useWindowDimensions } from 'react-native';

import { EdgeRow, LineAskBar, Loading, NoticePopup, Sticker } from '@/components/bee';
import { BackLink, KruPage } from '@/components/kru/page';
import { api } from '@/lib/api';
import { refreshKruMe, useKruMe } from '@/lib/kru-hooks';
import { toastError } from '@/lib/kru-toast';
import { useTrialDays } from '@/lib/trial-days';
import { COMPANION_SITE_LABEL, isNativeCompanionMode, startCheckout } from '@/lib/native-checkout';
import { chooseFreeTrial } from '@/lib/plan-pick';
import { planInterestMessage } from '@/lib/payments';
import { openLineOa } from '@/lib/support';

const baht = (n: number) => `฿${n.toLocaleString('th-TH')}`;

const COLOR = /(^|\s)text-(white|cocoa-|hive-|\[#)/;

/** Text at the approved mock's exact sizes (Sarabun body, Space Grotesk headings). */
export function PT({ className = '', children, testID }: { className?: string; children: ReactNode; testID?: string }) {
  return (
    <RNText testID={testID} className={`${COLOR.test(className) ? '' : 'text-cocoa-ink'} ${/font-head/.test(className) ? '' : 'font-body'} ${className}`}>
      {children}
    </RNText>
  );
}

function Tick({ children }: { children: string }) {
  return <PT className="text-[15px] md:text-[16px] leading-[26px]">{`✓  ${children}`}</PT>;
}

const LESSONS_A = KRU_CATALOG.lessons.filter((l) => l.partId === 'a').length;
/** What every package page card lists (the public /plans page and the free-trial card here). */
export const PLAN_POINTS = ['ข้อสอบบุฟเฟต์ ฝึกได้ทุกวัน', 'เฉลยพร้อมเหตุผลทุกข้อ', `${LESSONS_A} บทเรียน ภาค ก`, 'รู้ทันทีว่าควรเน้นตรงไหน'];

const PLAN_NAMES = { year: 'รายปี', month: 'รายเดือน', free: 'ทดลองใช้ฟรี' } as const;

export function PlanCard({
  plan,
  best,
  price,
  list,
  days,
  hook,
  points,
  cta,
  disabled = false,
  open = false,
  username,
  onPick,
}: {
  /** 'free' is the trial card on the public /plans page; it always comes with onPick. */
  plan: PassPlan | 'free';
  best?: boolean;
  price: number;
  list?: number;
  days: number;
  hook: string;
  points: string[];
  cta: string;
  disabled?: boolean;
  open?: boolean;
  username?: string | null;
  /** The public /plans page: what picking this plan does there, instead of the checkout or LINE. */
  onPick?: () => void;
}) {
  const go = () => {
    funnel('plan_click');
    if (onPick) onPick();
    else if (plan === 'free') router.push('/register');
    else if (open) startCheckout(plan, (href) => router.push(href as never));
    else openLineOa(planInterestMessage(plan, price, username));
  };
  return (
    // The whole card is a tap target (L, 2026-12-22); the button inside stays the one control for keyboards and screen readers.
    <Pressable
      accessible={false}
      onPress={disabled ? undefined : go}
      testID={`plan-card-${plan}`}
      className={`relative grow rounded-[28px] md:flex-1 border-[1.5px] border-cocoa-900 px-[22px] pb-[22px] pt-[26px] md:px-[28px] md:pb-[28px] md:pt-[30px] ${best ? 'bg-[#FFD24D]' : 'bg-white'}`}
      style={{ boxShadow: '0 7px 0 #4A2C1C', cursor: 'pointer' } as object}
    >
      {best ? (
        <View className="absolute right-6 top-[-16px] rounded-full bg-cocoa-900 px-[14px] py-1">
          <PT className="text-[15px] md:text-[16px] font-bold text-[#FFD24D]">คุ้มสุด</PT>
        </View>
      ) : null}
      <PT className="text-[15px] md:text-[16px] font-bold">{PLAN_NAMES[plan]}</PT>
      <View className="mt-[18px] flex-row flex-wrap items-baseline gap-[10px]">
        <PT testID={`plans-${plan}-price`} className="font-head text-[30px] font-bold leading-[38px] md:text-[34px] md:leading-[42px]">
          {plan === 'free' ? 'ฟรี' : baht(price)}
        </PT>
        {list && list > price ? <PT className="text-[15px] text-[#5D441B] line-through">{baht(list)}</PT> : null}
        <PT className="text-[15px] md:text-[16px]">{`/ ${days} วัน`}</PT>
      </View>
      <PT className="mt-4 text-[15px] md:text-[16px] font-bold">{hook}</PT>
      <View className="mt-3 gap-[6px]">
        {points.map((p) => (
          <Tick key={p}>{p}</Tick>
        ))}
      </View>
      <Pressable
        testID={`plans-buy-${plan}`}
        accessibilityRole="button"
        disabled={disabled}
        onPress={(e) => {
          e?.stopPropagation?.();
          go();
        }}
        className={`mt-5 min-h-[44px] items-center justify-center rounded-[12px] border-[1.5px] border-cocoa-900 ${best ? 'bg-cocoa-900' : 'bg-white'} ${disabled ? 'opacity-40' : ''}`}
      >
        <PT className={`text-[15px] md:text-[16px] font-bold ${best ? 'text-white' : ''}`}>{disabled ? 'เร็ว ๆ นี้' : cta}</PT>
      </Pressable>
    </Pressable>
  );
}

/**
 * The three package cards of the package page (L, 2026-12-23): one row on a computer, the paid plans side by side with the
 * trial below on a tablet, narrow cards that slide sideways on a phone. Shared by the public /plans page and the plans page of
 * someone who picked a paid package and did not pay.
 */
export function PlanTrio({ year, month, trial, phone }: { year: ReactNode; month: ReactNode; trial: ReactNode | null; phone: boolean }) {
  if (phone) {
    return (
      <View className="mt-4">
        <EdgeRow testID="public-plans-row">
          {[year, month, trial].map((card, i) => (card ? <View key={i} className="w-[272px] grow pt-5">{card}</View> : null))}
        </EdgeRow>
      </View>
    );
  }
  return (
    <View className={`mt-9 w-full gap-6 self-center ${trial ? 'max-w-[1080px] lg:flex-row' : 'max-w-[780px]'}`}>
      <View className={`flex-row gap-6 ${trial ? 'lg:flex-1' : ''}`}>
        {year}
        {month}
      </View>
      {trial ? <View className="flex-row lg:w-[31.8%]">{trial}</View> : null}
    </View>
  );
}

/** "ชำระด้วย ..." row under the plan cards. */
export function PayMethods({ promptPayFirst = false }: { promptPayFirst?: boolean }) {
  const ways = ['💳 บัตรเครดิต / เดบิต', '📱 พร้อมเพย์'];
  return (
    <View className="mt-7 flex-row flex-wrap items-center justify-center gap-2 md:mt-9 md:gap-3">
      <PT className="text-[14px] text-[#6A5646] md:text-[16px]">ชำระด้วย</PT>
      {(promptPayFirst ? ways.reverse() : ways).map((c) => (
        <View key={c} className="rounded-full border-[1.5px] border-[#EADBBE] bg-white px-[14px] py-[6px]">
          <PT className="text-[14px] font-bold md:text-[16px]">{c}</PT>
        </View>
      ))}
      <PT className="text-[14px] text-[#6A5646] md:text-[16px]">ปลอดภัยผ่าน Stripe</PT>
    </View>
  );
}

type CompanionMe = NonNullable<ReturnType<typeof useKruMe>>;

/** Neutral access status for the native companion screens: no prices, no purchase wording. */
function accessStatusLine(me: CompanionMe): string {
  const passUntil = me.passUntil ?? me.trial.passUntil ?? null;
  if (typeof passUntil === 'number' && passUntil > Date.now()) {
    return `สิทธิ์การใช้งานของคุณใช้ได้ถึง ${formatThaiDate(bangkokDay(passUntil))}`;
  }
  if (me.trial.state === 'trial') return 'ขณะนี้คุณอยู่ในช่วงทดลองใช้ฟรี';
  return 'ขณะนี้บัญชีนี้ยังไม่มีสิทธิ์การใช้งานที่ใช้งานอยู่';
}

/**
 * Option A (Reader / companion) body for iOS/Android, shared by plans and checkout. Shows the account's
 * access status and a refresh button only: no prices, no Buy buttons, no checkout form, no purchase link.
 */
export function NativeCompanionNotice({ me, page, title }: { me: CompanionMe; page: 'plans' | 'checkout'; title: string }) {
  const testID = `${page}-native-companion`;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await refreshKruMe();
      setFeedback({ ok: true, text: 'อัปเดตสถานะสิทธิ์แล้ว' });
    } catch {
      setFeedback({ ok: false, text: 'อัปเดตสถานะไม่สำเร็จ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <KruPage testID={`kru-${page}`}>
      <View testID={testID} className="w-full max-w-[560px] self-center">
        <BackLink href="/kru/profile" label="กลับ" />
        <View className="mt-2 items-center">
          <Sticker name="bee-thumbs-up" size={96} />
          <PT className="mt-2 text-center font-head text-[24px] font-bold leading-[34px]">{title}</PT>
        </View>
        <View className="mt-6 rounded-[24px] border-[1.5px] border-cocoa-900 bg-[#FFF1CC] px-5 py-5" testID={`${testID}-status`}>
          <PT className="text-[15px] md:text-[16px] font-bold leading-[26px]">{accessStatusLine(me)}</PT>
        </View>
        <PT className="mt-5 text-[15px] md:text-[16px] leading-[26px]">
          BeeReady บน iOS และ Android เป็นแอปสำหรับเรียนและฝึกเตรียมสอบ สิทธิ์การใช้งานที่เปิดใช้บนเว็บไซต์ {COMPANION_SITE_LABEL} จะซิงก์มายังบัญชีนี้โดยอัตโนมัติ
        </PT>
        <PT className="mt-2 text-[15px] md:text-[16px] leading-[26px]">หลังอัปเดตสิทธิ์ที่เว็บไซต์แล้ว กลับมาที่แอปนี้หรือกดรีเฟรชเพื่อตรวจสอบสถานะล่าสุด</PT>
        <Pressable
          testID={`${page}-native-refresh`}
          accessibilityRole="button"
          disabled={busy}
          onPress={refresh}
          className={`mt-6 min-h-[44px] flex-row items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 bg-cocoa-900 ${busy ? 'opacity-60' : ''}`}
        >
          {busy ? <ActivityIndicator color="#fff" /> : null}
          <PT className="text-[15px] md:text-[16px] font-bold text-white">รีเฟรชสถานะสิทธิ์</PT>
        </Pressable>
        {feedback ? (
          <PT testID={`${page}-native-feedback`} className={`mt-3 text-center text-[15px] ${feedback.ok ? 'text-[#1F7A43]' : 'text-[#B42318]'}`}>
            {feedback.text}
          </PT>
        ) : null}
        <Pressable
          testID={`${page}-native-profile`}
          accessibilityRole="button"
          onPress={() => router.push('/kru/profile')}
          className="mt-3 min-h-[44px] items-center justify-center rounded-[12px] border-[1.5px] border-cocoa-900 bg-white"
        >
          <PT className="text-[15px] md:text-[16px] font-bold">กลับโปรไฟล์</PT>
        </Pressable>
      </View>
    </KruPage>
  );
}

/** One-time pass plans (approved design P): two cards, then the in-app checkout. */
export default function PlansPage() {
  const me = useKruMe();
  useEffect(() => funnel('plans_view', { once: true }), []);
  const { checkout, plan } = useLocalSearchParams<{ checkout?: string; plan?: string }>();
  // The package picked before coming here (the landing page, the package page): never asked for twice.
  const picked: PassPlan | null = plan === 'year' || plan === 'month' ? plan : null;
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [cancelled, setCancelled] = useState(checkout === 'cancel');
  const [notice, setNotice] = useState((checkout === 'off' && picked) || checkout === 'returned' ? checkout : null);
  const narrow = useWindowDimensions().width < 700;
  const trialDays = useTrialDays();

  const native = isNativeCompanionMode();

  useEffect(() => {
    if (native) return;
    let alive = true;
    api
      .billingStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [me?.user.id, native]);

  if (!me) return <KruPage testID="kru-plans"><Loading /></KruPage>;
  if (native) return <NativeCompanionNotice me={me} page="plans" title="สถานะสิทธิ์การใช้งาน" />;

  const prices = status?.prices ?? {
    month: { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month },
    year: { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year },
  };
  const open = status?.enabled === true;
  const choosing = open && !!me.trial.choosingPlan;
  const canPay = !!status && (status.card === true || status.promptpay === true);
  const passUntil = me.passUntil ?? me.trial.passUntil ?? status?.passUntil ?? null;
  const hasPass = typeof passUntil === 'number' && passUntil > Date.now();

  return (
    <KruPage testID="kru-plans">
      <View>
      <BackLink href="/kru/profile" label="กลับ" />
      <View className="mt-2 items-center">
        <Sticker name="bee-thumbs-up" size={narrow ? 96 : 120} />
        <PT className="mt-2 text-center font-head text-[26px] font-bold leading-[36px] md:text-[32px] md:leading-[46px]">
          {`เตรียมสอบง่ายๆ ${narrow ? '\n' : ''}สบายกระเป๋า`}
        </PT>
        <PT className="mt-2 text-center text-[15px] md:text-[16px]">จ่ายครั้งเดียว ใช้ครบทุกภาค ไม่ตัดเงินอัตโนมัติ</PT>
        {hasPass ? (
          <View className="mt-[14px] rounded-full bg-[#FFF1CC] px-4 py-[6px]" testID="plans-pass-until">
            <PT className="text-[14px] font-bold md:text-[16px]">{`ใช้ได้ถึง ${formatThaiDate(bangkokDay(passUntil!))} · ซื้อเพิ่มต่อเวลาให้`}</PT>
          </View>
        ) : null}
      </View>

      {choosing ? (
        // Picked a paid package and did not pay: the same three package cards as the package page, the free trial last.
        <View testID="plans-free-choice">
          <PlanTrio
            phone={narrow}
            year={<PlanCard key="year" plan="year" best price={prices.year.price} list={prices.year.list} days={365} hook="ไม่ถึงวันละบาท" points={PLAN_POINTS} cta="เลือกรายปี" open={open} disabled={!!status && !canPay} username={me.profile?.username} />}
            month={<PlanCard key="month" plan="month" price={prices.month.price} days={30} hook="จ่ายครั้งเดียว ไม่ต่ออายุเอง" points={PLAN_POINTS} cta="เลือกรายเดือน" open={open} disabled={!!status && !canPay} username={me.profile?.username} />}
            trial={<PlanCard key="free" plan="free" price={0} days={trialDays} hook="ไม่ต้องให้ข้อมูลจ่ายเงิน" points={PLAN_POINTS} cta="เริ่มใช้ฟรี" onPick={() => void chooseFreeTrial().then(() => router.replace('/kru')).catch((e) => toastError(e, 'เริ่มทดลองใช้ฟรีไม่สำเร็จ ลองอีกครั้ง'))} />}
          />
        </View>
      ) : (
      <View className="mt-8 w-full max-w-[780px] gap-7 self-center md:mt-9 md:flex-row md:gap-6">
        <PlanCard
          plan="year"
          best
          price={prices.year.price}
          list={prices.year.list}
          days={365}
          hook="ไม่ถึงวันละบาท"
          points={['ทุกอย่างในรายเดือน', 'แฟ้มสะสมงาน + สัมภาษณ์']}
          cta="เลือกรายปี"
          disabled={open && !!status && !canPay}
          open={open}
          username={me.profile?.username}
        />
        <PlanCard
          plan="month"
          price={prices.month.price}
          days={30}
          hook="จ่ายครั้งเดียว ไม่ต่ออายุเอง"
          points={['ฝึกไม่จำกัด ทุกภาค', 'ไม่ต้องยกเลิก']}
          cta="เริ่มด้วยรายเดือน"
          disabled={open && !!status && !canPay}
          open={open}
          username={me.profile?.username}
        />
      </View>
      )}

      <PayMethods promptPayFirst />
      <View className="mt-7 gap-2 md:mt-9">
        <PT className="text-center text-[15px] md:text-[16px]">มีคำถามเรื่องการชำระเงิน?</PT>
        <LineAskBar testID="plans-support" />
      </View>
      </View>

      <NoticePopup
        visible={cancelled}
        onClose={() => setCancelled(false)}
        sticker="bee-thinking"
        title="ยังไม่ได้ชำระเงิน"
        line="ไม่มีการตัดเงิน เลือกใหม่ได้ทุกเมื่อ"
        action={{ label: 'กลับไปเลือกแพ็กเกจ', onPress: () => setCancelled(false), testID: 'plans-cancel-ok' }}
        testID="checkout-cancel"
      />
      {/* The checkout sent the learner here: payment on the web is off, so the picked package goes on in LINE. */}
      <NoticePopup
        visible={notice === 'off'}
        onClose={() => setNotice(null)}
        sticker="bee-wave"
        title={`แพ็กเกจ${picked ? PLAN_NAMES[picked] : ''} ${baht(picked ? prices[picked].price : 0)}`}
        line="จ่ายผ่านไลน์ แล้วทีมงานเปิดสิทธิ์ให้"
        action={{ label: 'ไปที่ไลน์', onPress: () => picked && openLineOa(planInterestMessage(picked, prices[picked].price, me.profile?.username)), testID: 'plans-off-line' }}
        testID="checkout-off"
      />
      {/* Back from the bank or card page. */}
      <NoticePopup
        visible={notice === 'returned'}
        onClose={() => setNotice(null)}
        sticker="bee-hourglass"
        title="รอยืนยันการชำระเงิน"
        line="ถ้าตัดเงินแล้ว ไม่ต้องจ่ายซ้ำ"
        action={{ label: 'ทักไลน์ทีมงาน', onPress: () => openLineOa('จ่ายเงินแล้ว ช่วยเปิดสิทธิ์ให้หน่อย'), testID: 'plans-returned-line' }}
        secondary={{ label: 'กลับหน้าแรก', href: '/kru' }}
        testID="checkout-returned"
      />
    </KruPage>
  );
}
