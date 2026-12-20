import type { FeaturesResponse } from '@beeready/shared';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { useInAppGate } from '@/components/account/me-account-section';
import { Button, Highlight, Sticker, type StickerName, Text, TextField } from '@/components/bee';
import { Fx, Twinkles } from '@/components/free/motion';
import { api } from '@/lib/api';
import { kruApi } from '@/lib/kru-api';
import { toastError } from '@/lib/kru-toast';

/** Shared by log-in and register step 1: LINE and Google, when the server has them switched on. */
export function SocialButtons({ verb }: { verb: 'เข้าสู่ระบบ' | 'สมัคร' }) {
  const [features, setFeatures] = useState<FeaturesResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inApp = useInAppGate();
  useEffect(() => {
    api.features().then(setFeatures, () => setFeatures(null));
  }, []);
  const lineOn = features?.line === true;
  const googleOn = features !== null && features.google !== false;
  const go = async (provider: 'line' | 'google') => {
    if (Platform.OS !== 'web') {
      toastError(null, `เข้าสู่ระบบด้วย ${provider === 'line' ? 'LINE' : 'Google'} บนแอปยังไม่เปิดใช้งาน กรุณาใช้อีเมล`);
      return;
    }
    if (provider === 'google' && inApp.block()) return;
    setBusy(provider);
    try {
      const { url } = await kruApi.signInSocialUrl(provider, '/kru');
      window.location.assign(url);
    } catch (e) {
      setBusy(null);
      toastError(e, `${verb}ด้วย ${provider === 'line' ? 'LINE' : 'Google'} ไม่สำเร็จ ลองอีกครั้ง`);
    }
  };
  return (
    <View className="gap-2">
      <Button
        block
        size="md"
        label={`${verb}ด้วย LINE${lineOn ? '' : ' (เร็ว ๆ นี้)'}`}
        disabled={!lineOn}
        busy={busy === 'line'}
        onPress={() => void go('line')}
        testID="signin-line"
      />
      <Button
        block
        size="md"
        variant="outline"
        label={`${verb}ด้วย Google${googleOn ? '' : ' (เร็ว ๆ นี้)'}`}
        disabled={!googleOn}
        busy={busy === 'google'}
        onPress={() => void go('google')}
        testID="signin-google"
      />
      {inApp.sheet}
    </View>
  );
}

/** A thin line with "หรือ" in the middle: between the default email method and the optional ones. */
export function OrDivider() {
  return (
    <View className="flex-row items-center gap-3" accessibilityRole="none">
      <View className="h-px flex-1 bg-cocoa-200" />
      <Text variant="small" tone="muted">
        หรือ
      </Text>
      <View className="h-px flex-1 bg-cocoa-200" />
    </View>
  );
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  error,
  secure,
  testID,
  labelRight,
}: {
  labelRight?: ReactNode;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string;
  secure?: boolean;
  testID?: string;
}) {
  return <TextField label={label} labelRight={labelRight} value={value} onChange={onChange} placeholder={placeholder} error={error} secure={secure} testID={testID} />;
}

/**
 * Left side of log-in and register: name tag, headline, one line, and a bee from the sticker set
 * (log-in waves hello; register shows the free-trial sign). It replaced the old login art.
 * `motion` (log-in, L 2026-12-20): the lines rise in one by one and the bee pops in with
 * twinkling stars, the same motion as the landing page and the free exam.
 */
export function AuthIntro({ sticker = 'bee-wave', pinned, motion }: { sticker?: StickerName; pinned?: boolean; motion?: boolean }) {
  const lines = [
    <Highlight key="h" size="h2">BeeReady</Highlight>,
    <Text key="t" variant="h3">เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว</Text>,
    <Text key="p">เรียนสั้น ๆ ฝึกทำโจทย์ แล้วดูว่าต้องเน้นตรงไหน ครบทั้งภาค ก ข และ ค ในที่เดียว</Text>,
  ];
  return (
    <View className={`min-w-full flex-1 gap-4 sm:min-w-[280px] ${pinned ? 'md:sticky md:top-6 md:self-start' : 'justify-center'}`}>
      {motion ? lines.map((l, i) => <Fx key={i} kind="rise" delay={80 + i * 120} style={{ alignItems: 'flex-start' }}>{l}</Fx>) : lines}
      <View className="hidden items-center md:flex">
        {motion ? (
          <Fx kind="pop" delay={300} style={{ alignItems: 'center' }}>
            <Sticker name={sticker} size={380} float />
            <Twinkles spots={[[6, 12, 30], [88, 6, 22], [94, 58, 28], [2, 66, 20, '#7CCBF5'], [50, -2, 18]]} />
          </Fx>
        ) : (
          <Sticker name={sticker} size={380} float />
        )}
      </View>
    </View>
  );
}
