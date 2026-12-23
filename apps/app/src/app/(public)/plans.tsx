import { type BillingStatus, DEFAULT_PRICING, KRU_CATALOG, type PassPlan } from '@beeready/shared';
import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';

import { PT, PayMethods, PlanCard } from '@/app/kru/plans';
import { Button, Sticker } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { KruPage } from '@/components/kru/page';
import { api } from '@/lib/api';
import { useKruMe } from '@/lib/kru-hooks';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { checkoutHref, clearPlanIntent, savePlanIntent } from '@/lib/plan-intent';
import { openLineOa } from '@/lib/support';
import { useTrialDays } from '@/lib/trial-days';

const LESSONS_A = KRU_CATALOG.lessons.filter((l) => l.partId === 'a').length;
/** Every card opens the same things; only the days and price differ. */
const POINTS = ['ข้อสอบบุฟเฟต์ ฝึกได้ทุกวัน', 'เฉลยพร้อมเหตุผลทุกข้อ', `${LESSONS_A} บทเรียน ภาค ก`, 'รู้ทันทีว่าควรเน้นตรงไหน'];

/**
 * /plans (L, 2026-12-23): the page the LINE package cards open. Pick a paid plan > register > checkout for that plan,
 * with no free-trial wording on those steps (L: "they are ready to pay"). The trial has its own card, last: register >
 * start learning. The page promises only ภาค ก.
 */
export default function PublicPlans() {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const narrow = useWindowDimensions().width < 700;
  const native = isNativeCompanionMode();
  const trialDays = useTrialDays();
  // Someone with an account has already had the trial.
  const trial = !me?.profile;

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
  }, [native]);

  // The iOS and Android apps never sell (docs/NATIVE_PAYMENT_DECISION.md): their plans page shows the access status only.
  if (native) return <Redirect href="/kru/plans" />;

  const year = status?.prices.year ?? { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year };
  const month = status?.prices.month ?? { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month };
  const pick = (plan: PassPlan) => {
    savePlanIntent(plan);
    router.push(me?.profile ? checkoutHref(plan) : '/register');
  };

  const pickFree = () => {
    clearPlanIntent();
    router.push('/register');
  };

  return (
    <KruPage auth="public" testID="kru-public-plans">
      <View>
        <View className="items-center">
          <Sticker name="bee-thumbs-up" size={narrow ? 96 : 120} />
          <PT className="mt-2 text-center font-head text-[26px] font-bold leading-[36px] md:text-[32px] md:leading-[46px]">
            {`เตรียมสอบง่ายๆ ${narrow ? '\n' : ''}สบายกระเป๋า`}
          </PT>
          <PT className="mt-2 text-center text-[15px] md:text-[16px]">จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ</PT>
        </View>
        {/* Phone: one column. Tablet: the paid plans side by side, the trial below. Computer: three in a row. */}
        <View className={`mt-8 w-full gap-7 self-center md:mt-9 md:gap-6 ${trial ? 'max-w-[1080px] lg:flex-row' : 'max-w-[780px]'}`}>
          <View className={`gap-7 md:flex-row md:gap-6 ${trial ? 'lg:flex-1' : ''}`}>
            <PlanCard
              plan="year"
              best
              price={year.price}
              list={year.list}
              days={365}
              hook="ไม่ถึงวันละบาท"
              points={POINTS}
              cta="เลือกรายปี"
              onPick={() => pick('year')}
            />
            <PlanCard
              plan="month"
              price={month.price}
              days={30}
              hook="จ่ายครั้งเดียว ไม่ต่ออายุเอง"
              points={POINTS}
              cta="เลือกรายเดือน"
              onPick={() => pick('month')}
            />
          </View>
          {trial ? (
            <View className="md:flex-row lg:w-[31.8%]">
              <PlanCard plan="free" price={0} days={trialDays} hook="ไม่ต้องให้ข้อมูลจ่ายเงิน" points={POINTS} cta="เริ่มใช้ฟรี" onPick={pickFree} />
            </View>
          ) : null}
        </View>
        {status?.enabled ? <PayMethods /> : null}
        <View className="mt-7 w-full max-w-[780px] gap-3 self-center md:mt-9 md:flex-row">
          <View className="md:flex-1">
            {/* A full load: "/" is the approved landing page the Worker serves, not an app screen. */}
            <Button block variant="outline" label="ดูเว็บไซต์ BeeReady" onPress={() => window.location.assign('/')} testID="public-plans-landing" />
          </View>
          <View className="md:flex-1">
            <Button block variant="outline" icon={<Icon name="line" size={20} />} label="ทักไลน์ทีมงาน" onPress={() => openLineOa()} testID="public-plans-line" />
          </View>
        </View>
      </View>
    </KruPage>
  );
}
