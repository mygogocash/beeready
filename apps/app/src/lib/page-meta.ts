import { SITE_CONFIG } from '@beeready/shared';

/**
 * One title and description per public page, so search and AI answers can tell the pages apart
 * (Google: unique, descriptive titles and descriptions). Pages not listed keep the home title.
 * Facts here must stay true: no exam dates, nothing that is not live.
 */
export const SITE_TITLE = 'BeeReady · เตรียมสอบครูผู้ช่วย';
export const SITE_DESCRIPTION =
  'เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว บทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปคะแนนเทียบเกณฑ์ 60% ครบทุกภาค · BeeReady by Formula L';

export interface PageMeta {
  title: string;
  description: string;
  /** Path of the canonical URL when it is not the page itself. */
  canonical?: string;
}

const META: Record<string, PageMeta> = {
  '/landing': { title: SITE_TITLE, description: SITE_DESCRIPTION, canonical: '/' },
  '/free': {
    title: 'ฝึกทำข้อสอบครูผู้ช่วย ภาค ก ฟรีวันละ 10 ข้อ ไม่ต้องสมัคร · BeeReady',
    description: 'ลองทำข้อสอบครูผู้ช่วย ภาค ก ฟรีวันละ 10 ข้อ ไม่ต้องสมัคร ดูเฉลยพร้อมเหตุผลหลังทำครบชุด และดูว่าข้อไหนยังพลาดบ่อย · BeeReady by Formula L',
  },
  '/about': {
    title: 'เกี่ยวกับ BeeReady · เตรียมสอบครูผู้ช่วย',
    description: 'BeeReady คือเว็บเตรียมสอบครูผู้ช่วย เรียนสั้น ๆ ฝึกทำข้อสอบจับเวลา อ่านเฉลยพร้อมเหตุผล และเขียนทดบน iPad ได้เหมือนกระดาษ · โดย Formula L',
  },
  '/faq': {
    title: 'คำถามที่พบบ่อย · BeeReady เตรียมสอบครูผู้ช่วย',
    description: 'คำตอบเรื่องทดลองใช้ฟรี ราคา เกณฑ์ผ่าน 60% การใช้งานบน iPad และวิธีดูกำหนดการสมัครสอบ ของ BeeReady เตรียมสอบครูผู้ช่วย',
  },
  '/contact': {
    title: 'ติดต่อ BeeReady · เตรียมสอบครูผู้ช่วย',
    description: 'ติดต่อทีม BeeReady ผ่าน LINE หรืออีเมล สำหรับคำถามเรื่องบัญชี การชำระเงิน และการใช้งาน · BeeReady by Formula L',
  },
  '/kru/privacy': {
    title: 'นโยบายความเป็นส่วนตัว · BeeReady',
    description: 'นโยบายความเป็นส่วนตัวของ BeeReady ข้อมูลที่เก็บ วิธีใช้ และสิทธิของเจ้าของข้อมูลตาม PDPA · บริษัท ฟอร์มูลา แอล จำกัด',
  },
  '/kru/terms': {
    title: 'ข้อกำหนดการใช้งาน · BeeReady',
    description: 'ข้อกำหนดการใช้งาน BeeReady การทดลองใช้ฟรี การชำระเงิน และการใช้เนื้อหา · บริษัท ฟอร์มูลา แอล จำกัด',
  },
  '/login': { title: 'เข้าสู่ระบบ · BeeReady', description: 'เข้าสู่ระบบ BeeReady เพื่อเรียนและฝึกทำข้อสอบครูผู้ช่วยต่อจากเดิม' },
  '/register': { title: 'สมัครใช้ BeeReady ฟรี · เตรียมสอบครูผู้ช่วย', description: 'สมัคร BeeReady ทดลองใช้ฟรี ไม่ต้องใส่บัตร เรียนและฝึกทำข้อสอบครูผู้ช่วย ภาค ก ได้ทันที' },
};

/** Route aliases the Worker serves: /privacy and /terms are the same pages as /kru/privacy and /kru/terms. */
const ALIAS: Record<string, string> = { '/privacy': '/kru/privacy', '/terms': '/kru/terms', '/kru/about': '/about', '/kru/faq': '/faq', '/kru/contact': '/contact', '/kru/login': '/login', '/kru/register': '/register' };

export function metaFor(pathname: string): { meta: PageMeta; url: string } {
  const path = (pathname.replace(/\/+$/, '') || '/') as string;
  const key = ALIAS[path] ?? path;
  const meta = META[key] ?? { title: SITE_TITLE, description: SITE_DESCRIPTION };
  const url = `${SITE_CONFIG.prodOrigin}${meta.canonical ?? (key === '/' ? '/' : key)}`;
  return { meta, url };
}
