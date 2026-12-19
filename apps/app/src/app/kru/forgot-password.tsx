import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Sticker, Text, TextLink } from '@/components/bee';
import { AuthIntro, Field } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { kruApi } from '@/lib/kru-api';

/** Seconds before the link can be asked for again. */
const RESEND_WAIT = 60;

/**
 * Forgot password (#47), approved flow (L, 2026-12-19): the log-in card asks for the email, then
 * "เช็กอีเมลของคุณ" with a resend that opens after 60 s. The answer never says whether an account exists.
 */
export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async (addr: string) => {
    setBusy(true);
    try {
      await kruApi.requestPasswordReset(addr, '/kru/reset-password');
    } catch {
      // Never leak whether an account exists for this address.
    } finally {
      setBusy(false);
      setSentTo(addr);
      setWait(RESEND_WAIT);
    }
  };

  const submit = () => {
    const addr = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(addr)) {
      setError('กรอกอีเมลให้ถูกต้อง');
      return;
    }
    setError('');
    void send(addr);
  };

  return (
    <KruPage auth="login" testID="kru-forgot-password">
      <View className="flex-row flex-wrap items-center gap-10 py-4 md:py-14">
        <AuthIntro />
        <Card tone="white" size="card" className="min-w-full flex-1 gap-3 sm:min-w-[300px] md:max-w-[480px] md:p-8">
          {sentTo ? (
            <View className="gap-3" testID="forgot-sent-card">
              <View className="items-center">
                <Sticker name="bee-contact-envelope" size={120} />
              </View>
              <Text variant="h4" className="text-center">
                เช็กอีเมลของคุณ
              </Text>
              <Text tone="muted" className="text-center">{`ลิงก์อยู่ใน ${sentTo} แล้ว`}</Text>
              <Button
                block
                size="md"
                variant="outline"
                label={wait > 0 ? `ส่งอีกครั้ง (ได้ใน ${wait} วินาที)` : 'ส่งอีกครั้ง'}
                disabled={wait > 0}
                busy={busy}
                onPress={() => void send(sentTo)}
                testID="forgot-retry"
              />
              <View className="items-center">
                <TextLink href="/kru/login" label="กลับไปเข้าสู่ระบบ" size="body" />
              </View>
            </View>
          ) : (
            <>
              <Text variant="h4">ลืมรหัสผ่าน?</Text>
              <Text tone="muted">ใส่อีเมลที่สมัครไว้ แล้วตั้งรหัสใหม่ได้เลย</Text>
              <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" error={error || undefined} testID="forgot-email" />
              <Button block size="md" variant="honey" label="ส่งลิงก์" busy={busy} onPress={submit} testID="forgot-submit" />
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
