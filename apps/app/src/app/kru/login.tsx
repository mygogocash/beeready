import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AuthIntro, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { Button, Card, Text, TextLink } from '@/components/bee';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { kruSignedIn, refreshKruMe } from '@/lib/kru-hooks';
import { useTrialDays } from '@/lib/trial-days';

export default function Login() {
  const trialDays = useTrialDays();
  const { signin, deleted, verified } = useLocalSearchParams<{ signin?: string; deleted?: string; verified?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(signin === 'error' ? 'เข้าสู่ระบบไม่สำเร็จ ลองอีกครั้ง' : '');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await kruApi.signInEmail({ email: email.trim(), password });
    } catch (e) {
      setError(errorMessage(e, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'));
      setBusy(false);
      return;
    }
    // Signed in: that answer is the one that counts. Loading the learner is separate: if it fails
    // (offline a moment), Home shows a retry instead of asking to sign in again. The learner shown
    // before (another account) is dropped first.
    kruSignedIn();
    await refreshKruMe().catch(() => undefined);
    setBusy(false);
    router.replace('/kru');
  };
  return (
    <KruPage auth="login" testID="kru-login">
      {verified === '1' ? (
        <Card testID="email-verified" tone="cream" size="box" outline={false} className="gap-1" accessibilityRole="alert">
          <Text variant="h4">ยืนยันอีเมลแล้ว</Text>
          <Text variant="small">เข้าสู่ระบบด้วยอีเมลและรหัสผ่านที่ตั้งไว้ แล้วเราจะพาไปทำขั้นต่อไป</Text>
        </Card>
      ) : null}
      {deleted === '1' ? (
        <Card testID="account-deleted" tone="cream" size="box" outline={false} className="gap-1" accessibilityRole="alert">
          <Text variant="h4">ลบบัญชีและข้อมูลแล้ว</Text>
          <Text variant="small">ข้อมูลของคุณถูกลบออกจาก BeeReady และจากเครื่องนี้แล้ว ส่วนที่ค้างในระบบ ระบบจะลองลบซ้ำทุกชั่วโมงจนกว่าจะลบเสร็จ ขอบคุณที่เตรียมสอบกับเรา</Text>
        </Card>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-10 py-4 md:py-6">
        <AuthIntro />
        <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-3 md:max-w-[480px] md:p-8">
          <Text variant="h4">เข้าสู่ระบบ</Text>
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
          <Button block size="md" variant="honey" label="เข้าสู่ระบบ" onPress={submit} busy={busy} testID="login-submit" />
          <View className="items-center">
            <TextLink href="/kru/register" label={`สมัครเพื่อทดลองใช้ฟรี ${trialDays} วัน`} size="body" />
          </View>
        </Card>
      </View>
    </KruPage>
  );
}
