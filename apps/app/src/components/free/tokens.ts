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

/** The sign-up box text rotates at random, so repeat visitors see different cheerful lines. */
export const SIGNUP_TEXTS = [
  { title: 'รู้คำตอบแล้ว อยากเห็นวิธีคิดด้วยไหม?', sub: 'ลงทะเบียนฟรี ดูเหตุผลทุกข้อ ไม่ต้องใส่บัตร', button: 'ดูวิธีคิดเลย' },
  { title: `วันนี้ทำไปแล้ว ${FREE_ROUND_QUESTIONS} ข้อ เริ่มทำข้อสอบทั้งชุดฟรีเลยตอนนี้`, sub: 'ฝึกต่อไม่จำกัด ภาค ก ข ค ฟรี {{DAYS}} วันแรก', button: 'เริ่มทำชุดเต็มฟรี' },
  { title: 'เก่งขึ้นวันละ 1% เริ่มจากข้อที่เพิ่งทำ', sub: 'ดูเหตุผลทุกข้อ แล้วฝึกต่อได้ทุกวัน ฟรี {{DAYS}} วัน', button: 'เริ่มเลย' },
  { title: 'ข้อที่พลาดวันนี้ คือคะแนนที่ได้เพิ่มพรุ่งนี้', sub: 'ดูวิธีคิดครบทุกข้อ + ข้อสอบชุดเต็ม ฟรีไม่ต้องใส่บัตร', button: 'รับสิทธิ์ฟรี' },
] as const;
