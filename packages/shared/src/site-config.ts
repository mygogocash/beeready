import type { Pricing } from './billing';
import type { OfficialDate } from './kru/calendar';

/**
 * Single source of truth for BeeReady brand, canonical domains, contact, and company metadata.
 * Runtime-configurable values (exam dates, prices, trial days, device limit) live in D1 settings
 * and are served via `GET /api/public-config`; the defaults live in `@beeready/shared`.
 */
export const SITE_CONFIG = {
  name: 'BeeReady',
  thaiName: 'บีเรดดี้',
  prodHost: 'beeready.ing',
  wwwHost: 'www.beeready.ing',
  prodOrigin: 'https://beeready.ing',
  supportEmail: 'info@formulal.cc',
  /** The maker's line (L, 2026-12-22): small, never in the logo or a headline. */
  byline: 'BeeReady by Formula L',
  defaultMailFrom: 'BeeReady by Formula L <noreply@formulal.cc>',
  companyNameTh: 'บริษัท ฟอร์มูล่า แอล จำกัด',
  companyLegalName: 'บริษัท ฟอร์มูล่า แอล จำกัด (FORMULA L CO., LTD.)',
  companyRegistration: '0325569001601',
  companyAddress: '88 หมู่ 7 ถนนสุรินทร์-ช่องจอม ตำบลกังแอน อำเภอปราสาท จังหวัดสุรินทร์ 32140',
  lineOaHandle: '@614mmwyf',
  lineOaUrl: 'https://line.me/R/ti/p/@614mmwyf',
  copyrightStartYear: 2026,
} as const;

/** Number of questions in each daily free practice round. */
export const FREE_ROUND_QUESTIONS = 10;

export function copyrightLine(year = new Date().getFullYear()): string {
  return `© ${Math.max(SITE_CONFIG.copyrightStartYear, year)} ${SITE_CONFIG.byline}`;
}

/** Public runtime configuration returned by `GET /api/public-config`. */
export interface PublicConfigResponse {
  officialDates: OfficialDate[];
  pricing: Pricing;
  trialDays: number;
  maxDevices: number;
  passPct: number;
  freeRoundSize: number;
}
