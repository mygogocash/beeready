import { AUTH_BASE_PATH, type FeaturesResponse, type FirebaseWebConfig, isSafeHttpsUrl } from '@beeready/shared';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { useInAppGate } from '@/components/account/me-account-section';
import { Art, Button, Highlight, Sticker, type StickerName, Text, TextField } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { Fx, Twinkles } from '@/components/free/motion';
import { ApiError, api } from '@/lib/api';
import { getApiOrigin, nativeClientHeaders } from '@/lib/config';
import {
  clearPhoneRecaptcha,
  firebasePhoneErrorMessage,
  normalizeThaiPhone,
  type PhoneConfirmationHandle,
  sendPhoneOtp,
} from '@/lib/firebase-phone';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { getKruMe, kruSignedIn, refreshKruMe } from '@/lib/kru-hooks';
import { toastError } from '@/lib/kru-toast';
import { cancelLiffAutoLogin, clearLiffSignedOut } from '@/lib/liff-auto-login';
import { isLikelyLiffClient, loadLiff } from '@/lib/liff-state';
import { secureRandomHex } from '@/lib/random-hex';
import { sha256Hex } from '@/lib/sha256';

const NATIVE_CALLBACK_PREFIX = 'beeready://auth-callback';
const REDIRECT_HOSTS = new Set([
  'accounts.google.com',
  'access.line.me',
  'appleid.apple.com',
  'checkout.stripe.com',
]);

const SAFE_RELATIVE_REDIRECT_RE = /^\/(?!\/|\\)[^\u0000-\u001f\u007f]*$/;

export function safeExternalRedirect(url: string, allowedHosts: readonly string[] = [...REDIRECT_HOSTS]): string {
  if (SAFE_RELATIVE_REDIRECT_RE.test(url)) {
    const origin = typeof window !== 'undefined' && typeof window.location?.origin === 'string' ? window.location.origin : 'https://beeready.invalid';
    const resolved = new URL(url, origin);
    if (resolved.origin !== origin) throw new Error('unsafe_redirect');
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  }
  if (!isSafeHttpsUrl(url)) throw new Error('unsafe_redirect');
  const parsed = new URL(url);
  if (parsed.username || parsed.password) throw new Error('unsafe_redirect');
  const sameOrigin = typeof window !== 'undefined' && typeof window.location?.origin === 'string' && parsed.origin === window.location.origin;
  if (!sameOrigin && (parsed.port || !allowedHosts.includes(parsed.hostname.toLowerCase()))) throw new Error('unsafe_redirect');
  return parsed.toString();
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const n = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64URL_ALPHABET[(n >> 18) & 63];
    out += BASE64URL_ALPHABET[(n >> 12) & 63];
    if (b1 !== undefined) out += BASE64URL_ALPHABET[(n >> 6) & 63];
    if (b2 !== undefined) out += BASE64URL_ALPHABET[n & 63];
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Computes RFC 7636 S256 PKCE `code_challenge = base64url(SHA-256(verifier))`.
 * Uses WebCrypto `crypto.subtle.digest` when available and falls back to the pure-JS FIPS 180-4
 * `sha256Hex` helper on runtimes without `crypto.subtle` (e.g. Hermes on native iOS/Android).
 */
export async function computePkceChallenge(codeVerifier: string): Promise<string> {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle?.digest === 'function' &&
    typeof TextEncoder !== 'undefined'
  ) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
    return bytesToBase64Url(new Uint8Array(digest));
  }
  return bytesToBase64Url(hexToBytes(sha256Hex(codeVerifier)));
}

async function postAuthJson<T>(path: string, body: unknown): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(`${getApiOrigin()}${AUTH_BASE_PATH}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...nativeClientHeaders() },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const o = (data ?? {}) as { error?: unknown; code?: unknown };
    throw new ApiError(res.status, String(o.error ?? o.code ?? res.statusText));
  }
  return { data: data as T, headers: res.headers };
}

/**
 * Opens an external auth session on native iOS/Android (`ASWebAuthenticationSession` /
 * Chrome Custom Tabs), binds the flow with S256 PKCE (`code_challenge` -> `codeVerifier`),
 * captures `beeready://auth-callback?code=...`, and exchanges the single-use handoff code for a
 * real BeeReady session cookie.
 */
export async function startNativeBrowserAuth(path: string): Promise<boolean> {
  const origin = getApiOrigin();
  const codeVerifier = secureRandomHex(32);
  const codeChallenge = await computePkceChallenge(codeVerifier);
  const sep = path.includes('?') ? '&' : '?';
  const startUrl = `${origin}${path}${sep}code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;
  const result = await WebBrowser.openAuthSessionAsync(startUrl, NATIVE_CALLBACK_PREFIX);
  if (result.type !== 'success' || !result.url) return false;
  let code: string | null = null;
  let error: string | null = null;
  try {
    const parsed = new URL(result.url);
    code = parsed.searchParams.get('code');
    error = parsed.searchParams.get('error');
  } catch {
    error = 'invalid_callback';
  }
  if (error || !code) {
    toastError(null, 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองอีกครั้ง');
    return false;
  }
  const { headers } = await postAuthJson<{ ok: boolean; user: { id: string; name: string; email: string } }>(
    '/native/exchange',
    { code, codeVerifier },
  );
  const evicted = Number(headers.get('X-Bee-Sessions-Evicted') ?? '0');
  if (Number.isFinite(evicted) && evicted > 0) {
    void import('@/lib/kru-toast').then((m) => m.showDone('เข้าสู่ระบบแล้ว', 'ออกจากเครื่องเก่าให้แล้ว'));
  }
  kruSignedIn();
  await refreshKruMe().catch(() => undefined);
  router.replace('/kru');
  return true;
}

/** Shared phone SMS OTP form (Firebase Phone Auth on Web, and hosted inside native auth session). */
export function PhoneLoginForm({
  firebaseConfig,
  enabled,
  nativeHandoff = false,
  codeChallenge,
  onSuccess,
}: {
  firebaseConfig: FirebaseWebConfig | null;
  enabled: boolean;
  nativeHandoff?: boolean;
  codeChallenge?: string;
  onSuccess?: (code?: string) => void;
}) {
  const rawId = useId();
  const recaptchaId = `bee-recaptcha-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<PhoneConfirmationHandle | null>(null);

  useEffect(() => () => clearPhoneRecaptcha(), []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendOtp = async () => {
    setError('');
    if (!enabled || !firebaseConfig) {
      setError('การเข้าสู่ระบบด้วยเบอร์โทรศัพท์ยังไม่เปิดใช้งาน');
      return;
    }
    const e164 = normalizeThaiPhone(phone);
    if (!e164) {
      setError('กรุณากรอกเบอร์มือถือไทย 10 หลัก (เช่น 081-234-5678)');
      return;
    }
    setBusy(true);
    try {
      confirmRef.current = await sendPhoneOtp(firebaseConfig, e164, recaptchaId);
      setSentTo(e164);
      setOtp('');
      setCooldown(60);
    } catch (err) {
      setError(firebasePhoneErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async () => {
    setError('');
    const cleanOtp = otp.replace(/\D/g, '');
    if (cleanOtp.length !== 6) {
      setError('กรุณากรอกรหัส OTP 6 หลัก');
      return;
    }
    if (!confirmRef.current) {
      setError('กรุณากดส่งรหัส OTP ใหม่อีกครั้ง');
      return;
    }
    setBusy(true);
    cancelLiffAutoLogin();
    try {
      const idToken = await confirmRef.current.confirm(cleanOtp);
      const res =
        nativeHandoff && codeChallenge
          ? (
              await postAuthJson<{ ok: boolean; code?: string; user?: { id: string; name: string; email: string } }>(
                '/phone/firebase',
                { idToken, native: true, codeChallenge },
              )
            ).data
          : await kruApi.signInPhoneFirebase(idToken, nativeHandoff);
      if (nativeHandoff) {
        onSuccess?.(res.code);
        return;
      }
      kruSignedIn();
      await refreshKruMe().catch(() => undefined);
      if (onSuccess) onSuccess();
      else router.replace('/kru');
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && String((err as { code: unknown }).code).startsWith('auth/')) {
        setError(firebasePhoneErrorMessage(err));
      } else {
        setError(errorMessage(err, 'ยืนยันรหัส OTP ไม่สำเร็จ กรุณาลองอีกครั้ง'));
      }
    } finally {
      setBusy(false);
    }
  };

  if (!enabled || !firebaseConfig) {
    return (
      <Text variant="small" tone="muted" testID="phone-login-disabled">
        ระบบเข้าสู่ระบบด้วยเบอร์โทรศัพท์ยังไม่พร้อมใช้งาน กรุณาใช้อีเมล Google หรือ LINE
      </Text>
    );
  }

  return (
    <View className="gap-3" testID="phone-login-form">
      {Platform.OS === 'web' ? <View nativeID={recaptchaId} /> : null}
      {!sentTo ? (
        <>
          <TextField
            label="เบอร์โทรศัพท์ (ไทย)"
            value={phone}
            onChange={setPhone}
            placeholder="081-234-5678"
            keyboardType="phone-pad"
            testID="login-phone-input"
          />
          {error ? (
            <Text variant="small" tone="danger" testID="login-phone-error">
              {error}
            </Text>
          ) : null}
          <Button block size="md" variant="honey" label="ส่งรหัส OTP" onPress={() => void sendOtp()} busy={busy} testID="login-phone-send" />
        </>
      ) : (
        <>
          <Text variant="small" tone="muted">
            {`ส่งรหัส OTP 6 หลักไปที่ ${sentTo} แล้ว`}
          </Text>
          <TextField
            label="รหัส OTP"
            value={otp}
            onChange={setOtp}
            placeholder="123456"
            keyboardType="number-pad"
            testID="login-phone-otp"
          />
          {error ? (
            <Text variant="small" tone="danger" testID="login-phone-error">
              {error}
            </Text>
          ) : null}
          <Button block size="md" variant="honey" label="ยืนยันและเข้าสู่ระบบ" onPress={() => void verifyOtp()} busy={busy} testID="login-phone-verify" />
          <View className="flex-row items-center justify-between gap-2">
            <Button
              variant="outline"
              size="sm"
              label={cooldown > 0 ? `ส่งใหม่ (${cooldown} วิ)` : 'ส่งรหัสอีกครั้ง'}
              disabled={cooldown > 0 || busy}
              onPress={() => void sendOtp()}
              testID="login-phone-resend"
            />
            <Button
              variant="outline"
              size="sm"
              label="เปลี่ยนเบอร์"
              disabled={busy}
              onPress={() => {
                clearPhoneRecaptcha();
                confirmRef.current = null;
                setSentTo(null);
                setOtp('');
                setError('');
              }}
              testID="login-phone-change"
            />
          </View>
        </>
      )}
    </View>
  );
}

/**
 * Shared by log-in and register: LINE, Google, optional Phone, and Sign in with Apple on all platforms.
 * `part` splits them on the phone sign-up page: LINE above the form, the rest under it.
 */
export function SocialButtons({ verb, showPhone = false, part = 'all' }: { verb: 'เข้าสู่ระบบ' | 'สมัคร'; showPhone?: boolean; part?: 'all' | 'line' | 'rest' }) {
  const [features, setFeatures] = useState<FeaturesResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inApp = useInAppGate();

  useEffect(() => {
    api.features().then(setFeatures, () => setFeatures(null));
  }, []);

  const lineOn = features?.line === true;
  const googleOn = features !== null && features.google !== false;
  const phoneOn = features?.phone === true;
  const appleOn = Platform.OS === 'ios' ? features?.apple === true : features?.appleWeb === true;

  const go = async (provider: 'line' | 'google') => {
    cancelLiffAutoLogin();
    if (Platform.OS !== 'web') {
      setBusy(provider);
      try {
        await startNativeBrowserAuth(`/api/auth/native/start?provider=${provider}`);
      } catch (e) {
        toastError(e, `${verb}ด้วย ${provider === 'line' ? 'LINE' : 'Google'} ไม่สำเร็จ ลองอีกครั้ง`);
      } finally {
        setBusy(null);
      }
      return;
    }
    if (provider === 'google' && inApp.block()) return;
    setBusy(provider);
    try {
      if (provider === 'line') {
        clearLiffSignedOut();
        cancelLiffAutoLogin();
        if (isLikelyLiffClient()) {
          const { getLiffTokens, isInsideLineClient } = await loadLiff();
          if (isInsideLineClient()) {
            const tokens = getLiffTokens();
            if (tokens?.idToken) {
              await kruApi.signInLineLiff(tokens.idToken, tokens.nonce);
              kruSignedIn();
              await refreshKruMe().catch(() => undefined);
              const loaded = getKruMe();
              router.replace(loaded && !loaded.profile ? '/register?step=1' : '/kru');
              return;
            }
          }
        }
      }
      const { url } = await kruApi.signInSocialUrl(provider, '/kru');
      window.location.assign(safeExternalRedirect(url, [provider === 'line' ? 'access.line.me' : 'accounts.google.com']));
    } catch (e) {
      setBusy(null);
      toastError(e, `${verb}ด้วย ${provider === 'line' ? 'LINE' : 'Google'} ไม่สำเร็จ ลองอีกครั้ง`);
    }
  };

  const goPhone = async () => {
    cancelLiffAutoLogin();
    if (Platform.OS !== 'web') {
      setBusy('phone');
      try {
        await startNativeBrowserAuth('/phone-auth?native=1');
      } catch (e) {
        toastError(e, `${verb}ด้วยเบอร์โทรศัพท์ไม่สำเร็จ ลองอีกครั้ง`);
      } finally {
        setBusy(null);
      }
      return;
    }
    router.push('/phone-auth');
  };

  const goApple = async () => {
    cancelLiffAutoLogin();
    setBusy('apple');
    if (Platform.OS === 'web') {
      try {
        const { url } = await kruApi.signInSocialUrl('apple', '/kru');
        window.location.assign(safeExternalRedirect(url, ['appleid.apple.com']));
      } catch (e) {
        setBusy(null);
        toastError(e, `${verb}ด้วย Apple ไม่สำเร็จ ลองอีกครั้ง`);
      }
      return;
    }
    if (Platform.OS === 'android') {
      try {
        await startNativeBrowserAuth('/api/auth/native/start?provider=apple');
      } catch (e) {
        toastError(e, `${verb}ด้วย Apple ไม่สำเร็จ ลองอีกครั้ง`);
      } finally {
        setBusy(null);
      }
      return;
    }
    try {
      const AppleAuthentication = await import('expo-apple-authentication');
      const available = await AppleAuthentication.isAvailableAsync();
      if (!available) {
        toastError(null, 'อุปกรณ์นี้ยังไม่รองรับ Sign in with Apple');
        return;
      }
      const rawNonce = secureRandomHex(32);
      const hashedNonce = sha256Hex(rawNonce);
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      });
      if (!cred.identityToken) {
        toastError(null, 'ไม่พบโทเค็นยืนยันตัวตนจาก Apple กรุณาลองอีกครั้ง');
        return;
      }
      await kruApi.signInAppleIdToken(cred.identityToken, rawNonce);
      kruSignedIn();
      await refreshKruMe().catch(() => undefined);
      router.replace('/kru');
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '';
      if (code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED') return;
      toastError(e, `${verb}ด้วย Apple ไม่สำเร็จ ลองอีกครั้ง`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View className="gap-2">
      {part === 'rest' ? null : (
        <Button
          block
          size="md"
          icon={<Icon name="line" size={20} />}
          // At the top of the phone sign-up it is the first thing seen: no "soon" while the settings are still loading.
          label={`${verb}ด้วย LINE${lineOn || (part === 'line' && !features) ? '' : ' (เร็ว ๆ นี้)'}`}
          disabled={!lineOn}
          busy={busy === 'line'}
          onPress={() => void go('line')}
          testID="signin-line"
        />
      )}
      {part === 'line' ? null : (
        <>
          <Button
            block
            size="md"
            variant="outline"
            icon={<Icon name="google" size={18} />}
            label={`${verb}ด้วย Google${googleOn ? '' : ' (เร็ว ๆ นี้)'}`}
            disabled={!googleOn}
            busy={busy === 'google'}
            onPress={() => void go('google')}
            testID="signin-google"
          />
          {showPhone ? (
            <Button
              block
              size="md"
              variant="outline"
              icon={<Icon name="phone" size={18} color="#2B1A10" />}
              label={`${verb}ด้วยเบอร์โทรศัพท์${phoneOn ? '' : ' (เร็ว ๆ นี้)'}`}
              disabled={!phoneOn}
              busy={busy === 'phone'}
              onPress={() => void goPhone()}
              testID="signin-phone"
            />
          ) : null}
          <Button
            block
            size="md"
            variant="outline"
            icon={<Icon name="apple" size={18} color="#2B1A10" />}
            label={`${verb}ด้วย Apple${appleOn ? '' : ' (เร็ว ๆ นี้)'}`}
            disabled={!appleOn}
            busy={busy === 'apple'}
            onPress={() => void goApple()}
            testID="signin-apple"
          />
        </>
      )}
      {inApp.sheet}
    </View>
  );
}

/** A thin line with "หรือ" in the middle: between the default email method and the optional ones. */
export function OrDivider() {
  return (
    <View className="flex-row items-center gap-3" accessibilityRole="none">
      <View className="h-px flex-1 bg-cocoa-200" />
      <Text variant="small" tone="muted">
        หรือ
      </Text>
      <View className="h-px flex-1 bg-cocoa-200" />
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
  labelRight,
}: {
  labelRight?: ReactNode;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string;
  secure?: boolean;
  testID?: string;
}) {
  return <TextField label={label} labelRight={labelRight} value={value} onChange={onChange} placeholder={placeholder} error={error} secure={secure} testID={testID} />;
}

/**
 * Left side of log-in and register: name tag, headline, one line, and a bee from the sticker set
 * (log-in waves hello; register shows the free-trial sign). It replaced the old login art.
 * `motion` (log-in, L 2026-12-20): the lines rise in one by one and the bee pops in with
 * twinkling stars, the same motion as the landing page and the free exam.
 * `art="banner"` (log-in, L 2026-12-21): the desk picture (Art "login") instead of the bee, and the
 * column starts level with the top of the card.
 */
export function AuthIntro({ sticker = 'bee-wave', pinned, motion, art }: { sticker?: StickerName; pinned?: boolean; motion?: boolean; art?: 'banner' }) {
  const lines = [
    <Highlight key="h" size="h2">BeeReady</Highlight>,
    <Text key="t" variant="h3">เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว</Text>,
    <Text key="p">เรียนสั้น ๆ ฝึกทำโจทย์ แล้วดูว่าต้องเน้นตรงไหน ครบทั้งภาค ก ข และ ค ในที่เดียว</Text>,
  ];
  return (
    <View className={`hidden min-w-full flex-1 gap-4 sm:flex sm:min-w-[280px] ${pinned ? 'md:sticky md:top-6 md:self-start' : art ? '' : 'justify-center'}`}>
      {lines}
      <View className="hidden items-center md:flex">
        {art === 'banner' ? (
          <Art name="login" width={540} motion testID="login-art" />
        ) : motion ? (
          <Fx kind="pop" delay={120} style={{ alignItems: 'center' }}>
            <Sticker name={sticker} size={380} float />
            <Twinkles spots={[[6, 12, 30], [88, 6, 22], [94, 58, 28], [2, 66, 20, '#7CCBF5'], [50, -2, 18]]} />
          </Fx>
        ) : (
          <Sticker name={sticker} size={380} float />
        )}
      </View>
    </View>
  );
}
