import { type BillingStatus, DEFAULT_PRICING, type PassPlan, bangkokDay, formatThaiDate } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, ErrorState, Highlight, Loading, Pill, Sticker, Text } from '@/components/bee';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { ApiError, api } from '@/lib/api';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { refreshKruMe, useKruMe } from '@/lib/kru-hooks';

const baht = (n: number) => `฿${n.toLocaleString('th-TH')}`;

/** One-time pass plans page for ครูผู้ช่วย (#49). */
export default function PlansPage() {
  const me = useKruMe();
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState<PassPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    api
      .billingStatus()
      .then((s) => {
        if (alive) {
          setStatus(s);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (alive) {
          setLoadError(e);
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [reloadTick, me?.user.id]);

  // Returning from Stripe Checkout: refresh learner status so active pass updates immediately.
  useEffect(() => {
    if (checkout === 'success') {
      void refreshKruMe().catch(() => undefined);
    }
  }, [checkout]);

  // Back from Stripe via bfcache: clear busy state and re-read billing status.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      setReloadTick((n) => n + 1);
      void refreshKruMe().catch(() => undefined);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  if (!me) return <KruPage testID="kru-plans"><Loading /></KruPage>;

  const passUntil = me.passUntil ?? me.trial.passUntil ?? status?.passUntil ?? null;
  const planSource = me.planSource ?? me.trial.planSource ?? (me.trial.state === 'paid' ? 'pass' : me.trial.state);
  const hasPass = (planSource === 'pass' || me.trial.state === 'paid') && typeof passUntil === 'number' && passUntil > Date.now();
  const prices = status?.prices ?? {
    month: { list: DEFAULT_PRICING.month, price: DEFAULT_PRICING.month },
    year: { list: DEFAULT_PRICING.yearList, price: DEFAULT_PRICING.year },
  };
  const billingEnabled = status?.enabled === true;

  const buy = async (plan: PassPlan) => {
    if (busy || !billingEnabled) return;
    setBusy(plan);
    setError(null);
    try {
      const { url } = await kruApi.billingCheckoutKru(plan, me.user.id);
      window.location.assign(url);
    } catch (e) {
      setBusy(null);
      setError(
        e instanceof ApiError && e.code === 'account_changed'
          ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง'
          : errorMessage(e, 'เปิดหน้าชำระเงินไม่สำเร็จ ลองอีกครั้ง'),
      );
    }
  };

  return (
    <KruPage testID="kru-plans">
      <BackLink href="/kru/profile" label="กลับหน้าโปรไฟล์" />

      {checkout === 'success' ? (
        <Card testID="checkout-success" tone="cream" size="box" className="flex-row flex-wrap items-center gap-4" accessibilityRole="alert">
          <Sticker name="bee-thumbs-up" size={64} />
          <View className="min-w-[200px] flex-1 gap-1">
            <Text variant="h4">ชำระเงินเรียบร้อยแล้ว!</Text>
            <Text variant="small">
              ขอบคุณที่สนับสนุน BeeReady หากจ่ายด้วยพร้อมเพย์ ระบบจะเปิดสิทธิ์ให้ภายในไม่กี่วินาที ลองรีเฟรชหน้านี้ถ้ายังไม่เห็นวันหมดอายุใหม่
            </Text>
          </View>
          <Button
            variant="outline"
            size="sm"
            label="อัปเดตสถานะ"
            onPress={() => {
              setReloadTick((n) => n + 1);
              void refreshKruMe().catch(() => undefined);
            }}
          />
        </Card>
      ) : null}

      {checkout === 'cancel' ? (
        <Card testID="checkout-cancel" tone="white" size="box" className="gap-1" accessibilityRole="alert">
          <Text variant="h4">ยกเลิกการชำระเงินแล้ว</Text>
          <Text variant="small" tone="muted">
            ยังไม่มีการตัดเงิน คุณกลับมาเลือกแพ็กเกจใหม่ได้ทุกเมื่อ
          </Text>
        </Card>
      ) : null}

      <Card tone="cocoa" size="panel" className="gap-3" testID="plans-current-status">
        <Highlight size="small">สถานะแพ็กเกจของคุณ</Highlight>
        {hasPass ? (
          <>
            <Text variant="h2" tone="white">สมาชิกใช้งานเต็มรูปแบบ</Text>
            <Text variant="lead" tone="honey">
              {`ใช้งานได้ถึง ${formatThaiDate(bangkokDay(passUntil!))}`}
            </Text>
          </>
        ) : planSource === 'promo' ? (
          <>
            <Text variant="h2" tone="white">กำลังใช้สิทธิ์โปรโมชัน</Text>
            <Text variant="lead" tone="honey">
              {`ใช้งานฟรีได้ถึง ${formatThaiDate(me.trial.lastDay)} (เหลือ ${me.trial.daysLeft} วัน)`}
            </Text>
          </>
        ) : me.trial.state === 'trial' ? (
          <>
            <Text variant="h2" tone="white">กำลังทดลองใช้ฟรี</Text>
            <Text variant="lead" tone="honey">
              {`เหลืออีก ${me.trial.daysLeft} วัน (หมดวันที่ ${formatThaiDate(me.trial.lastDay)})`}
            </Text>
          </>
        ) : (
          <>
            <Text variant="h2" tone="white">ทดลองใช้ฟรีครบกำหนดแล้ว</Text>
            <Text variant="lead" tone="white70">
              เลือกแพ็กเกจด้านล่างเพื่อเรียนและฝึกทุกภาคต่อได้ทันที
            </Text>
          </>
        )}
      </Card>

      <SectionTitle title="เลือกแพ็กเกจ" sub="ชำระผ่าน PromptPay หรือบัตรเครดิต/เดบิต บนหน้าชำระเงินของ Stripe" />

      {loading && !status ? <Loading /> : null}
      {loadError && !status ? (
        <ErrorState message={errorMessage(loadError, 'โหลดราคาแพ็กเกจไม่สำเร็จ')} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : null}

      <View className="flex-col gap-6 md:flex-row md:gap-8">
        <Card testID="plan-card-year" tone="honey" size="card" shadow outline className="flex-1 justify-between gap-5">
          <View className="gap-3">
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <Highlight size="small" tone="white">รายปี · 365 วัน</Highlight>
              <Pill>
                <Text variant="caption" weight="bold">คุ้มสุด</Text>
              </Pill>
            </View>
            <View className="flex-row flex-wrap items-baseline gap-2">
              <Text variant="display" testID="plans-year-price">{baht(prices.year.price)}</Text>
              {prices.year.list > prices.year.price ? (
                <Text variant="h4" tone="muted" className="line-through">
                  {baht(prices.year.list)}
                </Text>
              ) : null}
            </View>
            <Text variant="small">
              {prices.year.price < 365 ? 'เฉลี่ยไม่ถึงวันละบาท · จ่ายครั้งเดียว' : 'จ่ายครั้งเดียว ใช้ได้ 365 วัน'}
            </Text>
            <View className="gap-1.5 pt-1">
              {[
                'เข้าถึงทุกบทเรียนและชุดฝึก ภาค ก. และ ข.',
                'แนวทางแฟ้มสะสมงานและสัมภาษณ์ ภาค ค.',
                'พิมพ์บทเรียนทั้งชุดเป็นไฟล์ PDF',
                'สมุดข้อผิดและแผนฝึกประจำวันไม่จำกัด',
              ].map((t) => (
                <Text key={t} variant="small">• {t}</Text>
              ))}
            </View>
          </View>
          <Button
            block
            size="lg"
            variant="dark"
            label={billingEnabled ? `ซื้อรายปี ${baht(prices.year.price)}` : 'เร็ว ๆ นี้'}
            disabled={!billingEnabled || (!!busy && busy !== 'year')}
            busy={busy === 'year'}
            onPress={() => void buy('year')}
            testID="plans-buy-year"
          />
        </Card>

        <Card testID="plan-card-month" tone="white" size="card" shadow outline className="flex-1 justify-between gap-5">
          <View className="gap-3">
            <Highlight size="small">รายเดือน · 30 วัน</Highlight>
            <View className="flex-row flex-wrap items-baseline gap-2">
              <Text variant="display" testID="plans-month-price">{baht(prices.month.price)}</Text>
              {prices.month.list > prices.month.price ? (
                <Text variant="h4" tone="muted" className="line-through">
                  {baht(prices.month.list)}
                </Text>
              ) : null}
            </View>
            <Text variant="small" tone="muted">
              เหมาะสำหรับช่วงโค้งสุดท้ายก่อนสอบ · จ่ายครั้งเดียว
            </Text>
            <View className="gap-1.5 pt-1">
              {[
                'เข้าถึงทุกบทเรียนและชุดฝึก ภาค ก. และ ข.',
                'แนวทางแฟ้มสะสมงานและสัมภาษณ์ ภาค ค.',
                'พิมพ์บทเรียนทั้งชุดเป็นไฟล์ PDF',
                'สมุดข้อผิดและแผนฝึกประจำวันไม่จำกัด',
              ].map((t) => (
                <Text key={t} variant="small">• {t}</Text>
              ))}
            </View>
          </View>
          <Button
            block
            size="lg"
            variant="honey"
            label={billingEnabled ? `ซื้อรายเดือน ${baht(prices.month.price)}` : 'เร็ว ๆ นี้'}
            disabled={!billingEnabled || (!!busy && busy !== 'month')}
            busy={busy === 'month'}
            onPress={() => void buy('month')}
            testID="plans-buy-month"
          />
        </Card>
      </View>

      {error ? (
        <Text variant="small" tone="danger" testID="plans-error">
          {error}
        </Text>
      ) : null}

      <Card tone="cream" size="box" outline={false} className="gap-2" testID="plans-onetime-note">
        <Text weight="bold">จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ</Text>
        <Text variant="small">
          จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ ไม่ต้องกดยกเลิก ซื้อเพิ่มจะต่อเวลาจากวันหมดอายุเดิม
        </Text>
        {!loading && status && !billingEnabled ? (
          <Text variant="small" tone="muted">
            ระบบชำระเงินกำลังเปิดให้บริการเร็ว ๆ นี้
          </Text>
        ) : null}
      </Card>
    </KruPage>
  );
}
