import { FREE_ROUND_QUESTIONS } from '@beeready/shared';

/** Honey & Cocoa colours for the free page (same values as the approved design canvas). */
export const C = {
  honey: '#FFC93C',
  honeySoft: '#FFE08C',
  cocoa: '#4A2C1C',
  cream: '#FFF8E8',
  card: '#FBF1D9',
  sky: '#7CCBF5',
  /** Selection fill (a picked answer): the pale sky of the pictures. */
  skyPale: '#D6EFFC',
  ok: '#2E9E5B',
  bad: '#E5484D',
  warn: '#F2711C',
  muted: '#8A7767',
};

/** The one next step on the result page (L, 2026-12-24: one CTA, and nobody should feel they have to pay yet). */
export const SIGNUP_TEXT = {
  title: `วันนี้ทำไปแล้ว ${FREE_ROUND_QUESTIONS} ข้อ เริ่มทำข้อสอบทั้งชุดฟรีเลยตอนนี้`,
  sub: 'ฝึกต่อไม่จำกัด ภาค ก ข ค ฟรี {{DAYS}} วันแรก',
  button: 'เริ่มทำชุดเต็มฟรี',
  safe: 'ไม่ต้องใส่บัตร',
} as const;
