import type { BillingPlan, BillingStatus } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, T } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

const baht = (n: number) => `฿${n.toLocaleString('th-TH')}`;
const day = (unixSec: number) => new Date(unixSec * 1000).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * แพ็กเกจ (on /account): shows the plan from GET /api/billing/status and sends the learner to
 * Stripe: Checkout to subscribe (7-day free trial, card on file), the customer portal to cancel or
 * change the card. Hidden while the Worker has no Stripe secrets (enabled: false).
 */
export function PlanCard({ userId }: { userId: string }) {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [busy, setBusy] = useState<BillingPlan | 'portal' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    api
      .billingStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, [userId, reload]);
  // A different account: forget the old one's plan at once.
  useEffect(() => setStatus(null), [userId]);

  // Back from Stripe: the browser may restore this page from its back/forward cache with the
  // button still busy, so clear it when the page is shown again.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      setReload((n) => n + 1); // the portal may have changed the plan: read it again
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  if (!status?.enabled) return null;

  async function go(kind: BillingPlan | 'portal') {
    setBusy(kind);
    setError(null);
    try {
      const { url } = kind === 'portal' ? await api.billingPortal(userId) : await api.billingCheckout(kind, userId);
      window.location.assign(url); // leaves the page: busy stays on until the browser goes
    } catch (e) {
      setBusy(null);
      setError(
        e instanceof ApiError && e.code === 'already_subscribed'
          ? 'คุณมีแพ็กเกจอยู่แล้ว จัดการได้ที่ปุ่ม “จัดการแพ็กเกจ”'
          : e instanceof ApiError && e.code === 'account_changed'
            ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว โหลดหน้านี้ใหม่แล้วลองอีกครั้ง'
            : 'เปิดหน้าชำระเงินไม่สำเร็จ ลองอีกครั้ง',
      );
    }
  }

  // Any subscription Stripe still holds is managed in the portal (Checkout would be refused).
  const subscribed = ['trialing', 'active', 'past_due', 'unpaid', 'incomplete'].includes(status.status ?? '');
  const price = (p: BillingPlan) => (status.prices[p] === null ? null : baht(status.prices[p]!));

  return (
    <Card className="gap-3" testID="plan-card">
      <T className="font-bold text-navy-900">แพ็กเกจของฉัน</T>
      {subscribed ? (
        <>
          <T className="text-sm text-ink-900" testID="plan-state">
            {status.status === 'trialing' && status.trialEnd
              ? `ทดลองใช้ฟรีถึง ${day(status.trialEnd)}`
              : status.status === 'past_due'
                ? 'ชำระเงินรอบล่าสุดไม่สำเร็จ อัปเดตบัตรเพื่อใช้งานต่อ'
                : status.status === 'unpaid' || status.status === 'incomplete'
                  ? 'การชำระเงินยังไม่สำเร็จ เปิดจัดการแพ็กเกจเพื่อชำระหรืออัปเดตบัตร'
                  : `แพ็กเกจ${status.plan === 'yearly' ? 'รายปี' : 'รายเดือน'} ใช้งานอยู่`}
          </T>
          {status.currentPeriodEnd ? (
            <T className="text-sm text-ink-500">
              {status.cancelAtPeriodEnd ? `ยกเลิกแล้ว ใช้ได้ถึง ${day(status.currentPeriodEnd)}` : `ต่ออายุอัตโนมัติ ${day(status.currentPeriodEnd)}`}
            </T>
          ) : null}
          <Button testID="plan-manage" variant="ghost" label="จัดการแพ็กเกจ" busy={busy === 'portal'} onPress={() => go('portal')} />
        </>
      ) : (
        <>
          <T className="text-sm text-ink-700">สมัครเพื่อทดลองใช้ฟรี 7 วัน ยกเลิกได้ทุกเมื่อ</T>
          <View className="gap-2">
            <Button testID="plan-monthly" label={price('monthly') ? `รายเดือน ${price('monthly')}` : 'รายเดือน'} busy={busy === 'monthly'} disabled={!!busy} onPress={() => go('monthly')} />
            <Button testID="plan-yearly" variant="ghost" label={price('yearly') ? `รายปี ${price('yearly')}` : 'รายปี'} busy={busy === 'yearly'} disabled={!!busy} onPress={() => go('yearly')} />
          </View>
          {status.status === 'canceled' ? <T className="text-sm text-ink-500">แพ็กเกจก่อนหน้าสิ้นสุดแล้ว สมัครใหม่ได้ทุกเมื่อ</T> : null}
        </>
      )}
      {error ? <T className="text-sm text-bad-700" accessibilityRole="alert">{error}</T> : null}
    </Card>
  );
}
