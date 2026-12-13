import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AuthIntro, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { Button, Card, Text, TextLink } from '@/components/bee';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { refreshKruMe } from '@/lib/kru-hooks';

export default function Login() {
  const { signin } = useLocalSearchParams<{ signin?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(signin === 'error' ? 'เข้าสู่ระบบไม่สำเร็จ ลองอีกครั้ง' : '');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await kruApi.signInEmail({ email: email.trim(), password });
      await refreshKruMe();
      router.replace('/kru');
    } catch (e) {
      setError(errorMessage(e, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KruPage auth="login" testID="kru-login">
      <View className="flex-row flex-wrap items-center gap-10 py-4 md:py-10">
        <AuthIntro />
        <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-4 md:max-w-[560px] md:p-12">
          <Text variant="h3">เข้าสู่ระบบ</Text>
          <SocialButtons verb="เข้าสู่ระบบ" />
          <Text variant="small" tone="muted" className="text-center">
            หรือ
          </Text>
          <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" testID="login-email" />
          <Field label="รหัสผ่าน" value={password} onChange={setPassword} secure testID="login-password" />
          {error ? (
            <Text variant="small" tone="danger">
              {error}
            </Text>
          ) : null}
          <Button block size="lg" variant="honey" label="เข้าสู่ระบบ" onPress={submit} busy={busy} testID="login-submit" />
          <View className="items-center">
            <TextLink href="/kru/register" label="สมัครเพื่อทดลองใช้ฟรี 7 วัน" size="body" />
          </View>
        </Card>
      </View>
    </KruPage>
  );
}
