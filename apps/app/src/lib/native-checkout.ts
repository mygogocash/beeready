import { type PassPlan, type PaymentRow, SITE_CONFIG, bangkokDay, formatThaiDate } from '@beeready/shared';
import { Platform } from 'react-native';

/**
 * Option A (Reader / companion app): the iOS and Android binaries never sell anything. No prices, no
 * Buy/Subscribe buttons, no checkout form and no clickable purchase link (Apple 3.1.1 / 3.1.3, Google Play
 * Payments policy). Passes bought on the website sync to the account. See docs/NATIVE_PAYMENT_DECISION.md.
 */

/** Plain-text label only. Never render this as a link or pass it to Linking on native. */
export const COMPANION_SITE_LABEL = SITE_CONFIG.prodHost;

/** True on iOS/Android (everything that is not the web build). */
export function isNativeCompanionMode(os: string = Platform.OS): boolean {
  return os !== 'web';
}

/** Web goes to the in-app checkout; native never navigates and never opens a URL. */
export function startCheckout(
  plan: PassPlan,
  navigate: (href: string) => void,
  os: string = Platform.OS,
): 'checkout' | 'companion' {
  if (isNativeCompanionMode(os)) return 'companion';
  navigate(`/kru/checkout?plan=${plan}`);
  return 'checkout';
}

const TRAVERSAL = /(^|[/\\])\.\.([/\\?#]|$)/;

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

const ALLOWED_KRU_ROUTES: ReadonlySet<string> = new Set([
  '/kru',
  '/kru/about',
  '/kru/attempt',
  '/kru/contact',
  '/kru/faq',
  '/kru/flashcards',
  '/kru/forgot-password',
  '/kru/history',
  '/kru/lesson',
  '/kru/lessons',
  '/kru/login',
  '/kru/mistakes',
  '/kru/notification-settings',
  '/kru/notifications',
  '/kru/part',
  '/kru/phone-auth',
  '/kru/plans',
  '/kru/portfolio',
  '/kru/portfolio-section',
  '/kru/privacy',
  '/kru/profile',
  '/kru/receipt',
  '/kru/register',
  '/kru/reset-password',
  '/kru/round',
  '/kru/saved',
  '/kru/set',
  '/kru/terms',
  '/kru/vocab',
]);

/**
 * Validates a `beeready://kru/...` return deep link against an explicit allowlist of in-app routes
 * (e.g. `/kru/plans`, `/kru/receipt?id=pay_123`). Never allows `ui-kit`, `checkout`, other schemes,
 * other hosts, traversal, or `//`.
 */
export function parseBeeReadyReturnUrl(url: string): string | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2048) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(url)) return null;
  const decodedRaw = safeDecode(url);
  if (decodedRaw === null) return null;
  // `new URL` normalises `..` away in non-special schemes, so check the raw and decoded text first.
  if (TRAVERSAL.test(url) || TRAVERSAL.test(decodedRaw)) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'beeready:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (parsed.host !== 'kru') return null;

  const path = parsed.pathname;
  const decodedPath = safeDecode(path);
  if (decodedPath === null) return null;
  if (path.includes('//') || decodedPath.includes('//')) return null;
  if (TRAVERSAL.test(path) || TRAVERSAL.test(decodedPath)) return null;
  if (path !== '' && !path.startsWith('/')) return null;

  const route = `/kru${path}`.replace(/\/$/, '') || '/kru';
  if (!ALLOWED_KRU_ROUTES.has(route)) return null;
  return `${route}${parsed.search}`;
}

const shortDate = (ms: number) => formatThaiDate(bangkokDay(ms));
const money = (n: number) =>
  `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const longDate = (ms: number) => {
  const [y, m, d] = bangkokDay(ms).split('-').map(Number) as [number, number, number];
  const t = new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543} ${t}`;
};

/** Plain-text Thai receipt summary for the native share sheet. */
export function formatReceiptShareText(row: PaymentRow, customerName: string): string {
  return [
    'ใบเสร็จรับเงิน BeeReady',
    `เลขที่ใบเสร็จ: ${row.receiptNo}`,
    `วันที่ชำระ: ${longDate(row.paidAt)}`,
    `ลูกค้า: ${customerName}`,
    `รายการ: แพ็กเกจ${row.plan === 'year' ? 'รายปี' : 'รายเดือน'} BeeReady`,
    `ระยะเวลา: ${shortDate(row.startsAt)} – ${shortDate(row.expiresAt)}`,
    `ยอดรวม: ${money(row.amount)}`,
    `ช่องทางชำระ: ${row.method === 'promptpay' ? 'พร้อมเพย์' : 'บัตร'}`,
    `สถานะ: ${row.refunded ? 'คืนเงินแล้ว' : 'ชำระแล้ว'}`,
    '',
    'บริษัท ฟอร์มูล่า แอล จำกัด (FORMULA L CO., LTD.)',
    'เลขประจำตัวผู้เสียภาษี 0325569001601',
  ].join('\n');
}
