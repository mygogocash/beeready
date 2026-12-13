import type { FeaturesResponse } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { TextInput, View } from 'react-native';

import { Button, T } from '@/components/ui';
import { api } from '@/lib/api';
import { kruApi } from '@/lib/kru-api';
import { toastError } from '@/lib/kru-toast';

/** Shared by log-in and register step 1: LINE and Google, when the server has them switched on. */
export function SocialButtons({ verb }: { verb: 'เข้าสู่ระบบ' | 'สมัคร' }) {
  const [features, setFeatures] = useState<FeaturesResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    api.features().then(setFeatures, () => setFeatures(null));
  }, []);
  const go = async (provider: 'line' | 'google') => {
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
        label={`${verb}ด้วย LINE${features?.line ? '' : ' (เร็ว ๆ นี้)'}`}
        disabled={!features?.line}
        busy={busy === 'line'}
        onPress={() => go('line')}
        testID="signin-line"
      />
      <Button
        variant="google"
        label={`${verb}ด้วย Google${features?.google ? '' : ' (เร็ว ๆ นี้)'}`}
        disabled={!features?.google}
        busy={busy === 'google'}
        onPress={() => go('google')}
        testID="signin-google"
      />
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
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string;
  secure?: boolean;
  testID?: string;
}) {
  return (
    <View className="gap-1">
      <T className="text-sm text-ink-700">{label}</T>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        secureTextEntry={secure}
        autoCapitalize="none"
        className="rounded-xl border border-ink-300 px-3 py-3 font-thai text-base"
      />
      {error ? <T className="text-sm text-bad-500">{error}</T> : null}
    </View>
  );
}

export function AuthIntro() {
  return (
    <View className="min-w-[280px] flex-1 gap-3">
      <T className="text-4xl font-bold">BeeReady</T>
      <T className="text-2xl font-bold">เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว</T>
      <T className="text-ink-700">เรียนสั้น ๆ ฝึกทำโจทย์ แล้วดูว่าต้องเน้นตรงไหน ครบทั้งภาค ก ข และ ค ในที่เดียว</T>
    </View>
  );
}

