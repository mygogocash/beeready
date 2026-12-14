import type { PromoResponse } from '@beeready/shared';
import { useEffect, useRef, useState } from 'react';

import { Button, Card, T } from '@/components/ui';
import { api } from '@/lib/api';
import { storedRef } from '@/lib/ref';

const day = (ms: number) => new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * โปรเปิดตัว: the first N sign-ups get full access free for 60 days; after that the same button
 * gives the 7-day trial. Shows the live "เหลืออีก X ที่" counter, and the learner's own claim.
 * `signedIn` false: shows the counter only (the sign-up page can reuse this card).
 */
export function PromoCard({ signedIn, userId = null }: { signedIn: boolean; userId?: string | null }) {
  const [promo, setPromo] = useState<PromoResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const activeUser = useRef(userId);
  activeUser.current = userId;

  useEffect(() => {
    let alive = true;
    // Another account (or sign-out) must never see the previous account's claim.
    setPromo(null);
    setError(false);
    setBusy(false);
    api
      .promo(userId)
      .then((p) => alive && setPromo(p))
      .catch(() => alive && setPromo(null));
    return () => {
      alive = false;
    };
  }, [signedIn, userId]);

  if (!promo) return null;

  async function claim() {
    const forUser = userId;
    setBusy(true);
    setError(false);
    try {
      const next = await api.promoClaim(storedRef(), forUser);
      if (activeUser.current === forUser) setPromo(next);
    } catch {
      if (activeUser.current === forUser) setError(true);
    } finally {
      if (activeUser.current === forUser) setBusy(false);
    }
  }

  const mine = promo.mine;
  return (
    <Card className="gap-2" testID="promo-card">
      {mine ? (
        <>
          <T className="font-bold text-navy-900">{mine.kind === 'promo' ? `🎁 ใช้ฟรี ${promo.days} วัน` : `ทดลองใช้ฟรี ${promo.trialDays} วัน`}</T>
          <T className="text-sm text-ink-700" testID="promo-state">
            {mine.active ? `ใช้ได้ถึง ${day(mine.expiresAt)}` : `สิ้นสุดเมื่อ ${day(mine.expiresAt)}`}
          </T>
        </>
      ) : promo.left > 0 ? (
        <>
          <T className="font-bold text-navy-900">🎁 ใช้ฟรี {promo.days} วัน สำหรับ {promo.spots.toLocaleString('th-TH')} คนแรก</T>
          <T className="text-sm text-ink-700" testID="promo-left">
            เหลืออีก {promo.left.toLocaleString('th-TH')} ที่
          </T>
        </>
      ) : (
        <>
          <T className="font-bold text-navy-900">พลาดแล้ว? ยังทดลองฟรี {promo.trialDays} วันได้เลย</T>
          <T className="text-sm text-ink-700" testID="promo-left">รอบเปิดตัวเต็มแล้ว ไม่ต้องใช้บัตร</T>
        </>
      )}
      {!mine && signedIn ? (
        <Button
          testID="promo-claim"
          label={promo.left > 0 ? `รับสิทธิ์ใช้ฟรี ${promo.days} วัน` : `เริ่มทดลองฟรี ${promo.trialDays} วัน`}
          busy={busy}
          onPress={claim}
        />
      ) : null}
      {error ? <T className="text-sm text-bad-700" accessibilityRole="alert">รับสิทธิ์ไม่สำเร็จ ลองอีกครั้ง</T> : null}
    </Card>
  );
}
