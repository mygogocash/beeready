import type { FeaturesResponse } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { AuthIntro, OrDivider, Field, PhoneLoginForm, SocialButtons, startNativeBrowserAuth } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { Fx, FxStyle } from '@/components/free/motion';
import { Art, Button, Card, Text, TextLink } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { ApiError, api } from '@/lib/api';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { getKruMe, kruSignedIn, refreshKruMe } from '@/lib/kru-hooks';
import { toastError } from '@/lib/kru-toast';
import { cancelLiffAutoLogin, useLiffAutoLoginState } from '@/lib/liff-auto-login';
import { useTrialDays } from '@/lib/trial-days';

export default function Login() {
  const trialDays = useTrialDays();
  const liffAutoState = useLiffAutoLoginState();
  const { signin, deleted, verified, error: linkError } = useLocalSearchParams<{ signin?: string; deleted?: string; verified?: string; error?: string }>();
  const [features, setFeatures] = useState<FeaturesResponse | null>(null);
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [nativePhoneBusy, setNativePhoneBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mounted, setMounted] = useState(false);
  const [error, setError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const resendUntil = useRef(0);
  const [resendMsg, setResendMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setMounted(true);
    // One retry: a failed features call used to leave LINE, Google and Apple as "เร็ว ๆ นี้" for good.
    api.features().then(
      (f) => {
        if (alive) setFeatures(f);
      },
      () => {
        if (!alive) return;
        setFeatures(null);
        retryTimer = setTimeout(() => {
          api.features().then(
            (f) => {
              if (alive) setFeatures(f);
            },
            () => undefined,
          );
        }, 3000);
      },
    );
    // Already signed in (an old bookmark, the back button): go home instead of showing the form.
    // A visit that carries a notice (just verified, just deleted, sign-in error) stays.
    if (!signin && !deleted && !verified) {
      void refreshKruMe().then(
        () => {
          if (alive && getKruMe()?.profile) router.replace('/kru');
        },
        () => undefined,
      );
    }
    return () => {
      alive = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    if (signin === 'error') setError((prev) => prev || 'เข้าสู่ระบบไม่สำเร็จ ลองอีกครั้ง');
  }, [signin]);
  // An invalid or expired verification link comes back as ?verified=1&error=...: say so, never "verified".
  useEffect(() => {
    if (linkError && verified === '1') {
      setUnverified(true);
      setError((prev) => prev || 'ลิงก์ยืนยันอีเมลไม่ถูกต้องหรือหมดอายุแล้ว กรอกอีเมลแล้วกดส่งอีเมลยืนยันอีกครั้ง');
    }
  }, [linkError, verified]);

  const launchNativePhone = async () => {
    setNativePhoneBusy(true);
    try {
      await startNativeBrowserAuth('/phone-auth?native=1');
    } catch (e) {
      toastError(e, 'เข้าสู่ระบบด้วยเบอร์โทรศัพท์ไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setNativePhoneBusy(false);
    }
  };
  const submit = async () => {
    cancelLiffAutoLogin();
    // Sign-up asks for a username first, so people type it here too: say what goes in this box.
    if (!email.includes('@')) {
      setError('');
      setUnverified(false);
      setResendMsg(null);
      setEmailError(email.trim() ? 'ใช้อีเมลที่สมัครไว้นะ ไม่ใช่ชื่อผู้ใช้' : 'ใส่อีเมลที่สมัครไว้นะ');
      return;
    }
    setBusy(true);
    setError('');
    setUnverified(false);
    setResendMsg(null);
    try {
      await kruApi.signInEmail({ email: email.trim(), password });
    } catch (e) {
      const code = e instanceof ApiError ? e.code.toLowerCase() : '';
      if (code === 'email_not_verified') {
        setUnverified(true);
        setError('ยังไม่ได้ยืนยันอีเมล กรุณากดลิงก์ในอีเมลก่อนเข้าสู่ระบบ หรือกดส่งอีเมลยืนยันอีกครั้ง');
      } else {
        setError(errorMessage(e, 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'));
      }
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
  const resend = async () => {
    const addr = email.trim();
    if (!addr || resendBusy || Date.now() < resendUntil.current) return;
    resendUntil.current = Date.now() + 30_000; // one link at a time: wait 30 s before the next one
    setResendBusy(true);
    setResendMsg(null);
    try {
      await kruApi.resendVerification(addr, '/login?verified=1');
      setResendMsg(`ส่งลิงก์ยืนยันไปที่ ${addr} แล้ว กรุณาตรวจกล่องข้อความและโฟลเดอร์สแปม`);
    } catch (e) {
      setResendMsg(errorMessage(e, 'ส่งอีเมลยืนยันไม่สำเร็จ ลองอีกครั้ง'));
    } finally {
      setResendBusy(false);
    }
  };
  const notice = !mounted ? null : verified === '1' && !linkError ? 'verified' : deleted === '1' ? 'deleted' : null;
  return (
    <KruPage auth="login" ssr testID="kru-login">
      <FxStyle />
      {notice === 'verified' ? (
        <Card testID="email-verified" tone="cream" size="box" outline={false} className="gap-1" accessibilityRole="alert">
          <Text variant="h4">ยืนยันอีเมลแล้ว</Text>
          <Text variant="small">เข้าสู่ระบบด้วยอีเมลและรหัสผ่านที่ตั้งไว้ แล้วเราจะพาไปทำขั้นต่อไป</Text>
        </Card>
      ) : null}
      {notice === 'deleted' ? (
        <Card testID="account-deleted" tone="cream" size="box" outline={false} className="gap-1" accessibilityRole="alert">
          <Text variant="h4">ลบบัญชีและข้อมูลแล้ว</Text>
          <Text variant="small">ข้อมูลของคุณถูกลบออกจาก BeeReady และจากเครื่องนี้แล้ว ส่วนที่ค้างในระบบ ระบบจะลองลบซ้ำทุกชั่วโมงจนกว่าจะลบเสร็จ ขอบคุณที่เตรียมสอบกับเรา</Text>
        </Card>
      ) : null}
      {/* Phones (AuthIntro is hidden there): the log-in art between the header and the card. */}
      <View className="items-center sm:hidden">
        <Art name="login" width={210} motion testID="login-art" />
      </View>
      {/* Desktop: starts right under the header (L, 2026-12-23: "way too low"), or under a notice card. */}
      <View className={`flex-row flex-wrap items-start gap-6 md:gap-10 md:pb-14 ${notice ? '' : 'md:-mt-8'}`}>
        <AuthIntro motion art="banner" />
        <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-3 md:max-w-[480px] md:p-8">
          <Fx kind="rise" delay={200} style={{ gap: 12 }}>
            <Text variant="h4">เข้าสู่ระบบ</Text>
            {mounted && liffAutoState === 'pending' ? (
              <Card tone="cream" size="box" outline={false} testID="liff-autologin-banner">
                <Text variant="small">กำลังเข้าสู่ระบบด้วย LINE อัตโนมัติ…</Text>
              </Card>
            ) : null}
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button
                  block
                  size="sm"
                  variant={mode === 'email' ? 'dark' : 'outline'}
                  icon={<Icon name="mail" size={16} color={mode === 'email' ? '#FFFFFF' : '#2B1A10'} />}
                  label="อีเมล"
                  onPress={() => setMode('email')}
                  testID="login-tab-email"
                />
              </View>
              <View className="flex-1">
                <Button
                  block
                  size="sm"
                  variant={mode === 'phone' ? 'dark' : 'outline'}
                  icon={<Icon name="phone" size={16} color={mode === 'phone' ? '#FFFFFF' : '#2B1A10'} />}
                  label="เบอร์โทรศัพท์"
                  onPress={() => setMode('phone')}
                  testID="login-tab-phone"
                />
              </View>
            </View>
          </Fx>
          {mode === 'email' ? (
            <>
              <Fx kind="rise" delay={300} style={{ gap: 12 }}>
                <Field
                  label="อีเมล"
                  value={email}
                  onChange={(v) => {
                    setEmail(v);
                    setEmailError('');
                  }}
                  placeholder="you@example.com"
                  error={emailError}
                  testID="login-email"
                />
              </Fx>
              <Fx kind="rise" delay={400} style={{ gap: 12 }}>
                <Field
                  label="รหัสผ่าน"
                  value={password}
                  onChange={setPassword}
                  secure
                  testID="login-password"
                  labelRight={<TextLink href="/forgot-password" label="ลืมรหัสผ่าน?" testID="login-forgot" />}
                />
              </Fx>
              {error ? (
                <View className="gap-2">
                  <Text variant="small" tone="danger">
                    {error}
                  </Text>
                  {unverified ? (
                    <Button
                      variant="outline"
                      size="sm"
                      label="ส่งอีเมลยืนยันอีกครั้ง"
                      busy={resendBusy}
                      onPress={() => void resend()}
                      testID="login-resend-verify"
                    />
                  ) : null}
                  {resendMsg ? (
                    <Text variant="small" tone="muted" testID="login-resend-msg">
                      {resendMsg}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              <Fx kind="pop" delay={520}>
                <Button block size="md" variant="honey" label="เข้าสู่ระบบ" onPress={submit} busy={busy} testID="login-submit" />
              </Fx>
            </>
          ) : Platform.OS === 'web' ? (
            <PhoneLoginForm firebaseConfig={features?.firebase ?? null} enabled={features?.phone === true} />
          ) : (
            <View className="gap-3">
              <Text variant="small" tone="muted">
                ยืนยันเบอร์มือถือไทยด้วยรหัส OTP ผ่านหน้าต่างปลอดภัยของ BeeReady
              </Text>
              <Button
                block
                size="md"
                variant="honey"
                icon={<Icon name="phone" size={18} color="#2B1A10" />}
                label="ดำเนินการต่อด้วยเบอร์โทรศัพท์ (OTP)"
                busy={nativePhoneBusy}
                disabled={features?.phone !== true}
                onPress={() => void launchNativePhone()}
                testID="login-phone-native"
              />
            </View>
          )}
          <Fx kind="rise" delay={640} style={{ gap: 12 }}>
            <OrDivider />
            <SocialButtons verb="เข้าสู่ระบบ" />
            <View className="items-center">
              <TextLink href="/register" label={`สมัครเพื่อทดลองใช้ฟรี ${trialDays} วัน`} size="body" />
            </View>
          </Fx>
        </Card>
      </View>
    </KruPage>
  );
}
