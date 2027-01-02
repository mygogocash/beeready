import { type BillingStatus, PASS_DAYS, type PassPlan, isSafeHttpsUrl } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Button, Card, T } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { isNativeCompanionMode } from '@/lib/native-checkout';

const CHECKOUT_HOSTS = ['checkout.stripe.com'] as const;

const SAFE_RELATIVE_REDIRECT_RE = /^\/(?!\/|\\)[^\u0000-\u001f\u007f]*$/;

function safeExternalRedirect(url: string, allowedHosts: readonly string[]): string {
  if (SAFE_RELATIVE_REDIRECT_RE.test(url)) {
    const origin = typeof window !== 'undefined' && typeof window.location?.origin === 'string' ? window.location.origin : 'https://beeready.invalid';
    const resolved = new URL(url, origin);
    if (resolved.origin !== origin) throw new Error('unsafe_redirect');
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  }
  if (!isSafeHttpsUrl(url)) throw new Error('unsafe_redirect');
  const parsed = new URL(url);
  if (parsed.username || parsed.password) throw new Error('unsafe_redirect');
  const sameOrigin = typeof window !== 'undefined' && typeof window.location?.origin === 'string' && parsed.origin === window.location.origin;
  if (!sameOrigin && (parsed.port || !allowedHosts.includes(parsed.hostname.toLowerCase()))) throw new Error('unsafe_redirect');
  return parsed.toString();
}

const baht = (n: number) => `฿${n.toLocaleString('th-TH')}`;
const day = (ms: number) => new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * แพ็กเกจ (on /account): two one-time passes, no auto-renew, paid by card or PromptPay on Stripe's
 * hosted page. Prices and the year-pass seats left come from GET /api/billing/status (the server
 * is the only place that decides the price). Hidden while the Worker has no Stripe secrets.
 */
export function PlanCard({ userId }: { userId: string }) {
  const native = isNativeCompanionMode(); // Option A: no prices or buy buttons on iOS/Android
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [busy, setBusy] = useState<PassPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (native) return;
    let alive = true;
    api
      .billingStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    return () => {
      alive = false;
    };
  }, [userId, reload, native]);
  // A different account: forget the old one's pass at once.
  useEffect(() => setStatus(null), [userId]);

  // Back from Stripe: the browser may restore this page from its back/forward cache with the
  // button still busy, so clear it and read the pass again (a PromptPay payment may have landed).
  useEffect(() => {
    if (native || Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      setReload((n) => n + 1);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  if (native || !status?.enabled) return null;

  async function go(plan: PassPlan) {
    setBusy(plan);
    setError(null);
    try {
      const { url } = await api.billingCheckout(plan, userId);
      window.location.assign(safeExternalRedirect(url, CHECKOUT_HOSTS)); // leaves the page: busy stays on until the browser goes
    } catch (e) {
      setBusy(null);
      setError(
        e instanceof ApiError && e.code === 'account_changed'
          ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว โหลดหน้านี้ใหม่แล้วลองอีกครั้ง'
          : 'เปิดหน้าชำระเงินไม่สำเร็จ ลองอีกครั้ง',
      );
    }
  }

  const { month, year } = status.prices;
  const hasPass = status.passUntil !== null && status.passUntil > Date.now();

  return (
    <Card className="gap-3" testID="plan-card">
      <T className="font-bold text-navy-900">แพ็กเกจของฉัน</T>
      {hasPass ? (
        <T className="text-sm text-ink-900" testID="plan-state">
          ใช้งานเต็มรูปแบบได้ถึง {day(status.passUntil!)} · ซื้อเพิ่มเพื่อต่ออายุต่อจากวันหมดได้เลย
        </T>
      ) : (
        <T className="text-sm text-ink-700">จ่ายครั้งเดียว ไม่ต่ออายุอัตโนมัติ ชำระด้วยบัตรหรือพร้อมเพย์</T>
      )}
      <View className="gap-2">
        <T className="text-sm text-ink-700" testID="plan-month-price">
          รายเดือน ({PASS_DAYS.month} วัน) {month.list > month.price ? <T className="text-sm text-ink-500 line-through">{baht(month.list)} </T> : null}<T className="font-bold text-navy-900">{baht(month.price)}</T>
        </T>
        <Button testID="plan-month" label={`ซื้อรายเดือน ${baht(month.price)}`} busy={busy === 'month'} disabled={!!busy} onPress={() => go('month')} />
      </View>
      <View className="gap-2">
        <T className="text-sm text-ink-700" testID="plan-year-price">
          รายปี ({PASS_DAYS.year} วัน) {year.list > year.price ? <T className="text-sm text-ink-500 line-through">{baht(year.list)} </T> : null}<T className="font-bold text-navy-900">{baht(year.price)}</T> <T className="text-sm text-ink-500">ไม่ถึงวันละบาท</T>
        </T>
        <Button testID="plan-year" variant="ghost" label={`ซื้อรายปี ${baht(year.price)}`} busy={busy === 'year'} disabled={!!busy} onPress={() => go('year')} />
      </View>
      {error ? <T className="text-sm text-bad-700" accessibilityRole="alert">{error}</T> : null}
    </Card>
  );
}
