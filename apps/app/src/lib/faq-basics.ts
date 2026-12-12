import { isConfirmed } from '@beeready/shared';

import { getExam } from './content';

/**
 * The questions the landing page shows (the first four of /faq). Kept apart from the full list in
 * faq.ts so the landing page bundles only these; every number comes from the catalog.
 */

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  link?: { href: string; label: string };
}

const exam = getExam();
const mock = exam.mocks?.[0];
const hours = exam.realMinutes && isConfirmed(exam, 'realMinutes') ? exam.realMinutes / 60 : null;

export const FAQ_BASICS: FaqItem[] = [
  {
    id: 'free',
    question: 'BeeReady ใช้ฟรีไหม?',
    answer: 'ฟรี ฝึกบทเรียนทุกบทและทำข้อสอบเสมือนจริงได้โดยไม่ต้องชำระเงินหรือผูกบัตร',
  },
  {
    id: 'account',
    question: 'ต้องสมัครสมาชิกก่อนไหม?',
    answer:
      'ไม่ต้อง กดเริ่มฝึกแล้วใช้ได้เลย ระบบสร้างบัญชีผู้เยี่ยมชม (guest) ให้อัตโนมัติ ถ้าอยากใช้ต่อได้ทุกเครื่อง เข้าสู่ระบบด้วย Google ได้ที่แท็บ "ฉัน" (ถ้าปุ่มยังขึ้นว่า "เร็ว ๆ นี้" แปลว่ายังไม่เปิดให้ใช้)',
  },
  {
    id: 'official',
    question: 'เป็นข้อสอบจริงของสำนักงาน ก.พ. ไหม?',
    answer:
      'ไม่ใช่ BeeReady ไม่ได้เป็นหน่วยงานของรัฐและไม่เกี่ยวข้องกับสำนักงาน ก.พ. ข้อสอบทุกข้อเป็นข้อสอบตัวอย่างที่ทีมเขียนขึ้นใหม่ตามวิชาและหัวข้อในประกาศ ไม่ได้คัดลอกจากข้อสอบเก่าหรือหนังสือ',
  },
  {
    id: 'mock',
    question: 'ข้อสอบเสมือนจริงต่างจาก e-Exam จริงอย่างไร?',
    answer: mock
      ? `เหมือนสอบจริงตรงที่จับเวลา ไม่เฉลยจนกว่าจะส่ง ปักธงข้อที่ไม่แน่ใจและกระโดดไปข้ออื่นได้ ยืนยันก่อนส่ง ส่งอัตโนมัติเมื่อหมดเวลา และตัดสินผ่านด้วยเกณฑ์เดียวกันคือต้องผ่านทุกวิชา ส่วนที่ต่างคือชุดหนึ่งมี ${mock.questionCount} ข้อ ${mock.minutes} นาที${
          hours ? ` (เวลาคิดตามสัดส่วนจากสอบจริงรอบละ ${hours} ชั่วโมง)` : ''
        } ไม่ใช่ข้อสอบเต็มชุด และหน้าจอไม่ได้เหมือนระบบของสำนักงาน ก.พ. ทุกอย่าง`
      : 'ข้อสอบเสมือนจริงกำลังจัดเตรียม',
  },
];
