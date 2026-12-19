import { type BillingStatus, DEFAULT_PRICING, type PassPlan, bangkokDay, formatThaiDate } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, Text as RNText, View, useWindowDimensions } from 'react-native';

import { Loading, NoticePopup, Sticker } from '@/components/bee';
import { BackLink, KruPage } from '@/components/kru/page';
import { api } from '@/lib/api';
import { useKruMe } from '@/lib/kru-hooks';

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
  return <PT className="text-[16px] leading-[26px]">{`✓  ${children}`}</PT>;
}

function PlanCard({
  plan,
  best,
  price,
  list,
  days,
  hook,
  points,
  cta,
  disabled,
}: {
  plan: PassPlan;
  best?: boolean;
  price: number;
  list?: number;
  days: number;
  hook: string;
  points: string[];
  cta: string;
  disabled: boolean;
}) {
  return (
    <View
      testID={`plan-card-${plan}`}
      className={`relative flex-1 rounded-[28px] border-2 border-cocoa-900 px-[22px] pb-[22px] pt-[26px] md:px-[28px] md:pb-[28px] md:pt-[30px] ${best ? 'bg-[#FFD24D]' : 'bg-white'}`}
      style={{ boxShadow: '0 7px 0 #4A2C1C' } as object}
    >
      {best ? (
        <View className="absolute right-6 top-[-16px] rounded-full bg-cocoa-900 px-[14px] py-1">
          <PT className="text-[16px] font-bold text-[#FFD24D]">คุ้มสุด</PT>
        </View>
      ) : null}
      <PT className="text-[22px] font-bold">{plan === 'year' ? 'รายปี' : 'รายเดือน'}</PT>
      <View className="mt-[18px] flex-row flex-wrap items-baseline gap-[10px]">
        <PT testID={`plans-${plan}-price`} className="font-head text-[40px] font-bold leading-[48px] md:text-[44px] md:leading-[52px]">
          {baht(price)}
        </PT>
        {list && list > price ? <PT className="text-[18px] text-[#5D441B] line-through">{baht(list)}</PT> : null}
        <PT className="text-[16px]">{`/ ${days} วัน`}</PT>
      </View>
      <PT className="mt-[18px] text-[19px] font-bold">{hook}</PT>
      <View className="mt-3 gap-[6px]">
        {points.map((p) => (
          <Tick key={p}>{p}</Tick>
        ))}
      </View>
      <Pressable
        testID={`plans-buy-${plan}`}
        accessibilityRole="button"
        disabled={disabled}
        onPress={() => router.push(`/kru/checkout?plan=${plan}`)}
        className={`mt-6 min-h-[56px] items-center justify-center rounded-[16px] border-2 border-cocoa-900 ${best ? 'bg-cocoa-900' : 'bg-white'} ${disabled ? 'opacity-40' : ''}`}
      >
        <PT className={`text-[19px] font-bold ${best ? 'text-white' : ''}`}>{disabled ? 'เร็ว ๆ นี้' : cta}</PT>
      </Pressable>
    </View>
  );
}

/** One-time pass plans (approved design P): two cards, then the in-app checkout. */
export default function PlansPage() {
  const me = useKruMe();
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [cancelled, setCancelled] = useState(checkout === 'cancel');
  const narrow = useWindowDimensions().width < 700;

  useEffect(() => {
    let alive = true;
    api
      .billingStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [me?.user.id]);

  if (!me) return <KruPage testID="kru-plans"><Loading /></KruPage>;

  const prices = status?.prices ?? {
    month: { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month },
    year: { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year },
  };
  const canPay = !!status && (status.card === true || status.promptpay === true);
  const passUntil = me.passUntil ?? me.trial.passUntil ?? status?.passUntil ?? null;
  const hasPass = typeof passUntil === 'number' && passUntil > Date.now();

  return (
    <KruPage testID="kru-plans">
      <View>
      <BackLink href="/kru/profile" label="กลับ" />
      <View className="mt-2 items-center">
        <Sticker name="bee-thumbs-up" size={narrow ? 96 : 120} />
        <PT className="mt-2 text-center font-head text-[30px] font-bold leading-[40px] md:text-[44px] md:leading-[55px]">
          {`เตรียมสอบง่ายๆ ${narrow ? '\n' : ''}สบายกระเป๋า`}
        </PT>
        <PT className="mt-2 text-center text-[16px] md:text-[19px]">จ่ายครั้งเดียว ใช้ครบทุกภาค ไม่ตัดเงินอัตโนมัติ</PT>
        {hasPass ? (
          <View className="mt-[14px] rounded-full bg-[#FFF1CC] px-4 py-[6px]" testID="plans-pass-until">
            <PT className="text-[14px] font-bold md:text-[16px]">{`ใช้ได้ถึง ${formatThaiDate(bangkokDay(passUntil!))} · ซื้อเพิ่มต่อเวลาให้`}</PT>
          </View>
        ) : null}
      </View>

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
          disabled={!!status && !canPay}
        />
        <PlanCard
          plan="month"
          price={prices.month.price}
          days={30}
          hook="จ่ายครั้งเดียว ไม่ต่ออายุเอง"
          points={['ฝึกไม่จำกัด ทุกภาค', 'ไม่ต้องยกเลิก']}
          cta="เริ่มด้วยรายเดือน"
          disabled={!!status && !canPay}
        />
      </View>

      <View className="mt-7 flex-row flex-wrap items-center justify-center gap-2 md:mt-9 md:gap-3">
        <PT className="text-[14px] text-[#6A5646] md:text-[16px]">ชำระด้วย</PT>
        {['💳 บัตรเครดิต / เดบิต', '📱 พร้อมเพย์'].map((c) => (
          <View key={c} className="rounded-full border-[1.5px] border-[#EADBBE] bg-white px-[14px] py-[6px]">
            <PT className="text-[14px] font-bold md:text-[16px]">{c}</PT>
          </View>
        ))}
        <PT className="text-[14px] text-[#6A5646] md:text-[16px]">ปลอดภัยผ่าน Stripe</PT>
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
    </KruPage>
  );
}
