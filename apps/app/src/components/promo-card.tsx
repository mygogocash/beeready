import type { PromoResponse } from '@beeready/shared';
import { useEffect, useState } from 'react';

import { Card, T } from '@/components/ui';
import { api } from '@/lib/api';
import { storedRef } from '@/lib/ref';

const day = (ms: number) => new Date(ms).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * โปรเปิดตัว: the first N sign-ups get full access free for 60 days from sign-up; after that
 * the 7-day no-card trial. The period starts by itself on the first signed-in visit (no button). Shows the live "เหลืออีก X ที่" counter, and the learner's own claim.
 * `signedIn` false: shows the counter only (the sign-up page can reuse this card).
 */
export function PromoCard({ signedIn, userId = null }: { signedIn: boolean; userId?: string | null }) {
  const [promo, setPromo] = useState<PromoResponse | null>(null);

  useEffect(() => {
    let alive = true;
    // Another account (or sign-out) must never see the previous account's claim.
    setPromo(null);
    api
      .promo(userId, storedRef())
      .then((p) => alive && setPromo(p))
      .catch(() => alive && setPromo(null));
    return () => {
      alive = false;
    };
  }, [signedIn, userId]);

  if (!promo) return null;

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
    </Card>
  );
}
