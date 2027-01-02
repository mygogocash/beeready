import {
  DEFAULT_PRICING,
  PASS_DAYS,
  type PassPlan,
  type PromptPayOrder,
  SITE_CONFIG,
  SLIP_MAX_BYTES,
  bangkokDay,
  formatThaiDate,
  orderRef,
} from '@beeready/shared';
import type { Stripe, StripeElements, StripePaymentElement } from '@stripe/stripe-js';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Modal, Pressable, View } from 'react-native';

import { Art, Loading, NoticePopup, Sticker, SupportLink, TextField } from '@/components/bee';
import { Icon } from '@/components/icons';
import { LiffBrowserFallback } from '@/components/kru/liff-browser-fallback';
import { BackLink, KruPage } from '@/components/kru/page';
import { savePromptPayQr } from '@/components/kru/promptpay-qr-save';
import { ApiError, api } from '@/lib/api';
import { getKruMe, refreshKruMe, useKruMe } from '@/lib/kru-hooks';
import { copyText } from '@/lib/share';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { clearPendingPromptPay, pendingPromptPay, qrEndsAt } from '@/lib/promptpay-pending';
import { buildSafeQrSvgDataUri } from '@/lib/qr-svg';
import { lineOaMessageUrl } from '@/lib/support';

import { NativeCompanionNotice, PT } from './plans';
import { useBillingStatus } from '@/lib/payments-open';
import { clearPlanIntent } from '@/lib/plan-intent';

const baht = (n: number) => `฿${Number.isInteger(n) ? n.toLocaleString('th-TH') : n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const DAY = 86_400_000;
const thaiDate = (ms: number) => formatThaiDate(bangkokDay(ms));
const thaiTime = (ms: number) =>
  new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const thaiShort = (ms: number) => thaiDate(ms).replace(/ \d{4}$/, '');
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SLIP_ART = require('../../../assets/kru/slip.webp');

const COCOA = '#4A2C1C';
const PLACEHOLDER_EMAIL = /(@[a-z0-9.-]+\.beeready\.invalid|@placeholder)$/i;

function OkIcon() {
  return (
    <svg viewBox="0 0 100 100" width={48} height={48} style={{ flex: 'none' }} aria-hidden>
      <circle cx={50} cy={50} r={44} fill="#2E9E5B" stroke={COCOA} strokeWidth={5} />
      <path d="M30 52 L44 66 L70 36" fill="none" stroke="#fff" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BadIcon() {
  return (
    <svg viewBox="0 0 100 100" width={48} height={48} style={{ flex: 'none' }} aria-hidden>
      <circle cx={50} cy={50} r={44} fill="#E5484D" stroke={COCOA} strokeWidth={5} />
      <path d="M50 26 L50 56" stroke="#fff" strokeWidth={10} strokeLinecap="round" />
      <circle cx={50} cy={73} r={6.5} fill="#fff" />
    </svg>
  );
}

function Btn({ label, onPress, solid = true, disabled, busy, testID, className = '' }: { label: string; onPress?: () => void; solid?: boolean; disabled?: boolean; busy?: boolean; testID?: string; className?: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled || busy}
      onPress={onPress}
      className={`min-h-[44px] flex-row items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 ${solid ? 'bg-cocoa-900' : 'bg-white'} ${disabled ? 'opacity-40' : ''} ${className}`}
    >
      {busy ? <ActivityIndicator color={solid ? '#fff' : COCOA} /> : null}
      <PT className={`text-[15px] md:text-[16px] font-bold ${solid ? 'text-white' : ''}`}>{label}</PT>
    </Pressable>
  );
}

function SlipImage({ size }: { size: number }) {
  return <Image source={SLIP_ART} style={{ width: size, height: size }} resizeMode="contain" />;
}

const REASON: Record<string, [string, (o: PromptPayOrder) => string]> = {
  // L (2026-12-21): paid more or less = talk to the team on LINE (top up, or get the money back).
  amount: ['ยอดโอนไม่ตรงกับราคา', (o) => `${o.slipAmount != null ? `ในสลิป ${baht(o.slipAmount)} ราคา ${baht(o.amount)}` : `ราคา ${baht(o.amount)}`} · ทักไลน์ทีมงานเพื่อโอนเพิ่มหรือรับเงินคืน`],
  receiver: ['สลิปนี้โอนไปบัญชีอื่น', () => 'สแกน QR ด้านบนแล้วโอนใหม่'],
  too_old: ['สลิปนี้เก่ากว่าคำสั่งซื้อ', () => 'แนบสลิปที่โอนหลังสแกน QR นี้'],
  duplicate: ['สลิปนี้ถูกใช้ไปแล้ว', () => 'แนบสลิปของการโอนครั้งนี้'],
  unreadable: ['อ่านสลิปไม่ออก', () => 'ถ่ายให้เห็นทั้งใบ แล้วลองอีกครั้ง'],
  not_slip: ['รูปนี้ไม่ใช่สลิป', () => 'แนบรูปสลิปจากแอปธนาคาร'],
  incomplete: ['การโอนยังไม่สำเร็จ', () => 'โอนให้สำเร็จก่อน แล้วแนบสลิปใหม่'],
  refunded: ['คืนเงินแล้ว', (o) => `ทีมงานโอนคืน ${baht(o.slipAmount ?? o.amount)} ให้แล้ว`],
};

const SIGNIN_TEXT: Record<string, string> = { email: 'อีเมล', line: 'LINE', google: 'Google', phone: 'เบอร์โทรศัพท์', apple: 'Apple' };

function CopyIcon({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }} aria-hidden>
      <rect x={9} y={9} width={12} height={12} rx={2.5} />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

/**
 * Wrong amount (L's pick C, 2026-12-21): 4 short steps, a preview of the exact message that the copy
 * button puts on the clipboard, then copy and LINE side by side. One copy carries everything the team
 * needs: username, order reference, sign-in method and both amounts.
 */
function AmountGuide({ order }: { order: PromptPayOrder }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const me = getKruMe();
  const username = me?.profile?.username || me?.profile?.nickname || '-';
  const how = SIGNIN_TEXT[me?.user.provider ?? ''] ?? 'อีเมล';
  const ref = orderRef(order.id);
  const hasEmail = !!me?.user.email && !PLACEHOLDER_EMAIL.test(me.user.email);
  const signIn = hasEmail ? `${how} · ${me!.user.email}` : how;
  const paid = order.slipAmount != null ? ` · โอนมา ${baht(order.slipAmount)}` : '';
  const lines: [string, string][] = [
    ['ชื่อผู้ใช้', username],
    ['เลขคำสั่งซื้อ', ref],
    ['เข้าสู่ระบบด้วย', signIn],
    ['ยอดที่ต้องจ่าย', `${baht(order.amount)}${paid}`],
  ];
  const greet = 'สวัสดีค่ะ โอนไม่ตรงยอด ขอให้ช่วยตรวจ';
  const msg = [greet, ...lines.map(([k, v]) => `${k}: ${v}`)].join('\n');
  const steps = ['กดปุ่ม “คัดลอก”', 'ทักไลน์หาเรา', 'วางแล้วกดส่ง', 'ทีมงานจัดการให้ภายใน 1 วัน'];
  return (
    <View testID="checkout-pp-guide" className="mt-[18px]">
      <PT className="text-[15px] md:text-[16px] font-bold">ทำตามนี้ได้เลย</PT>
      <View className="mt-3 flex-row flex-wrap gap-2 md:flex-nowrap md:gap-0">
        {steps.map((t, i) => (
          <View
            key={t}
            className="min-w-[40%] flex-1 flex-row items-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 bg-white px-[10px] py-2 md:min-w-0 md:flex-col md:gap-[6px] md:border-0 md:bg-transparent md:px-1 md:py-0"
          >
            <View className={`h-7 w-7 items-center justify-center rounded-full ${i === 3 ? 'border-[1.5px] border-cocoa-900 bg-[#D6EFFC]' : 'bg-cocoa-900'}`}>
              <PT className={`text-[13px] md:text-[14px] font-bold ${i === 3 ? '' : 'text-white'}`}>{String(i + 1)}</PT>
            </View>
            <PT className="min-w-0 flex-1 text-[13px] md:text-[14px] leading-[18px] md:text-center">{t}</PT>
          </View>
        ))}
      </View>
      <View testID="checkout-pp-ref" className="mt-[18px] rounded-[20px] border-[1.5px] border-cocoa-900 bg-[#EEF3F8] px-4 pb-4 pt-[14px]">
        <View className="mb-[10px] flex-row items-center gap-2">
          <Icon name="line" size={20} />
          <PT className="text-[13px] text-[#6A5646]">ข้อความที่จะวางในไลน์</PT>
        </View>
        <View className="rounded-[16px] rounded-br-[4px] border-[1.5px] border-cocoa-900 bg-white px-[14px] py-3 md:ml-6">
          <PT className="text-[14px] leading-[22px] md:text-[15px] md:leading-[23px]">{greet}</PT>
          {lines.map(([k, v]) => (
            <PT key={k} className="text-[14px] leading-[22px] md:text-[15px] md:leading-[23px]">
              <PT className="text-[#6A5646]">{`${k}: `}</PT>
              <PT className="font-bold">{v}</PT>
            </PT>
          ))}
        </View>
      </View>
      <View className="mt-[14px] flex-row gap-[10px]">
        <Pressable
          testID="checkout-pp-copy"
          accessibilityRole="button"
          onPress={() => void copyText(msg).then((ok) => setCopied(ok ? 'ok' : 'fail'))}
          className="min-h-[46px] flex-1 flex-row items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 bg-cocoa-900 px-2"
        >
          {copied ? null : <CopyIcon color="#fff" />}
          <PT className="text-[15px] md:text-[16px] font-bold text-white">{copied === 'ok' ? 'คัดลอกแล้ว ✓' : copied === 'fail' ? 'คัดลอกไม่ได้' : 'คัดลอก'}</PT>
        </Pressable>
        <Pressable
          testID="checkout-pp-line"
          accessibilityRole="button"
          onPress={() => Linking.openURL(lineOaMessageUrl(msg)).catch(() => undefined)}
          className="min-h-[46px] flex-1 flex-row items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 bg-[#06C755] px-2"
        >
          <Icon name="line" size={22} />
          <PT className="text-[15px] md:text-[16px] font-bold text-white">ทักไลน์</PT>
        </Pressable>
      </View>
    </View>
  );
}

/** Shrinks a big photo to a JPEG under the 2 MB slip limit (web). */
async function fitSlip(file: File): Promise<Blob> {
  if (file.size <= SLIP_MAX_BYTES && /^image\/(jpeg|png|webp|heic)$/.test(file.type)) return file;
  const bmp = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('slip'))), 'image/jpeg', 0.85));
  } finally {
    bmp.close();
  }
}

function SlipBox({ children, tone }: { children: ReactNode; tone: 'empty' | 'file' | 'ok' | 'bad' }) {
  const cls =
    tone === 'empty'
      ? 'border-dashed border-[#CDBBA6] bg-[#FFFCF5]'
      : tone === 'ok'
        ? 'border-solid border-[#2E9E5B] bg-[#EEF8F1]'
        : tone === 'bad'
          ? 'border-solid border-[#E5484D] bg-[#FDEEEE]'
          : 'border-solid border-cocoa-900 bg-white';
  return <View className={`mt-[18px] flex-row items-center gap-[10px] rounded-[18px] border-[1.5px] p-3 md:gap-[14px] md:p-4 ${cls}`}>{children}</View>;
}

/** The saved-picture popup for browsers that cannot download (LINE): press and hold to keep it. */
function QrPreview({ url, onClose }: { url: string | null; onClose: () => void }) {
  return (
    <Modal
      visible={url !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      accessibilityLabel="บันทึก QR พร้อมเพย์"
    >
      <View className="flex-1 items-center justify-center p-4">
        <Pressable
          accessibilityLabel="ปิด"
          onPress={onClose}
          style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}
          className="absolute inset-0"
        />
        <View
          testID="checkout-pp-preview-modal"
          accessibilityViewIsModal
          style={{ maxWidth: 380, maxHeight: '90vh', overflowY: 'auto', boxShadow: '0px 7px 0px 0px #4A2C1C' } as object}
          className="w-full items-center gap-3 rounded-[28px] border-[1.5px] border-cocoa-900 bg-white p-5"
        >
          {url ? (
            <img
              src={url}
              alt="PromptPay QR"
              data-testid="checkout-pp-preview-img"
              style={{ width: 'auto', maxWidth: '100%', maxHeight: '60vh', height: 'auto', objectFit: 'contain', borderRadius: 16, display: 'block', WebkitTouchCallout: 'default' } as CSSProperties}
            />
          ) : null}
          <PT className="text-center text-[17px] font-bold">แตะค้างที่รูปเพื่อบันทึกลงอัลบั้ม</PT>
          <PT className="text-center text-[13px] text-[#8A7767]">บันทึกรูป แล้วเปิดแอปธนาคาร &gt; สแกนจากรูป</PT>
          <Btn
            label="ปิด"
            solid={false}
            onPress={onClose}
            className="mt-1 min-h-[48px] w-full"
            testID="checkout-pp-preview-close"
          />
        </View>
      </View>
    </Modal>
  );
}

/** What the payer's bank app shows for every Thai Stripe account (docs.stripe.com/payments/promptpay, "Statement descriptors"). */
const STRIPE_RECEIVER = 'STRIPE PAYMENTS (THAILAND) LTD';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POLL_MS = 3000;
/** Phone photo names can be very long: the start and the end are enough to know the picture. */
const shortName = (name: string) => (name.length > 26 ? `${name.slice(0, 14)}…${name.slice(-9)}` : name);

/** Sends the slip of a paid Stripe payment to the admin. The webhook may write the pass a moment after Stripe answers the page. */
async function sendPassSlip(paymentId: string, file: File, alive: () => boolean): Promise<void> {
  const image = await fitSlip(file);
  for (let i = 0; alive(); i++) {
    try {
      await api.passSlip(paymentId, image);
      return;
    } catch (e) {
      if (i >= 7 || !(e instanceof ApiError) || e.status !== 404) throw e;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
}

async function qrMarkup(data: string): Promise<string> {
  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(data);
  qr.make();
  const n = qr.getModuleCount();
  // Whole rows of dark squares on whole numbers: the library's own drawing comes out bent in the saved picture.
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      const from = x;
      while (x + 1 < n && qr.isDark(y, x + 1)) x++;
      d += `M${from} ${y}H${x + 1}V${y + 1}H${from}Z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}"><rect width="100%" height="100%" fill="white"/><path d="${d}" fill="black" shape-rendering="crispEdges"/></svg>`;
}

function InfoRow({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <PT className="text-[13px] text-[#6A5646] md:text-[14px]">{label}</PT>
      <PT className="min-w-0 flex-shrink text-right text-[13px] font-bold md:text-[14px]" testID={testID}>{value}</PT>
    </View>
  );
}

/** Isolated 1 Hz countdown leaf so ticks never re-render the QR screen or Stripe tree. */
function QrTimer({ endsAt, onExpire, testID }: { endsAt: number; onExpire: () => void; testID?: string }) {
  const [left, setLeft] = useState(() => endsAt - Date.now());
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const expiredRef = useRef<number | null>(null);

  useEffect(() => {
    if (!endsAt) return;
    let id: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (id) {
        clearInterval(id);
        id = null;
      }
    };
    const tick = () => {
      const ms = endsAt - Date.now();
      setLeft(ms);
      if (ms <= 0) {
        stop();
        if (expiredRef.current !== endsAt) {
          expiredRef.current = endsAt;
          onExpireRef.current();
        }
        return false;
      }
      return true;
    };
    const start = () => {
      if (id) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!tick()) return;
      id = setInterval(tick, 1000);
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    start();
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      stop();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [endsAt]);

  if (left <= 0) return null;
  return (
    <PT className="text-center text-[17px] font-bold" testID={testID}>{`⏱ QR หมดอายุใน ${mmss(left)}`}</PT>
  );
}

/**
 * Stripe PromptPay on the page (L, 2026-12-25): the QR sits in the payment frame with the receiver the
 * bank app will show, and the slip goes in right under it. Stripe confirms the payment and the webhook
 * opens the plan; the slip is a record for the team and never holds the plan back. A slip picked before
 * Stripe confirms waits here and is sent the moment the payment is in.
 */
function StripePromptPay({ plan, price, userId, email, savedEmail, until, paid, onPaid }: { plan: PassPlan; price: number; userId: string; email?: string; savedEmail?: string; until: number; paid: boolean; onPaid: (resumed: boolean) => void }) {
  const [payEmail, setPayEmail] = useState(email ?? savedEmail ?? '');
  const [typed, setTyped] = useState(savedEmail ?? '');
  const [editing, setEditing] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'qr' | 'expired' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [qrEnd, setQrEnd] = useState(0);
  const [round, setRound] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [slip, setSlip] = useState<'idle' | 'waiting' | 'sending' | 'sent' | 'failed'>('idle');
  const [savingQr, setSavingQr] = useState(false);
  const [saveNote, setSaveNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;
  const stopPollRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // One PaymentIntent per purchase: a refresh, or coming back from the bank app, shows the same one.
  useEffect(() => {
    if (!payEmail) return;
    let alive = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let check: (() => Promise<void>) | null = null;
    setPhase('loading');
    setError(null);
    setSaveNote(null);

    const wake = () => {
      if (stopped || !alive) return;
      if (document.visibilityState === 'hidden') {
        clearTimeout(timer);
        timer = undefined;
      } else if (check) {
        void check();
      }
    };
    const stopPoll = () => {
      stopped = true;
      check = null;
      clearTimeout(timer);
      timer = undefined;
      document.removeEventListener('visibilitychange', wake);
    };
    stopPollRef.current = stopPoll;

    (async () => {
      try {
        const [intent, { loadStripe }] = await Promise.all([
          api.billingIntent(plan, userId, pendingPromptPay(userId, plan, price).key),
          import('@stripe/stripe-js'),
          import('qrcode-generator'),
        ]);
        const stripe = await loadStripe(intent.publishableKey, { locale: 'th' });
        if (!alive) return;
        if (!stripe) throw new Error('stripe');

        const first = await stripe.retrievePaymentIntent(intent.clientSecret);
        let pi = first.paymentIntent;
        if (!pi) throw first.error ?? new Error('stripe');
        if (pi.status === 'canceled') {
          clearPendingPromptPay();
          if (alive) setRound((n) => n + 1);
          return;
        }
        const resumed = pi.status === 'succeeded';
        if (pi.status === 'requires_payment_method' || pi.status === 'requires_confirmation') {
          const res = await stripe.confirmPromptPayPayment(intent.clientSecret, { payment_method: { billing_details: { email: payEmail } } }, { handleActions: false });
          if (!alive) return;
          if (!res.paymentIntent) {
            // An address Stripe refuses: let the learner type another one.
            if (!email && res.error?.code === 'email_invalid') {
              setEmailError('อีเมลนี้ใช้ไม่ได้ ลองอีกครั้ง');
              setPayEmail('');
              return;
            }
            throw res.error ?? new Error('stripe');
          }
          pi = res.paymentIntent;
        }
        if (!alive) return;
        setPaymentId(pi.id);
        if (pi.status === 'succeeded') {
          onPaidRef.current(resumed);
          return;
        }
        const data = (pi.next_action as { promptpay_display_qr_code?: { data?: string } } | null)?.promptpay_display_qr_code?.data;
        if (!data && pi.status !== 'processing') throw new Error('no_qr');
        if (data) {
          const svg = await qrMarkup(data);
          if (!alive) return;
          setQr(svg);
        }
        const end = qrEndsAt();
        setQrEnd(end);
        if (end <= Date.now()) {
          stopPoll();
          setPhase('expired');
          return;
        }
        setPhase('qr');

        let checking = false;
        check = async () => {
          if (checking || stopped || !alive || document.visibilityState === 'hidden') return;
          checking = true;
          clearTimeout(timer);
          timer = undefined;
          const now = await stripe.retrievePaymentIntent(intent.clientSecret).catch(() => null);
          checking = false;
          if (!alive || stopped) return;
          const status = now?.paymentIntent?.status;
          if (status === 'succeeded') {
            stopPoll();
            onPaidRef.current(false);
            return;
          }
          // Stripe took the QR back (it expired, or the bank refused): this payment can get a new one.
          if (status === 'requires_payment_method' || status === 'canceled') {
            stopPoll();
            if (status === 'canceled') clearPendingPromptPay();
            setPhase('expired');
            return;
          }
          if (document.visibilityState === 'visible') {
            timer = setTimeout(() => void check?.(), POLL_MS);
          }
        };
        if (document.visibilityState === 'visible') {
          timer = setTimeout(() => void check?.(), POLL_MS);
        }
        document.addEventListener('visibilitychange', wake);
      } catch (e) {
        if (!alive) return;
        if (e instanceof ApiError && e.code === 'username_required') {
          router.replace('/register?step=1');
          return;
        }
        if (!email && e instanceof ApiError && e.code === 'invalid_email') {
          clearPendingPromptPay();
          setEmailError('อีเมลนี้ใช้ไม่ได้ ลองอีกครั้ง');
          setPayEmail('');
          return;
        }
        // A key Stripe will not take again (say the account's e-mail changed since) must not block the next try.
        clearPendingPromptPay();
        setError('สร้าง QR ไม่สำเร็จ ลองอีกครั้ง');
        setPhase('failed');
      }
    })();
    return () => {
      alive = false;
      stopPoll();
      if (stopPollRef.current === stopPoll) stopPollRef.current = null;
    };
  }, [plan, price, userId, email, payEmail, round]);

  const handleQrExpire = useCallback(() => {
    stopPollRef.current?.();
    setPhase('expired');
  }, []);

  const upload = useCallback(async (f: File, id: string) => {
    setSlip('sending');
    try {
      await sendPassSlip(id, f, () => aliveRef.current);
      if (aliveRef.current) setSlip('sent');
    } catch {
      if (aliveRef.current) setSlip('failed');
    }
  }, []);

  // The slip was sent before Stripe confirmed: it goes up now.
  useEffect(() => {
    if (paid && slip === 'waiting' && file && paymentId) void upload(file, paymentId);
  }, [paid, slip, file, paymentId, upload]);

  const choose = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      setFile(f);
      setSlip('idle');
    };
    input.click();
  };

  const send = () => {
    if (!file) return;
    if (paid && paymentId) void upload(file, paymentId);
    else setSlip('waiting');
  };

  const saveQr = async () => {
    if (!qr || !paymentId || savingQr) return;
    setSavingQr(true);
    setSaveNote(null);
    try {
      const result = await savePromptPayQr({
        qrSvg: qr,
        amount: price,
        orderId: paymentId,
        receiver: STRIPE_RECEIVER,
        onPreview: (url) => {
          if (aliveRef.current) setPreview(url);
        },
      });
      if (aliveRef.current && result === 'downloaded') setSaveNote({ ok: true, text: 'บันทึกรูปแล้ว' });
    } catch {
      if (aliveRef.current) setSaveNote({ ok: false, text: 'บันทึกรูป QR ไม่สำเร็จ ลองแคปหน้าจอแทน' });
    } finally {
      if (aliveRef.current) setSavingQr(false);
    }
  };

  const start = () => {
    clearPendingPromptPay();
    router.replace('/kru');
  };

  const qrDataUri = useMemo(() => (qr ? buildSafeQrSvgDataUri(qr) : null), [qr]);

  if (!paid && (!payEmail || editing)) {
    const submit = async () => {
      if (savingEmail) return;
      const v = typed.trim();
      if (!EMAIL_RE.test(v)) {
        setEmailError('อีเมลไม่ถูกต้อง');
        return;
      }
      setEmailError(null);
      if (v !== payEmail) {
        // Saved before the QR shows, so the team can reach the learner even when the payment is never finished.
        setSavingEmail(true);
        try {
          await api.savePayEmail(v);
        } catch (e) {
          if (aliveRef.current) {
            setSavingEmail(false);
            setEmailError(e instanceof ApiError && e.code === 'invalid_email' ? 'อีเมลไม่ถูกต้อง' : 'บันทึกไม่สำเร็จ ลองอีกครั้ง');
          }
          return;
        }
        void refreshKruMe().catch(() => undefined);
        if (!aliveRef.current) return;
        setSavingEmail(false);
        // The old QR carries the old address: the new address gets a payment of its own.
        clearPendingPromptPay();
        setPayEmail(v);
      }
      setEditing(false);
    };
    return (
      <View className="mt-[18px]" testID="checkout-spp-email">
        <TextField
          label="อีเมล"
          value={typed}
          onChange={setTyped}
          onSubmitEditing={() => void submit()}
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          placeholder="name@email.com"
          hint="ใช้ส่งใบเสร็จและติดต่อเรื่องคืนเงิน"
          error={emailError ?? undefined}
          testID="checkout-spp-email-input"
        />
        <Btn className="mt-[18px]" label="แสดง QR" busy={savingEmail} onPress={() => void submit()} testID="checkout-spp-email-ok" />
      </View>
    );
  }

  const uploading = slip === 'waiting' || slip === 'sending';
  return (
    <View testID="checkout-spp">
      {paid ? (
        <View className="mt-[18px] items-center gap-[6px]" testID="checkout-spp-paid">
          <Sticker name="bee-cheer-confetti" size={140} />
          <PT className="text-center font-head text-[21px] font-bold">ชำระเงินสำเร็จ!</PT>
          <PT className="text-center text-[15px] md:text-[16px]">{`ใช้งานเต็มรูปแบบได้ถึง ${thaiDate(until)}`}</PT>
        </View>
      ) : (
        <View className="mt-[18px] items-center gap-[10px]">
          <View className="rounded-[8px] bg-[#113566] px-[14px] py-1">
            <PT className="text-[15px] font-bold text-white">PromptPay</PT>
          </View>
          <View
            className={`h-[220px] w-[220px] items-center justify-center gap-3 rounded-[16px] border-[1.5px] p-[10px] ${phase === 'qr' ? 'border-cocoa-900 bg-white' : 'border-[#EADBBE] bg-[#FFFCF5]'}`}
            testID={phase === 'qr' ? 'checkout-qr' : `checkout-qr-${phase}`}
          >
            {phase === 'loading' || (phase === 'qr' && !qrDataUri) ? (
              <ActivityIndicator color={COCOA} />
            ) : phase === 'qr' ? (
              <img src={qrDataUri!} alt="PromptPay QR" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
            ) : (
              <>
                <PT className="text-center text-[15px] font-bold md:text-[16px]">{phase === 'expired' ? 'QR หมดอายุแล้ว' : error}</PT>
                <Btn label="สร้าง QR ใหม่" solid={false} onPress={() => setRound((n) => n + 1)} className="px-4" testID="checkout-qr-new" />
              </>
            )}
          </View>
          {phase === 'qr' || phase === 'loading' ? (
            <>
              <View className="w-full gap-[6px] rounded-[16px] bg-[#FFF6DC] px-4 py-3">
                <InfoRow label="ยอดโอน" value={baht(price)} />
                <InfoRow label="ชื่อผู้รับ" value={STRIPE_RECEIVER} testID="checkout-receiver" />
                <PT className="text-[13px] text-[#6A5646] md:text-[14px]">Stripe คือระบบรับเงินของ BeeReady</PT>
                {!email ? (
                  <View className="flex-row items-baseline justify-between gap-3 border-t border-[#EADBBE] pt-2">
                    <PT className="min-w-0 flex-shrink text-[13px] text-[#6A5646] md:text-[14px]" testID="checkout-spp-email-shown">{`อีเมล ${payEmail}`}</PT>
                    <Pressable accessibilityRole="button" hitSlop={12} onPress={() => { setTyped(payEmail); setEditing(true); }} testID="checkout-spp-email-edit">
                      <PT className="text-[13px] font-bold underline md:text-[14px]">แก้ไข</PT>
                    </Pressable>
                  </View>
                ) : null}
              </View>
              <Btn label="บันทึก QR" solid={false} busy={savingQr} disabled={phase !== 'qr'} onPress={() => void saveQr()} className="w-full px-4" testID="checkout-pp-save-qr" />
              <PT className="text-center text-[13px] text-[#6A5646] md:text-[14px]">บันทึกรูป แล้วเปิดแอปธนาคาร &gt; สแกนจากรูป</PT>
              {saveNote ? (
                <PT className={`text-center text-[13px] font-bold ${saveNote.ok ? 'text-[#2E9E5B]' : 'text-[#B42318]'}`} testID="checkout-pp-saved-hint">
                  {saveNote.text}
                </PT>
              ) : null}
              {phase === 'qr' ? <QrTimer endsAt={qrEnd} onExpire={handleQrExpire} testID="checkout-spp-timer" /> : null}
            </>
          ) : null}
        </View>
      )}

      {paid || phase === 'qr' || phase === 'loading' ? (
        <>
          {slip === 'sent' ? null : (
            <View className="mt-[18px] flex-row items-center gap-[10px]">
              <View className="h-px flex-1 bg-[#EADBBE]" />
              <PT className="text-[13px] text-[#6A5646] md:text-[14px]">{paid ? 'เหลืออีกขั้นเดียว' : 'โอนเสร็จแล้ว?'}</PT>
              <View className="h-px flex-1 bg-[#EADBBE]" />
            </View>
          )}
          {slip === 'sent' ? (
            <View testID="checkout-slip-sent">
              <SlipBox tone="ok">
                <SlipImage size={56} />
                <View className="flex-1">
                  <PT className="text-[16px] font-bold md:text-[17px]">ได้สลิปแล้ว ขอบคุณนะ</PT>
                  <PT className="text-[13px] text-[#6A5646] md:text-[14px]">เก็บเป็นหลักฐานให้แล้ว</PT>
                </View>
                <OkIcon />
              </SlipBox>
              <Btn className="mt-[18px]" label="เริ่มเรียนเลย" onPress={start} testID="checkout-paid-start" />
            </View>
          ) : (
            <>
              <Pressable onPress={choose} disabled={uploading} accessibilityRole="button" testID="checkout-slip-pick">
                <SlipBox tone={slip === 'failed' ? 'bad' : file ? 'file' : 'empty'}>
                  <View className="h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-[#FFF1CC]">
                    <SlipImage size={44} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <PT className="text-[16px] font-bold md:text-[17px]">{slip === 'failed' ? 'ส่งสลิปไม่สำเร็จ' : file ? shortName(file.name) : 'แนบสลิปโอนเงิน'}</PT>
                    <PT className="text-[13px] text-[#6A5646] md:text-[14px]">{slip === 'failed' ? 'กดส่งอีกครั้ง หรือแตะเพื่อเลือกรูปใหม่' : file ? (slip === 'waiting' ? 'ส่งให้เองเมื่อเงินเข้า' : uploading ? 'กำลังส่ง' : 'แตะเพื่อเปลี่ยนรูป') : 'แตะเพื่อเลือกรูป'}</PT>
                  </View>
                  {slip === 'failed' ? <BadIcon /> : null}
                </SlipBox>
              </Pressable>
              <Btn
                className="mt-[18px]"
                label={slip === 'waiting' ? 'ได้สลิปแล้ว รอยืนยันเงินเข้า' : slip === 'sending' ? 'กำลังส่งสลิป' : 'ส่งสลิป'}
                disabled={!file}
                busy={uploading}
                onPress={send}
                testID="checkout-slip-send"
              />
              {paid ? (
                <Pressable onPress={start} accessibilityRole="link" className="mt-1 min-h-[44px] items-center justify-center" testID="checkout-paid-start">
                  <PT className="text-[15px] underline md:text-[16px]">เริ่มเรียนเลย</PT>
                </Pressable>
              ) : null}
            </>
          )}
        </>
      ) : null}
      <QrPreview url={preview} onClose={() => setPreview(null)} />
    </View>
  );
}

function makeCheckoutKey(): string | undefined {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : undefined;
}

function CardPay({ cardOnly, plan, price, userId, email, onPaid, onWait }: { cardOnly: boolean; plan: PassPlan; price: number; userId: string; email?: string; onPaid: () => void; onWait: () => void }) {
  const host = useRef<View | null>(null);
  const stripeRef = useRef<{ stripe: Stripe; elements: StripeElements } | null>(null);
  const aliveRef = useRef(true);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const key = useMemo(() => {
    void plan;
    void retryCount;
    return makeCheckoutKey();
  }, [plan, retryCount]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const prevPlanRef = useRef(plan);
  useEffect(() => {
    let alive = true;
    let el: StripePaymentElement | null = null;
    setReady(false);
    if (prevPlanRef.current !== plan) {
      prevPlanRef.current = plan;
      setError(null);
    }
    (async () => {
      try {
        const [intent, { loadStripe }] = await Promise.all([
          api.billingIntent(plan, userId, key, cardOnly ? 'card' : undefined),
          import('@stripe/stripe-js'),
        ]);
        if (!alive) return;
        const stripe = await loadStripe(intent.publishableKey, { locale: 'th' });
        if (!stripe || !alive) return;
        const elements = stripe.elements({
          clientSecret: intent.clientSecret,
          appearance: {
            theme: 'stripe',
            variables: { fontFamily: 'Sarabun, "Noto Sans Thai", Thonburi, Tahoma, system-ui, sans-serif', colorPrimary: COCOA, colorText: COCOA, colorTextPlaceholder: '#b3a495', borderRadius: '14px', fontSizeBase: '17px', spacingUnit: '4px' },
            rules: {
              '.Input': { border: '1.5px solid #CDBBA6', boxShadow: 'none', padding: '14px 16px' },
              '.Input:focus': { border: `1.5px solid ${COCOA}`, boxShadow: '0 0 0 3px #D6EFFC' },
              '.Label': { fontWeight: '700', fontSize: '15px', marginBottom: '6px' },
            },
          },
        });
        const paymentEl = elements.create('payment', {
          layout: 'tabs',
          fields: { billingDetails: { name: 'auto' } },
          ...(email ? { defaultValues: { billingDetails: { email } } } : {}),
        });
        if (!alive || !host.current) {
          paymentEl.destroy();
          return;
        }
        el = paymentEl;
        el.mount(host.current as unknown as HTMLElement);
        el.on('ready', () => alive && setReady(true));
        stripeRef.current = { stripe, elements };
      } catch (e) {
        if (e instanceof ApiError && e.code === 'username_required') {
          router.replace('/register?step=1');
          return;
        }
        if (alive) setError(e instanceof ApiError && (e.code === 'card_off' || e.code === 'billing_off') ? 'ชำระด้วยบัตรเปิดเร็ว ๆ นี้ ใช้พร้อมเพย์ได้เลย' : 'โหลดฟอร์มบัตรไม่สำเร็จ ลองอีกครั้ง');
      }
    })();
    return () => {
      alive = false;
      stripeRef.current = null;
      if (el) {
        el.unmount();
        el.destroy();
        el = null;
      }
    };
  }, [cardOnly, plan, userId, email, key]);

  const pay = async () => {
    const s = stripeRef.current;
    if (!s || busy) return;
    setBusy(true);
    setError(null);
    const { error: err, paymentIntent } = await s.stripe.confirmPayment({
      elements: s.elements,
      redirect: 'if_required',
      confirmParams: { return_url: `${window.location.origin}/kru/checkout?plan=${plan}&paid=1` },
    });
    if (!aliveRef.current) return;
    setBusy(false);
    if (err) {
      setError(err.message ?? 'ชำระไม่สำเร็จ ลองอีกครั้ง');
      if (err.type === 'invalid_request_error') setRetryCount((n) => n + 1);
    }
    else if (paymentIntent?.status === 'succeeded') onPaid();
    // Not paid yet: the webhook opens the plan once Stripe confirms.
    else if (paymentIntent?.status === 'processing') onWait();
  };

  return (
    <View>
      <View ref={host as never} testID="checkout-card-element" className="mt-4 min-h-[60px]" />
      {!ready && !error ? <ActivityIndicator className="mt-4" color={COCOA} /> : null}
      {error ? <PT className="mt-3 text-[15px] text-[#B42318]" testID="checkout-card-error">{error}</PT> : null}
      <Btn className="mt-[22px]" label={`ชำระ ${baht(price)}`} onPress={() => void pay()} disabled={!ready} busy={busy} testID="checkout-card-pay" />
    </View>
  );
}

function PromptPayPay({ plan, onPaid, onReview }: { plan: PassPlan; onPaid: (o: PromptPayOrder) => void; onReview: () => void }) {
  const [order, setOrder] = useState<PromptPayOrder | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const aliveRef = useRef(true);
  const makeGen = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const qrDataUri = useMemo(() => (qr ? buildSafeQrSvgDataUri(qr) : null), [qr]);

  const make = useCallback(async () => {
    const gen = ++makeGen.current;
    setError(null);
    setQrError(null);
    setSavedHint(null);
    setQrPreviewUrl(null);
    try {
      const o = await api.promptpayOrder(plan);
      if (!aliveRef.current || gen !== makeGen.current) return;
      setOrder(o);
      setQr(o.qrSvg ?? null);
      setExpired(Date.now() >= o.qrExpiresAt);
      setFile(null);
    } catch (e) {
      if (!aliveRef.current || gen !== makeGen.current) return;
      if (e instanceof ApiError && e.code === 'username_required') {
        router.replace('/register?step=1');
        return;
      }
      setError('สร้าง QR ไม่สำเร็จ ลองอีกครั้ง');
    }
  }, [plan]);

  useEffect(() => {
    void make();
  }, [make]);
  const handleOrderExpire = useCallback(() => {
    setExpired(true);
  }, []);

  const choose = () => {
    if (typeof document === 'undefined') return;
    if (!picker.current) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = () => {
        const f = input.files?.[0];
        if (f) {
          setFile(f);
          setOrder((o) => (o && o.status === 'rejected' ? { ...o, status: 'open', reason: null } : o));
        }
        input.value = '';
      };
      picker.current = input;
    }
    picker.current.click();
  };

  const send = async () => {
    if (!order || !file || sending) return;
    setSending(true);
    setError(null);
    try {
      const fitted = await fitSlip(file);
      if (!aliveRef.current) return;
      const o = await api.promptpaySlip(order.id, fitted);
      if (!aliveRef.current) return;
      setOrder(o);
      if (o.status === 'paid') onPaid(o);
      if (o.status === 'review') onReview();
    } catch (e) {
      if (!aliveRef.current) return;
      setError(e instanceof ApiError && e.status === 413 ? 'รูปใหญ่เกิน 2 MB ลองรูปอื่น' : 'ส่งสลิปไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      if (aliveRef.current) setSending(false);
    }
  };

  const askTeam = async () => {
    if (!order) return;
    try {
      const o = await api.promptpayReview(order.id);
      if (!aliveRef.current) return;
      setOrder(o);
      onReview();
    } catch {
      if (aliveRef.current) setError('ส่งให้ทีมงานไม่สำเร็จ ลองอีกครั้ง');
    }
  };

  const saveQr = async () => {
    if (!order || !qr || savingQr) return;
    setSavingQr(true);
    setQrError(null);
    setSavedHint(null);
    try {
      const result = await savePromptPayQr({
        qrSvg: qr,
        amount: order.amount,
        orderId: order.id,
        onPreview: (url) => {
          if (aliveRef.current) setQrPreviewUrl(url);
        },
      });
      if (aliveRef.current && result === 'downloaded') setSavedHint('บันทึกรูปแล้ว เปิดแอปธนาคาร > สแกนจากรูป');
    } catch {
      if (aliveRef.current) setQrError('บันทึกรูป QR ไม่สำเร็จ ลองแคปหน้าจอแทน');
    } finally {
      if (aliveRef.current) setSavingQr(false);
    }
  };

  if (!order) return error ? <PT className="mt-4 text-[15px] text-[#B42318]">{error}</PT> : <ActivityIndicator className="mt-6" color={COCOA} />;
  const status = sending ? 'checking' : order.status;

  return (
    <View>
      <View className="mt-[18px] items-center gap-[10px]">
        <View className="rounded-[8px] bg-[#113566] px-[14px] py-1">
          <PT className="text-[15px] font-bold text-white">PromptPay</PT>
        </View>
        {!expired && qrDataUri ? (
          <>
            <View className="h-[200px] w-[200px] rounded-[16px] border-[1.5px] border-cocoa-900 bg-white p-[10px]" testID="checkout-qr">
              <img src={qrDataUri} alt="PromptPay QR" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
            </View>
            <Btn
              label="บันทึก QR"
              solid={false}
              busy={savingQr}
              onPress={() => void saveQr()}
              className="min-h-[44px] w-full max-w-[220px] px-4"
              testID="checkout-pp-save-qr"
            />
            <PT className="text-center text-[13px] text-[#8A7767]">บันทึกรูป แล้วเปิดแอปธนาคาร &gt; สแกนจากรูป</PT>
            {savedHint ? (
              <PT className="text-center text-[13px] font-bold text-[#2E9E5B]" testID="checkout-pp-saved-hint">
                {savedHint}
              </PT>
            ) : null}
            {qrError ? (
              <PT className="text-center text-[13px] text-[#B42318]" testID="checkout-pp-qr-error">
                {qrError}
              </PT>
            ) : null}
          </>
        ) : (
          <View className="h-[200px] w-[200px] items-center justify-center gap-3 rounded-[16px] border-[1.5px] border-[#EADBBE] bg-[#FFFCF5] p-4">
            <PT className="text-center text-[15px] md:text-[16px] font-bold">QR หมดอายุแล้ว</PT>
            <Btn label="สร้าง QR ใหม่" solid={false} onPress={() => void make()} className="min-h-[44px] px-4" testID="checkout-qr-new" />
          </View>
        )}
        <PT className="text-center text-[15px] md:text-[16px]">สแกนด้วยแอปธนาคารไหนก็ได้</PT>
        {!expired && status !== 'paid' ? <QrTimer endsAt={order.qrExpiresAt} onExpire={handleOrderExpire} /> : null}
      </View>

      <View className="mt-[18px] flex-row items-center gap-[10px]">
        <View className="h-px flex-1 bg-[#EADBBE]" />
        <PT className="text-[13px] md:text-[14px] text-[#8A7767]">โอนเสร็จแล้ว?</PT>
        <View className="h-px flex-1 bg-[#EADBBE]" />
      </View>

      {status === 'paid' ? (
        <>
          <SlipBox tone="ok">
            <SlipImage size={56} />
            <View className="flex-1">
              <PT className="text-[16px] font-bold md:text-[17px]">ตรวจสลิปแล้ว ถูกต้อง</PT>
              <PT className="text-[13px] text-[#8A7767] md:text-[14px]">{`ยอด ${baht(order.amount)} · บัญชี BeeReady${order.paidAt ? ` · ${thaiShort(order.paidAt)} ${thaiTime(order.paidAt)}` : ''}`}</PT>
            </View>
            <OkIcon />
          </SlipBox>
          <Btn className="mt-[22px]" label="เริ่มเรียนเลย" onPress={() => router.replace('/kru')} testID="checkout-pp-start" />
        </>
      ) : status === 'rejected' && order.reason ? (
        <>
          <SlipBox tone="bad">
            <SlipImage size={56} />
            <View className="flex-1">
              <PT className="text-[16px] font-bold md:text-[17px]">{REASON[order.reason]?.[0] ?? 'ตรวจสลิปไม่ผ่าน'}</PT>
              <PT className="text-[13px] text-[#8A7767] md:text-[14px]">{REASON[order.reason]?.[1](order) ?? ''}</PT>
            </View>
            <BadIcon />
          </SlipBox>
          {order.reason === 'amount' ? (
            <AmountGuide order={order} />
          ) : order.reason === 'refunded' ? null : (
            <>
              <Btn className="mt-[22px]" label="ส่งสลิปใหม่" onPress={choose} testID="checkout-pp-retry" />
              <Btn className="mt-[10px]" solid={false} label="ให้ทีมงานตรวจให้" onPress={() => void askTeam()} testID="checkout-pp-team" />
            </>
          )}
        </>
      ) : file ? (
        <>
          <SlipBox tone="file">
            <SlipImage size={56} />
            <View className="flex-1">
              <PT className="text-[16px] font-bold md:text-[17px]">{file.name}</PT>
              {status === 'checking' ? (
                <View className="mt-[6px] self-start rounded-full bg-[#FFF1CC] px-3 py-[3px]">
                  <PT className="text-[13px] md:text-[14px] font-bold">⏳ กำลังตรวจสอบ</PT>
                </View>
              ) : null}
            </View>
            {status !== 'checking' ? (
              <Pressable onPress={choose} accessibilityRole="button">
                <PT className="text-[15px] md:text-[16px] underline">เปลี่ยน</PT>
              </Pressable>
            ) : null}
          </SlipBox>
          <Btn
            className="mt-[22px]"
            label={status === 'checking' ? 'ส่งสลิปแล้ว รอเปิดสิทธิ์' : 'ส่งสลิปตรวจสอบ'}
            busy={status === 'checking'}
            onPress={() => void send()}
            testID="checkout-pp-send"
          />
        </>
      ) : (
        <>
          <Pressable onPress={choose} accessibilityRole="button" testID="checkout-pp-pick">
            <SlipBox tone="empty">
              <View className="h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-[#FFF1CC]">
                <SlipImage size={44} />
              </View>
              <View className="flex-1">
                <PT className="text-[16px] font-bold md:text-[17px]">แนบสลิปโอนเงิน</PT>
                <PT className="text-[13px] text-[#8A7767] md:text-[14px]">แตะเพื่อเลือกรูป</PT>
              </View>
            </SlipBox>
          </Pressable>
          <Btn className="mt-[22px]" label="ส่งสลิปตรวจสอบ" disabled onPress={() => undefined} testID="checkout-pp-send" />
        </>
      )}
      {error ? <PT className="mt-3 text-[15px] text-[#B42318]">{error}</PT> : null}
      <QrPreview url={qrPreviewUrl} onClose={() => setQrPreviewUrl(null)} />
    </View>
  );
}

function firstTab(status: { card?: boolean; promptpay?: boolean }): 'spp' | 'card' | 'pp' {
  return status.promptpay ? 'pp' : status.card ? 'spp' : 'card';
}

/** In-app checkout (approved design B): order summary left, PromptPay / card right. */
/** While payments are off (src/lib/payments.ts) a direct link to the checkout goes back to the plans, whose buttons open LINE. */
export default function CheckoutPage() {
  const { open, status } = useBillingStatus();
  const { paid, plan } = useLocalSearchParams<{ paid?: string; plan?: string }>();
  // Reached: the plan picked on /plans has done its job.
  useEffect(() => clearPlanIntent(), []);
  if (open === null) return null;
  if (!open) return <Redirect href={paid === '1' ? '/kru/plans?checkout=returned' : plan === 'year' || plan === 'month' ? `/kru/plans?checkout=off&plan=${plan}` : '/kru/plans'} />;
  return <CheckoutPageOpen status={status} />;
}

function CheckoutPageOpen({ status }: { status: ReturnType<typeof useBillingStatus>['status'] }) {
  const me = useKruMe();
  const params = useLocalSearchParams<{ plan?: string; paid?: string; redirect_status?: string; }>();
  const plan: PassPlan = params.plan === 'month' ? 'month' : 'year';
  const redirectStatus = params.redirect_status;
  const isReturnFail =
    params.paid === '1' &&
    redirectStatus != null &&
    redirectStatus !== 'succeeded' &&
    redirectStatus !== 'processing';
  const isCardWait = params.paid === '1' && !isReturnFail;
  // PromptPay first, cards second (L, 2026-12-23): the fixed card fee is a big share of a 45 baht plan.
  // 'spp' = Stripe PromptPay on the page; 'pp' = our own PromptPay ID with a checked slip, when it is set up.
  const [tab, setTab] = useState<'spp' | 'card' | 'pp' | null>(() => (status ? firstTab(status) : null));
  const [popup, setPopup] = useState<'paid' | 'wait' | null>(null);
  const [redirectError, setRedirectError] = useState<string | null>(
    isReturnFail ? 'ชำระเงินไม่สำเร็จ ลองอีกครั้งหรือใช้พร้อมเพย์' : null,
  );
  const [until, setUntil] = useState<number | null>(null);
  // Stripe PromptPay is paid: the page itself says so and asks for the slip (no popup).
  const [qrPaid, setQrPaid] = useState(false);
  // The plan's end before this payment. The learner is loaded again once the pass is written, so the
  // date shown must not add the new days a second time.
  const endBefore = useRef<number | null | undefined>(undefined);
  const handledReturn = useRef<string | null>(null);
  const aliveRef = useRef(true);
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const meLoaded = Boolean(me);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (waitTimerRef.current) {
        clearTimeout(waitTimerRef.current);
        waitTimerRef.current = null;
      }
    };
  }, []);

  const native = isNativeCompanionMode();

  useEffect(() => {
    if (native || !status) return;
    setTab((t) => t ?? firstTab(status));
  }, [native, status]);

  useEffect(() => {
    if (native) return;
    if (params.paid !== '1') {
      handledReturn.current = null;
      setRedirectError(null);
      return;
    }
    const returnKey = `${params.paid}:${redirectStatus ?? ''}`;
    if (isReturnFail) {
      setPopup(null);
      setRedirectError('ชำระเงินไม่สำเร็จ ลองอีกครั้งหรือใช้พร้อมเพย์');
      handledReturn.current = returnKey;
      return;
    }
    if (!meLoaded || handledReturn.current === returnKey) return;
    setRedirectError(null);

    let alive = true;
    const initial = getKruMe();
    const baseline = initial?.passUntil ?? initial?.trial.passUntil ?? null;
    const isConfirmed = (cur: ReturnType<typeof getKruMe>) => {
      const p = cur?.passUntil ?? cur?.trial.passUntil ?? null;
      if (typeof p !== 'number' || p <= Date.now()) return { ok: false as const, until: null };
      if (baseline !== null && baseline > Date.now()) {
        return { ok: p > baseline || redirectStatus === 'succeeded', until: p };
      }
      return { ok: true as const, until: p };
    };

    (async () => {
      const maxAttempts = redirectStatus === 'processing' ? 1 : 4;
      for (let i = 0; i < maxAttempts; i++) {
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 1500));
          if (!alive) return;
        }
        await refreshKruMe().catch(() => undefined);
        if (!alive) return;
        const check = isConfirmed(getKruMe());
        if (check.ok) {
          handledReturn.current = returnKey;
          if (check.until) setUntil(check.until);
          setPopup('paid');
          return;
        }
      }
      if (alive) {
        handledReturn.current = returnKey;
        setPopup('wait');
      }
    })();

    return () => {
      alive = false;
    };
  }, [params.paid, redirectStatus, isReturnFail, meLoaded]);

  if (!me) return <KruPage testID="kru-checkout"><Loading /></KruPage>;
  // Option A: iOS/Android never mount CardPay (Stripe) or PromptPayPay (web DOM) and never sell.
  if (native) return <NativeCompanionNotice me={me} page="checkout" title="สิทธิ์การใช้งานซิงก์จากบัญชี" />;

  const price = status ? status.prices[plan].price : plan === 'year' ? DEFAULT_PRICING.year : DEFAULT_PRICING.month;
  const passEnd = me.passUntil ?? me.trial.passUntil ?? status?.passUntil ?? null;
  if (endBefore.current === undefined) endBefore.current = passEnd;
  const from = Math.max(Date.now(), endBefore.current ?? 0);
  const newUntil = until ?? from + PASS_DAYS[plan] * DAY;

  const paid = (o?: PromptPayOrder) => {
    setRedirectError(null);
    // The expected date first, then the one the server really stored (never the plan's days added a second time).
    setUntil(o?.passUntil ?? newUntil);
    if (o) void refreshKruMe().catch(() => undefined);
    else void waitForPass();
    if (!o) setPopup('paid');
  };

  // The webhook writes the pass a moment after Stripe answers: load the learner until the new end is there,
  // so the date and the header pill are the real ones.
  const waitForPass = async () => {
    for (let i = 0; i < 6; i++) {
      if (!aliveRef.current) return;
      await refreshKruMe().catch(() => undefined);
      if (!aliveRef.current) return;
      const cur = getKruMe();
      const end = cur?.passUntil ?? cur?.trial.passUntil ?? null;
      if (end !== null && end > Date.now() && end !== endBefore.current) {
        setUntil(end);
        return;
      }
      if (i < 5) {
        await new Promise<void>((resolve) => {
          waitTimerRef.current = setTimeout(() => {
            waitTimerRef.current = null;
            resolve();
          }, 2000);
        });
      }
    }
  };

  const tabs: ['spp' | 'card' | 'pp', string][] = [];
  if (status?.promptpay) tabs.push(['pp', '📱 พร้อมเพย์']);
  else if (status?.card) tabs.push(['spp', '📱 พร้อมเพย์']);
  if (status?.card !== false) tabs.push(['card', '💳 บัตร']);
  const trimmedEmail = me.user.email?.trim() ?? '';
  const realEmail = trimmedEmail && !PLACEHOLDER_EMAIL.test(trimmedEmail) ? trimmedEmail : undefined;

  return (
    <KruPage testID="kru-checkout">
      <View>
      <BackLink href="/kru/plans" label="เปลี่ยนแพ็กเกจ" />
      <View className="mt-5 gap-5 md:mt-7 md:flex-row md:gap-8">
        <View className="md:flex-1">
        <View testID="checkout-summary" className="rounded-[28px] border-[1.5px] border-cocoa-900 bg-[#FFF6DC] p-5 md:p-7">
          <PT className="font-head text-[18px] font-bold">สรุปคำสั่งซื้อ</PT>
          <View className="mt-[18px] flex-row items-center justify-between gap-3">
            <PT className="flex-shrink text-[15px] md:text-[16px]">{`แพ็กเกจ${plan === 'year' ? 'รายปี · 365' : 'รายเดือน · 30'} วัน`}</PT>
            <PT className="text-[17px] font-bold">{baht(price)}</PT>
          </View>
          <View className="mt-[14px] hidden gap-2 md:flex">
            {(plan === 'year' ? ['ฝึกไม่จำกัด ทุกภาค', 'แฟ้มสะสมงาน + สัมภาษณ์', 'จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ'] : ['ฝึกไม่จำกัด ทุกภาค', 'จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ']).map((t) => (
              <PT key={t} className="text-[15px] md:text-[16px]">{`✓  ${t}`}</PT>
            ))}
          </View>
          <View className="mt-[22px] flex-row items-baseline justify-between border-t-[1.5px] border-dashed border-cocoa-900 pt-[18px]">
            <PT className="text-[15px] md:text-[16px] font-bold">ยอดชำระ</PT>
            <PT className="font-head text-[28px] font-bold md:text-[32px]" testID="checkout-total">{baht(price)}</PT>
          </View>
          <PT className="mt-[10px] text-[15px] text-[#8A7767]">{`ใช้ได้ถึง ${thaiDate(newUntil)}`}</PT>
        </View>
          <View className="my-auto hidden items-center pt-6 md:flex">
            <Art name="login" width={tab === 'card' ? 300 : 420} motion testID="checkout-art" />
          </View>
        </View>

        <View testID="checkout-form" className="rounded-[28px] border-[1.5px] border-cocoa-900 bg-white p-5 md:flex-1 md:self-start md:p-7">
          <PT className="font-head text-[18px] font-bold">ชำระเงิน</PT>
          {redirectError ? (
            <View testID="checkout-redirect-error" className="mt-4 rounded-[16px] border-[1.5px] border-[#E5484D] bg-[#FDEEEE] px-4 py-3">
              <PT className="text-[15px] font-bold text-[#B42318]">{redirectError}</PT>
            </View>
          ) : null}
          {tabs.length > 1 && !qrPaid ? (
            <View className="mt-[18px] flex-row gap-3">
              {tabs.map(([k, label]) => (
                <Pressable
                  key={k}
                  testID={`checkout-tab-${k}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === k }}
                  onPress={() => setTab(k)}
                  className={`flex-1 items-center justify-center rounded-[16px] border-[1.5px] p-[14px] ${tab === k ? 'border-cocoa-900 bg-[#D6EFFC]' : 'border-[#EADBBE] bg-white'}`}
                >
                  <PT className="text-[17px] font-bold">{label}</PT>
                </Pressable>
              ))}
            </View>
          ) : null}
          {tab === 'spp' ? (
            <StripePromptPay
              plan={plan}
              price={price}
              userId={me.user.id}
              email={realEmail}
              savedEmail={me.user.payEmail ?? undefined}
              until={newUntil}
              paid={qrPaid}
              onPaid={(resumed) => {
                setRedirectError(null);
                // Coming back to a payment already in: the learner loaded with the page has the new end.
                setUntil(resumed && typeof passEnd === 'number' && passEnd > Date.now() ? passEnd : newUntil);
                setQrPaid(true);
                if (!resumed) void waitForPass();
              }}
            />
          ) : null}
          {tab === 'card' ? <CardPay cardOnly={tabs.length > 1} plan={plan} price={price} userId={me.user.id} email={realEmail} onPaid={() => paid()} onWait={() => setPopup('wait')} /> : null}
          {tab === 'pp' ? <PromptPayPay plan={plan} onPaid={(o) => paid(o)} onReview={() => setPopup('wait')} /> : null}
          <PT className="mt-3 text-center text-[13px] md:text-[14px] text-[#8A7767]">{`🔒 ปลอดภัยผ่าน Stripe${tab === 'pp' ? ' · ตรวจสลิปอัตโนมัติ' : tab === 'card' ? ' · เราไม่เก็บเลขบัตร' : ''}`}</PT>
          <PT className="mt-1 text-center text-[13px] md:text-[14px] text-[#8A7767]" testID="checkout-company">{`ผู้ให้บริการ ${SITE_CONFIG.companyNameTh}`}</PT>
          <View className="mt-3">
            <SupportLink lead="ชำระเงินไม่ได้หรือโอนแล้วไม่เปิดสิทธิ์?" testID="checkout-support" />
          </View>
          <View className="mt-2">
            <LiffBrowserFallback path={`/kru/checkout?plan=${plan}`} />
          </View>
        </View>
      </View>
      </View>

      <NoticePopup
        visible={popup === 'paid'}
        sticker="bee-cheer-confetti"
        title="ชำระเงินสำเร็จ!"
        line={`ใช้งานเต็มรูปแบบได้ถึง ${thaiDate(newUntil)}`}
        action={{ label: 'เริ่มเรียนเลย', onPress: () => router.replace('/kru'), testID: 'checkout-paid-start' }}
        testID="checkout-paid"
      />
      <NoticePopup
        visible={popup === 'wait'}
        onClose={() => setPopup(null)}
        sticker="bee-hourglass"
        title={isCardWait || tab === 'card' ? 'รอยืนยันการชำระเงิน' : 'รอยืนยันพร้อมเพย์'}
        line="เปิดสิทธิ์ให้อัตโนมัติภายในไม่กี่นาที"
        action={{ label: 'กลับหน้าแรก', onPress: () => router.replace('/kru'), testID: 'checkout-wait-home' }}
        testID="checkout-wait"
      />
    </KruPage>
  );
}
