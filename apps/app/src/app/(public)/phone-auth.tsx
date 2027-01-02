import type { FeaturesResponse } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Button, Card, Text } from '@/components/bee';
import { PhoneLoginForm } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { api } from '@/lib/api';

/**
 * Hosted Firebase Phone OTP page used by native iOS/Android inside ASWebAuthenticationSession /
 * Chrome Custom Tabs (`/phone-auth?native=1`). After verifying OTP, mints a single-use
 * server handoff code and redirects back to `beeready://auth-callback?code=...`.
 */
export default function PhoneAuthPage() {
  const { native, code_challenge, code_challenge_method } = useLocalSearchParams<{
    native?: string;
    code_challenge?: string;
    code_challenge_method?: string;
  }>();
  const isNativeHandoff = native === '1';
  const rawChallenge = typeof code_challenge === 'string' ? code_challenge.trim() : '';
  const challengeMethod = typeof code_challenge_method === 'string' ? code_challenge_method.trim() : '';
  const pkceChallenge =
    isNativeHandoff &&
    /^[A-Za-z0-9_-]{43,128}$/.test(rawChallenge) &&
    (!challengeMethod || challengeMethod === 'S256')
      ? rawChallenge
      : undefined;
  const [features, setFeatures] = useState<FeaturesResponse | null>(null);
  const [doneCode, setDoneCode] = useState<string | null>(null);

  useEffect(() => {
    api.features().then(setFeatures, () => setFeatures(null));
  }, []);

  const handleComplete = (code?: string) => {
    if (isNativeHandoff && code) {
      setDoneCode(code);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.location?.assign === 'function') {
        window.location.assign(`beeready://auth-callback?code=${encodeURIComponent(code)}`);
      }
      return;
    }
    router.replace('/kru');
  };

  return (
    <KruPage auth="login" testID="kru-phone-auth">
      <View className="items-center py-6 md:py-16">
        <Card tone="white" size="card" className="w-full max-w-[460px] gap-4 md:p-8">
          <Text variant="h4">เข้าสู่ระบบด้วยเบอร์โทรศัพท์</Text>
          {doneCode ? (
            <View className="gap-3">
              <Text variant="body">ยืนยันเบอร์โทรศัพท์สำเร็จแล้ว กำลังกลับเข้าสู่แอป BeeReady…</Text>
              <Button
                block
                variant="honey"
                label="เปิดแอป BeeReady"
                onPress={() => {
                  if (Platform.OS === 'web' && typeof window !== 'undefined') {
                    window.location.assign(`beeready://auth-callback?code=${encodeURIComponent(doneCode)}`);
                  }
                }}
              />
            </View>
          ) : (
            <PhoneLoginForm
              firebaseConfig={features?.firebase ?? null}
              enabled={features?.phone === true}
              nativeHandoff={isNativeHandoff}
              codeChallenge={pkceChallenge}
              onSuccess={handleComplete}
            />
          )}
        </Card>
      </View>
    </KruPage>
  );
}
