import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Pill, Text, TextLink } from '@/components/bee';
import { AuthIntro, Field } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { kruApi } from '@/lib/kru-api';

/** Forgot password (#47): requests a reset link and always shows a generic Thai confirmation. */
export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    const addr = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(addr)) {
      setError('กรอกอีเมลให้ถูกต้อง');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await kruApi.requestPasswordReset(addr, '/kru/reset-password');
    } catch {
      // Never leak whether an account exists for this address.
    } finally {
      setBusy(false);
      setSent(true);
    }
  };

  return (
    <KruPage auth="login" testID="kru-forgot-password">
      <View className="flex-row flex-wrap items-center gap-10 py-4 md:py-14">
        <AuthIntro sticker="bee-ready" />
        <Card tone="white" size="card" className="min-w-full flex-1 gap-4 sm:min-w-[300px] md:max-w-[480px] md:p-8">
          <Pill>ลืมรหัสผ่าน</Pill>
          {sent ? (
            <View className="gap-4" testID="forgot-sent-card">
              <Text variant="h4">ตรวจอีเมลของคุณ</Text>
              <Text>ถ้ามีบัญชีนี้ ระบบได้ส่งลิงก์รีเซ็ตรหัสผ่านไปแล้ว</Text>
              <Text variant="small" tone="muted">
                ลิงก์มีอายุ 1 ชั่วโมง หากไม่เห็นอีเมล ลองดูในโฟลเดอร์สแปม
              </Text>
              <View className="flex-row flex-wrap gap-3">
                <Button href="/kru/login" variant="honey" label="กลับหน้าเข้าสู่ระบบ" />
                <Button
                  variant="outline"
                  label="ส่งอีกครั้ง"
                  onPress={() => setSent(false)}
                  testID="forgot-retry"
                />
              </View>
            </View>
          ) : (
            <>
              <Text variant="h4">ตั้งรหัสผ่านใหม่</Text>
              <Text variant="small" tone="muted">
                กรอกอีเมลที่ใช้สมัคร เราจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปให้
              </Text>
              <Field
                label="อีเมล"
                value={email}
                onChange={setEmail}
                placeholder="you@example.com"
                error={error || undefined}
                testID="forgot-email"
              />
              <Button
                block
                size="md"
                variant="honey"
                label="ส่งลิงก์รีเซ็ตรหัสผ่าน"
                busy={busy}
                onPress={() => void submit()}
                testID="forgot-submit"
              />
              <View className="items-center">
                <TextLink href="/kru/login" label="กลับไปเข้าสู่ระบบ" size="body" />
              </View>
            </>
          )}
        </Card>
      </View>
    </KruPage>
  );
}
