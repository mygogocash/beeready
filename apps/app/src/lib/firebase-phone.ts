import type { FirebaseWebConfig } from '@beeready/shared';
import { Platform } from 'react-native';

/**
 * Pure Thai mobile number normalizer (`08x-xxx-xxxx`, `06x`, `09x`, `+66...`, `66...` -> `+66xxxxxxxxx`).
 * Safe on all platforms (web, iOS, Android, Hermes, SSR, Bun tests).
 */
export function normalizeThaiPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, '');
  if (/^\+66[689]\d{8}$/.test(cleaned)) return cleaned;
  if (/^66[689]\d{8}$/.test(cleaned)) return `+${cleaned}`;
  if (/^0[689]\d{8}$/.test(cleaned)) return `+66${cleaned.slice(1)}`;
  return null;
}

export interface PhoneConfirmationHandle {
  confirm: (code: string) => Promise<string>;
}

let activeVerifier: { clear: () => void } | null = null;

/** Clears any active invisible reCAPTCHA widget between OTP attempts or on unmount. */
export function clearPhoneRecaptcha(): void {
  if (activeVerifier) {
    try {
      activeVerifier.clear();
    } catch {
      // Ignore cleanup errors when DOM container has already unmounted.
    }
    activeVerifier = null;
  }
}

/**
 * Sends a Firebase Phone Auth SMS OTP on Web only.
 * Firebase SDK modules are dynamically imported so Hermes/native bundles never touch DOM APIs.
 */
export async function sendPhoneOtp(
  config: FirebaseWebConfig,
  phoneE164: string,
  containerId: string,
): Promise<PhoneConfirmationHandle> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('phone_web_only');
  }
  const [{ getApps, initializeApp }, { RecaptchaVerifier, getAuth, signInWithPhoneNumber }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ]);
  const app = getApps().find((a) => a.options.projectId === config.projectId) ?? initializeApp(config, `beeready-${config.projectId}`);
  const auth = getAuth(app);
  auth.languageCode = 'th';

  clearPhoneRecaptcha();
  const verifier = new RecaptchaVerifier(auth, containerId, { size: 'invisible' });
  activeVerifier = verifier;

  try {
    const confirmation = await signInWithPhoneNumber(auth, phoneE164, verifier);
    return {
      confirm: async (code: string) => {
        const cred = await confirmation.confirm(code.trim());
        const idToken = await cred.user.getIdToken(true);
        clearPhoneRecaptcha();
        return idToken;
      },
    };
  } catch (err) {
    clearPhoneRecaptcha();
    throw err;
  }
}

/** Maps common Firebase Phone Auth error codes into concise Thai user-facing messages. */
export function firebasePhoneErrorMessage(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
  switch (code) {
    case 'auth/invalid-phone-number':
      return 'เบอร์โทรศัพท์ไม่ถูกต้อง กรุณากรอกเบอร์มือถือไทย 10 หลัก (เช่น 081-234-5678)';
    case 'auth/too-many-requests':
      return 'ขอรหัส OTP บ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่';
    case 'auth/quota-exceeded':
      return 'โควตา SMS วันนี้เต็มแล้ว กรุณาเข้าสู่ระบบด้วยอีเมล Google หรือ LINE';
    case 'auth/invalid-verification-code':
      return 'รหัส OTP ไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่';
    case 'auth/code-expired':
      return 'รหัส OTP หมดอายุแล้ว กรุณากดส่งรหัสใหม่อีกครั้ง';
    case 'auth/captcha-check-failed':
      return 'การตรวจสอบความปลอดภัยไม่ผ่าน กรุณาลองใหม่อีกครั้ง';
    case 'auth/operation-not-allowed':
      return 'ระบบ OTP เบอร์โทรศัพท์ยังไม่เปิดใช้งานสำหรับพื้นที่นี้';
    default:
      return 'ส่งหรือยืนยันรหัส OTP ไม่สำเร็จ กรุณาลองอีกครั้ง';
  }
}
