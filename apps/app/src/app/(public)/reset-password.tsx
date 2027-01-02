import { WEAK_PASSWORD_MESSAGE, isWeakPassword } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Sticker, Text, TextLink } from '@/components/bee';
import { AuthIntro, Field } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { ApiError } from '@/lib/api';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { showDone } from '@/lib/kru-toast';

const RESET_TOKEN_STORAGE_KEY = 'br-reset-token';

function readStoredResetToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage?.getItem(RESET_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function clearStoredResetToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(RESET_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/** Reset password (#47): reads ?token= from URL or pre-paint sessionStorage handoff, scrubs URL, and sets a new password (min 8 chars). */
export default function ResetPassword() {
  const { token: urlToken, error: urlError } = useLocalSearchParams<{ token?: string; error?: string }>();
  const [token, setToken] = useState<string>(() => (typeof urlToken === 'string' ? urlToken : ''));
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [tokenInvalid, setTokenInvalid] = useState(() => urlError === 'INVALID_TOKEN');
  const [tokenChecked, setTokenChecked] = useState(() => Boolean(urlToken) || urlError === 'INVALID_TOKEN');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location?.search ?? '');
    const fromUrl = (typeof urlToken === 'string' && urlToken) || sp.get('token') || '';
    const errFromUrl = urlError || sp.get('error') || '';
    const fromStorage = fromUrl ? '' : readStoredResetToken();
    const resolved = fromUrl || fromStorage;
    if (errFromUrl === 'INVALID_TOKEN') {
      clearStoredResetToken();
      setToken('');
      setTokenInvalid(true);
    } else if (resolved) {
      if (fromUrl) {
        clearStoredResetToken();
        setToken(fromUrl);
      } else {
        setToken((cur) => cur || fromStorage);
      }
      setTokenInvalid(false);
    } else {
      setTokenInvalid((cur) => cur || true);
    }
    setTokenChecked(true);
    if (typeof window.history?.replaceState === 'function' && (sp.has('token') || sp.has('error'))) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [urlToken, urlError]);

  const submit = async () => {
    if (!token) {
      clearStoredResetToken();
      setTokenInvalid(true);
      return;
    }
    if (password.length < 8) {
      setError('รหัสผ่านอย่างน้อย 8 ตัว');
      return;
    }
    if (isWeakPassword(password)) {
      setError(WEAK_PASSWORD_MESSAGE);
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
      clearStoredResetToken();
      // Approved: back on log-in with the cocoa toast.
      showDone('เปลี่ยนรหัสผ่านแล้ว', 'เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
      router.replace('/login');
    } catch (e) {
      const code = e instanceof ApiError ? e.code.toLowerCase() : '';
      if (code === 'invalid_reset_token' || code === 'invalid_token' || code === 'token_expired') {
        clearStoredResetToken();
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
        <AuthIntro />
        <Card tone="white" size="card" className="min-w-full flex-1 gap-3 sm:min-w-[300px] md:max-w-[480px] md:p-8">
          {!tokenChecked ? null : tokenInvalid ? (
            <View className="gap-3" testID="reset-invalid-card">
              <View className="items-center">
                <Sticker name="prop-alarm-clock" size={110} />
              </View>
              <Text variant="h4" className="text-center">
                ลิงก์หมดอายุแล้ว
              </Text>
              <Text tone="muted" className="text-center">
                กดด้านล่าง เราส่งอันใหม่ให้ทันที
              </Text>
              <Button block size="md" variant="honey" href="/forgot-password" label="ขอลิงก์ใหม่" testID="reset-new-link" />
              <View className="items-center">
                <TextLink href="/login" label="กลับไปเข้าสู่ระบบ" size="body" />
              </View>
            </View>
          ) : (
            <>
              <Text variant="h4">ตั้งรหัสผ่านใหม่</Text>
              <Field label="รหัสผ่านใหม่" value={password} onChange={setPassword} placeholder="อย่างน้อย 8 ตัว" secure testID="reset-password" />
              <Field label="ยืนยันรหัสผ่านใหม่" value={confirm} onChange={setConfirm} secure testID="reset-confirm" />
              {error ? (
                <Text variant="small" tone="danger" testID="reset-error">
                  {error}
                </Text>
              ) : null}
              <Button block size="md" variant="honey" label="บันทึกรหัสผ่าน" busy={busy} onPress={() => void submit()} testID="reset-submit" />
            </>
          )}
        </Card>
      </View>
    </KruPage>
  );
}
