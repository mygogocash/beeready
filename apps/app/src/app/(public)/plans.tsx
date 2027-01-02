import { type BillingStatus, DEFAULT_PRICING, type PassPlan } from '@beeready/shared';
import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';

import { PLAN_POINTS as POINTS, PT, PayMethods, PlanCard, PlanTrio } from '@/app/kru/plans';
import { Button, Sticker } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { KruPage } from '@/components/kru/page';
import { api } from '@/lib/api';
import { funnel } from '@/lib/funnel';
import { useKruMe } from '@/lib/kru-hooks';
import { isLikelyLiffClient, loadLiff } from '@/lib/liff-state';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { checkoutHref, clearPlanIntent, savePlanIntent } from '@/lib/plan-intent';
import { openLineOa } from '@/lib/support';
import { useTrialDays } from '@/lib/trial-days';


/**
 * /plans (L, 2026-12-23): the package page the LINE cards open, in the LINE mini app only; any other browser gets the
 * landing page. Only this page is new: a paid plan goes on to the register page and the checkout as they are, the trial
 * (last card) to the register page. The page promises only ภาค ก.
 */
export default function PublicPlans() {
  // Known after mount only: the static HTML is the same for everyone.
  const [inLine, setInLine] = useState(false);
  useEffect(() => {
    if (isNativeCompanionMode()) return;
    if (isLikelyLiffClient()) setInLine(true);
    else window.location.replace('/');
  }, []);
  // The iOS and Android apps never sell (docs/NATIVE_PAYMENT_DECISION.md): their plans page shows the access status only.
  if (isNativeCompanionMode()) return <Redirect href="/kru/plans" />;
  if (!inLine) return null;
  return <Packages />;
}

function Packages() {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const phone = useWindowDimensions().width < 768;
  const trialDays = useTrialDays();

  useEffect(() => funnel('plans_view', { once: true }), []);
  useEffect(() => {
    let alive = true;
    api
      .billingStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const yearPrice = status?.prices.year ?? { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year };
  const monthPrice = status?.prices.month ?? { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month };
  const pick = (plan: PassPlan) => {
    savePlanIntent(plan);
    router.push(me?.profile ? checkoutHref(plan) : '/register');
  };

  const pickFree = () => {
    clearPlanIntent();
    router.push('/register');
  };

  const year = (
    <PlanCard key="year" plan="year" best price={yearPrice.price} list={yearPrice.list} days={365} hook="ไม่ถึงวันละบาท" points={POINTS} cta="เลือกรายปี" onPick={() => pick('year')} />
  );
  const month = <PlanCard key="month" plan="month" price={monthPrice.price} days={30} hook="จ่ายครั้งเดียว ไม่ต่ออายุเอง" points={POINTS} cta="เลือกรายเดือน" onPick={() => pick('month')} />;
  // Someone with an account has already had the trial.
  const trial = me?.profile ? null : <PlanCard key="free" plan="free" price={0} days={trialDays} hook="ไม่ต้องให้ข้อมูลจ่ายเงิน" points={POINTS} cta="เริ่มใช้ฟรี" onPick={pickFree} />;

  return (
    <KruPage auth="public" testID="kru-public-plans">
      <View>
        <View className="items-center">
          <Sticker name="bee-thumbs-up" size={phone ? 96 : 120} />
          <PT className="mt-2 text-center font-head text-[26px] font-bold leading-[36px] md:text-[32px] md:leading-[46px]">
            {`เตรียมสอบง่ายๆ ${phone ? '\n' : ''}สบายกระเป๋า`}
          </PT>
          <PT className="mt-2 text-center text-[15px] md:text-[16px]">จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ</PT>
        </View>
        <PlanTrio phone={phone} year={year} month={month} trial={trial} />
        {status?.enabled ? <PayMethods promptPayFirst /> : null}
        <View className="mt-7 w-full max-w-[780px] gap-3 self-center md:mt-9 md:flex-row">
          <View className="md:flex-1">
            {/* Outside LINE: inside the mini app "/" leads to signing in, not to the landing page. */}
            <Button
              block
              variant="outline"
              label="ดูเว็บไซต์ BeeReady"
              onPress={() => {
                if (Platform.OS === 'web' && isLikelyLiffClient()) {
                  void loadLiff().then((m) => m.openExternalUrl('/'));
                } else if (typeof window !== 'undefined') {
                  window.open('/', '_blank', 'noopener,noreferrer');
                }
              }}
              testID="public-plans-landing"
            />
          </View>
          <View className="md:flex-1">
            <Button block variant="outline" icon={<Icon name="line" size={20} />} label="ทักไลน์ทีมงาน" onPress={() => openLineOa()} testID="public-plans-line" />
          </View>
        </View>
      </View>
    </KruPage>
  );
}
