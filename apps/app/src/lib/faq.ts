import { isConfirmed } from '@beeready/shared';

import { catalog, getExam, subjectsOf } from './content';
import { FAQ_BASICS, type FaqItem } from './faq-basics';

export type { FaqItem } from './faq-basics';

/**
 * Questions for /faq and its FAQPage structured data: the landing page's four (faq-basics.ts) and
 * the rest. Every number comes from the catalog (checked against the OCSC announcement, see
 * REPORT.md), so a catalog change updates the answers too. Answers are plain text: the structured
 * data uses them as they are, and the page adds the optional link under the answer.
 */

const exam = getExam();
const subjects = subjectsOf(exam);
const practiceCount = new Set(subjects.flatMap((s) => s.units.flatMap((u) => u.questionIds))).size;
const mockCount = (exam.mocks ?? []).reduce((n, m) => n + m.questionCount, 0);
const totalMarks = subjects.reduce((n, s) => n + s.fullMarks, 0);
const hours = exam.realMinutes && isConfirmed(exam, 'realMinutes') ? exam.realMinutes / 60 : null;
const otherExams = catalog.exams.filter((e) => !e.available).map((e) => e.title.replace(/^ก\.พ\. ภาค ก ระดับ\s*/, ''));
const marks = subjects.map((s) => `${s.title} ${s.fullMarks} คะแนน (ผ่าน ${s.passPct}%)`).join(', ');

const MORE: FaqItem[] = [
  {
    id: 'progress',
    question: 'ความคืบหน้าของฉันเก็บไว้ที่ไหน?',
    answer:
      'เก็บไว้ที่เซิร์ฟเวอร์ของ BeeReady ผูกกับบัญชีของคุณ ถ้าใช้แบบผู้เยี่ยมชม บัญชีจะผูกกับเบราว์เซอร์เครื่องนั้น ถ้าล้างข้อมูลเบราว์เซอร์หรือเปลี่ยนเครื่องจะกลับมาใช้บัญชีเดิมไม่ได้ และบัญชีผู้เยี่ยมชมที่ไม่ได้ใช้ 90 วันจะถูกลบ ถ้าเข้าสู่ระบบด้วย Google ความคืบหน้าจะย้ายเข้าบัญชี Google และใช้ต่อได้ทุกเครื่อง',
  },
  {
    id: 'marks',
    question: 'สอบ ก.พ. ภาค ก มีกี่วิชา คะแนนเต็มและเกณฑ์ผ่านเท่าไร?',
    answer: `ระดับปริญญาตรีมี ${subjects.length} วิชา รวม ${totalMarks} คะแนน ได้แก่ ${marks} ต้องผ่านทุกวิชาในการสอบครั้งเดียวกัน${
      hours ? ` สอบรอบละ ${hours} ชั่วโมง` : ''
    } (ตามประกาศรับสมัครสอบ e-Exam ประจำปี 2570 ของสำนักงาน ก.พ.)`,
  },
  {
    id: 'dates',
    question: 'วันสอบในแอปมาจากไหน?',
    answer:
      'มาจากวันที่คุณกรอกเองตอนเริ่มใช้ (เลือก "ยังไม่ทราบวันสอบ" ได้ และแก้ภายหลังได้ที่แท็บ "ฉัน" แล้วกด "แก้ไข") BeeReady ไม่ได้ดึงตารางสอบจากสำนักงาน ก.พ. โดยอัตโนมัติ ดูประกาศรับสมัครและวันสอบที่เป็นทางการได้จากเว็บไซต์ของสำนักงาน ก.พ.',
    link: exam.source?.urls[1] ? { href: exam.source.urls[1], label: 'เว็บไซต์สำนักงาน ก.พ.' } : undefined,
  },
  {
    id: 'report',
    question: 'เจอข้อสอบหรือเฉลยผิด แจ้งได้อย่างไร?',
    answer:
      'ระหว่างฝึก กดรูปธง (แจ้งปัญหาข้อนี้) ที่ข้อนั้น แล้วเลือกเหตุผล ทีมงานจะตรวจและแก้ไข หรือส่งข้อความผ่านหน้าติดต่อเรา โดยเลือกเรื่อง "ข้อสอบหรือเฉลยผิด"',
    link: { href: '/contact', label: 'ติดต่อเรา' },
  },
  {
    id: 'delete',
    question: 'ลบข้อมูลของฉันได้อย่างไร?',
    answer:
      'ไปที่แท็บ "ฉัน" แล้วกด "ล้างความคืบหน้า" ระบบจะลบความคืบหน้าทั้งหมดทั้งในเครื่องและบนเซิร์ฟเวอร์ ถ้าต้องการลบบัญชีทั้งหมด ส่งข้อความถึงเราโดยเลือกเรื่อง "บัญชีและข้อมูลส่วนตัว"',
    link: { href: '/contact', label: 'ขอลบบัญชี' },
  },
  {
    id: 'content',
    question: 'ตอนนี้มีข้อสอบกี่ข้อ?',
    answer: `ตอนนี้มีข้อฝึก ${practiceCount} ข้อใน ${subjects.length} วิชา แบ่งเป็นบทสั้น ๆ ตามหัวข้อ และข้อสอบเสมือนจริง ${exam.mocks?.length ?? 0} ชุด (${mockCount} ข้อ) ทีมงานกำลังเขียนข้อสอบเพิ่ม`,
  },
  {
    id: 'levels',
    question: 'มีข้อสอบระดับอื่นไหม?',
    answer: `ตอนนี้มีเฉพาะ ${exam.title}${otherExams.length ? ` ส่วน ${otherExams.join(', ')} เร็ว ๆ นี้` : ''}`,
  },
  {
    id: 'device',
    question: 'ต้องดาวน์โหลดแอปไหม ใช้บนมือถือได้หรือเปล่า?',
    answer: 'ไม่ต้องดาวน์โหลด เปิดผ่านเบราว์เซอร์ได้ทั้งมือถือ แท็บเล็ต และคอมพิวเตอร์',
  },
  {
    id: 'offline',
    question: 'ใช้ตอนไม่มีอินเทอร์เน็ตได้ไหม?',
    answer:
      'ส่วนใหญ่ต้องต่ออินเทอร์เน็ต เพราะเฉลยเก็บไว้ที่เซิร์ฟเวอร์ การตรวจคำตอบระหว่างฝึกและผลข้อสอบเสมือนจริงจึงต้องออนไลน์ ถ้าเน็ตหลุดระหว่างทำข้อสอบเสมือนจริง ทำต่อจนส่งได้ คำตอบจะถูกเก็บไว้ในเครื่องและส่งให้ตรวจเมื่อกลับมาออนไลน์',
  },
  {
    id: 'contact',
    question: 'ติดต่อทีมงานได้ทางไหน?',
    answer: 'ส่งข้อความผ่านแบบฟอร์มในหน้าติดต่อเรา ทีมงานจะตอบกลับทางอีเมลที่คุณกรอกไว้',
    link: { href: '/contact', label: 'ไปหน้าติดต่อเรา' },
  },
];

const ORDER = ['free', 'account', 'progress', 'official', 'mock', 'marks', 'dates', 'report', 'delete', 'content', 'levels', 'device', 'offline', 'contact'];
const byId = new Map([...FAQ_BASICS, ...MORE].map((f) => [f.id, f]));

/** All questions, in reading order. */
export const FAQ: FaqItem[] = ORDER.map((id) => byId.get(id)!);

/** schema.org FAQPage for /faq (Google reads the question and the plain-text answer). */
export function faqJsonLd(items: readonly FaqItem[] = FAQ): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: 'th',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
}
