import { Link, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AuthIntro, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { Button, T } from '@/components/ui';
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
      <View className="flex-row flex-wrap gap-10 py-8">
        <AuthIntro />
        <View className="min-w-[300px] flex-1 gap-4 rounded-3xl border border-ink-300 p-6">
          <T className="text-2xl font-bold">เข้าสู่ระบบ</T>
          <SocialButtons verb="เข้าสู่ระบบ" />
          <T className="text-center text-sm text-ink-500">หรือ</T>
          <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" testID="login-email" />
          <Field label="รหัสผ่าน" value={password} onChange={setPassword} secure testID="login-password" />
          {error ? <T className="text-sm text-bad-500">{error}</T> : null}
          <Button label="เข้าสู่ระบบ" onPress={submit} busy={busy} testID="login-submit" />
          <Link href="/kru/register" className="self-center">
            <T className="font-bold underline">สมัครเพื่อทดลองใช้ฟรี 7 วัน</T>
          </Link>
        </View>
      </View>
    </KruPage>
  );
}
