import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Pill, Text, TextLink } from '@/components/bee';
import { AuthIntro, Field } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi } from '@/lib/kru-api';

/** Reset password (#47): reads ?token= from URL and sets a new password (min 8 chars). */
export default function ResetPassword() {
  const { token, error: urlError } = useLocalSearchParams<{ token?: string; error?: string }>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [tokenInvalid, setTokenInvalid] = useState(!token || urlError === 'INVALID_TOKEN');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (!token) {
      setTokenInvalid(true);
      return;
    }
    if (password.length < 8) {
      setError('รหัสผ่านอย่างน้อย 8 ตัว');
      return;
    }
    if (password !== confirm) {
      setError('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await kruApi.resetPassword(password, token);
      setDone(true);
    } catch (e) {
      const code = e instanceof ApiError ? e.code.toLowerCase() : '';
      if (code === 'invalid_reset_token' || code === 'invalid_token' || code === 'token_expired') {
        setTokenInvalid(true);
      } else {
        setError(errorMessage(e, 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ ลองอีกครั้ง'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <KruPage auth="login" testID="kru-reset-password">
      <View className="flex-row flex-wrap items-center gap-10 py-4 md:py-14">
        <AuthIntro sticker="bee-ready" />
        <Card tone="white" size="card" className="min-w-full flex-1 gap-4 sm:min-w-[300px] md:max-w-[480px] md:p-8">
          <Pill>ตั้งรหัสผ่านใหม่</Pill>
          {done ? (
            <View className="gap-4" testID="reset-success-card">
              <Text variant="h4">เปลี่ยนรหัสผ่านแล้ว</Text>
              <Text>คุณสามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที</Text>
              <Button href="/kru/login" variant="honey" label="ไปหน้าเข้าสู่ระบบ" testID="reset-go-login" />
            </View>
          ) : tokenInvalid ? (
            <View className="gap-4" testID="reset-invalid-card">
              <Text variant="h4">ลิงก์ไม่ถูกต้องหรือหมดอายุ</Text>
              <Text variant="small" tone="muted">
                ลิงก์ตั้งรหัสผ่านใหม่ใช้ได้ครั้งเดียวและมีอายุ 1 ชั่วโมง กรุณาขอลิงก์ใหม่อีกครั้ง
              </Text>
              <Button href="/kru/forgot-password" variant="honey" label="ขอลิงก์ตั้งรหัสผ่านใหม่" />
              <View className="items-center">
                <TextLink href="/kru/login" label="กลับหน้าเข้าสู่ระบบ" />
              </View>
            </View>
          ) : (
            <>
              <Text variant="h4">กรอกรหัสผ่านใหม่</Text>
              <Field
                label="รหัสผ่านใหม่"
                value={password}
                onChange={setPassword}
                placeholder="อย่างน้อย 8 ตัว"
                secure
                testID="reset-password"
              />
              <Field
                label="ยืนยันรหัสผ่านใหม่"
                value={confirm}
                onChange={setConfirm}
                placeholder="พิมพ์รหัสผ่านเดิมอีกครั้ง"
                secure
                testID="reset-confirm"
              />
              {error ? (
                <Text variant="small" tone="danger" testID="reset-error">
                  {error}
                </Text>
              ) : null}
              <Button
                block
                size="md"
                variant="honey"
                label="บันทึกรหัสผ่านใหม่"
                busy={busy}
                onPress={() => void submit()}
                testID="reset-submit"
              />
            </>
          )}
        </Card>
      </View>
    </KruPage>
  );
}
