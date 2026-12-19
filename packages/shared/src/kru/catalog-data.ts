import type { KruCatalog } from './catalog';

/**
 * The ครูผู้ช่วย catalog, bundled into the app and the Worker.
 *
 * Marks follow ก.ค.ศ. ว14/2566 (general round): ภาค ก 200 (คิดวิเคราะห์ 100, ภาษาอังกฤษ 50,
 * ความรู้และลักษณะการเป็นข้าราชการที่ดี 50), ภาค ข 200 (วิชาเอก 100, การจัดการเรียนการสอน 75,
 * กฎหมายและระเบียบที่เกี่ยวข้อง 25), ภาค ค 100 (interview, portfolio, teaching). Pass: 60% per part.
 *
 * Lesson titles are the 12 ภาค ก lessons in the approved design. Only lessons with ready: true have
 * text (content/kru/lessons). The full set's 180 minutes is a placeholder (minutesConfirmed false)
 * until the real announcement is read.
 */
export const KRU_CATALOG: KruCatalog = {
  version: 1,
  examId: 'kru-assistant',
  title: 'ครูผู้ช่วย',
  passPct: 60,
  parts: [
    {
      id: 'a',
      title: 'ภาค ก.',
      subtitle: 'ความรู้ความสามารถทั่วไป: ภาษาอังกฤษ คิดวิเคราะห์ และข้าราชการที่ดี',
      fullMarks: 200,
      contentReady: true,
      format: 'study',
      subjects: [
        {
          id: 'a-analysis',
          partId: 'a',
          title: 'ความสามารถในการคิดวิเคราะห์',
          shortTitle: 'คิดวิเคราะห์',
          fullMarks: 100,
          topics: [
            { id: 'a-analysis-series', title: 'อนุกรมและตัวเลข' },
            { id: 'a-analysis-math', title: 'โจทย์คณิตพื้นฐาน' },
            { id: 'a-analysis-conditions', title: 'เงื่อนไขภาษา' },
            { id: 'a-analysis-summary', title: 'สรุปความ' },
          ],
        },
        {
          id: 'a-english',
          partId: 'a',
          title: 'ภาษาอังกฤษ',
          shortTitle: 'ภาษาอังกฤษ',
          fullMarks: 50,
          topics: [
            { id: 'a-english-grammar', title: 'Grammar' },
            { id: 'a-english-reading', title: 'Reading' },
            { id: 'a-english-vocab', title: 'Vocabulary' },
            { id: 'a-english-conversation', title: 'Conversation' },
          ],
        },
        {
          id: 'a-teacher',
          partId: 'a',
          title: 'ความรู้และลักษณะการเป็นข้าราชการที่ดี',
          shortTitle: 'ข้าราชการที่ดี',
          fullMarks: 50,
          topics: [
            { id: 'a-teacher-law', title: 'กฎหมายการศึกษา' },
            { id: 'a-teacher-ethics', title: 'จรรยาบรรณครู' },
            { id: 'a-teacher-rules', title: 'ระเบียบข้าราชการครู' },
            { id: 'a-teacher-current', title: 'ความรู้รอบตัว' },
          ],
        },
      ],
    },
    {
      id: 'b',
      title: 'ภาค ข.',
      subtitle: 'ความรู้ความสามารถที่ใช้เฉพาะตำแหน่ง: วิชาเอก การจัดการเรียนการสอน และกฎหมาย',
      fullMarks: 200,
      contentReady: false,
      format: 'study',
      subjects: [
        { id: 'b-major', partId: 'b', title: 'วิชาเอก', shortTitle: 'วิชาเอก', fullMarks: 100, topics: [] },
        { id: 'b-teaching', partId: 'b', title: 'การจัดการเรียนการสอน', shortTitle: 'การสอน', fullMarks: 75, topics: [] },
        { id: 'b-law', partId: 'b', title: 'กฎหมายและระเบียบที่เกี่ยวข้อง', shortTitle: 'กฎหมาย', fullMarks: 25, topics: [] },
      ],
    },
    {
      id: 'c',
      title: 'ภาค ค.',
      subtitle: 'ความเหมาะสมกับวิชาชีพ: แฟ้มสะสมงานและสัมภาษณ์',
      fullMarks: 100,
      contentReady: false,
      format: 'portfolio',
      subjects: [],
    },
  ],
  lessons: [
    { id: 'a-en-grammar', partId: 'a', subjectId: 'a-english', order: 1, title: 'Grammar', description: 'Tense, Passive และจุดที่ออกสอบบ่อย', topicIds: ['a-english-grammar'], ready: true },
    { id: 'a-en-reading', partId: 'a', subjectId: 'a-english', order: 2, title: 'Reading', description: 'อ่านจับใจความให้ทันใน 3 นาที', topicIds: ['a-english-reading'], ready: false },
    { id: 'a-en-vocab', partId: 'a', subjectId: 'a-english', order: 3, title: 'Vocabulary', description: 'คำศัพท์ราชการและครูที่เจอบ่อย', topicIds: ['a-english-vocab'], ready: false },
    { id: 'a-en-writing', partId: 'a', subjectId: 'a-english', order: 4, title: 'Writing', description: 'เติมคำและเรียงประโยคให้ถูก', topicIds: ['a-english-grammar'], ready: false },
    { id: 'a-an-series', partId: 'a', subjectId: 'a-analysis', order: 5, title: 'อนุกรมและตัวเลข', description: 'หาแพทเทิร์นของตัวเลขที่หายไป', topicIds: ['a-analysis-series'], ready: true },
    { id: 'a-an-math', partId: 'a', subjectId: 'a-analysis', order: 6, title: 'โจทย์คณิตพื้นฐาน', description: 'ร้อยละ อัตราส่วน และโจทย์ปัญหา', topicIds: ['a-analysis-math'], ready: true },
    { id: 'a-an-conditions', partId: 'a', subjectId: 'a-analysis', order: 7, title: 'เงื่อนไขภาษา', description: 'สรุปจากข้อความให้ไม่หลงเงื่อนไข', topicIds: ['a-analysis-conditions'], ready: false },
    { id: 'a-an-summary', partId: 'a', subjectId: 'a-analysis', order: 8, title: 'สรุปความ', description: 'จับประเด็นหลักจากบทความสั้น', topicIds: ['a-analysis-summary'], ready: false },
    { id: 'a-gt-law', partId: 'a', subjectId: 'a-teacher', order: 9, title: 'กฎหมายการศึกษา', description: 'พ.ร.บ.การศึกษาแห่งชาติ ฉบับย่อ', topicIds: ['a-teacher-law'], ready: false },
    { id: 'a-gt-ethics', partId: 'a', subjectId: 'a-teacher', order: 10, title: 'จรรยาบรรณครู', description: 'มาตรฐานวิชาชีพที่ครูต้องรู้', topicIds: ['a-teacher-ethics'], ready: false },
    { id: 'a-gt-rules', partId: 'a', subjectId: 'a-teacher', order: 11, title: 'ระเบียบข้าราชการครู', description: 'วินัย การลา และสิทธิที่ควรรู้', topicIds: ['a-teacher-rules'], ready: false },
    { id: 'a-gt-current', partId: 'a', subjectId: 'a-teacher', order: 12, title: 'ความรู้รอบตัว', description: 'ข่าวการศึกษาและนโยบายล่าสุด', topicIds: ['a-teacher-current'], ready: false },
  ],
  sets: [
    {
      id: 'a-full-1',
      partId: 'a',
      kind: 'full',
      number: 1,
      title: 'สอบชุดเต็ม ภาค ก. ชุดที่ 1',
      questionCount: 30,
      topicIds: [],
      minutes: 180,
      minutesConfirmed: false,
    },
    { id: 'a-analysis-1', partId: 'a', kind: 'subject', subjectId: 'a-analysis', number: 1, title: 'ฝึกคิดวิเคราะห์ ชุดที่ 1', questionCount: 10, topicIds: ['a-analysis-series', 'a-analysis-math', 'a-analysis-conditions', 'a-analysis-summary'] },
    { id: 'a-english-1', partId: 'a', kind: 'subject', subjectId: 'a-english', number: 1, title: 'ฝึกภาษาอังกฤษ ชุดที่ 1', questionCount: 10, topicIds: ['a-english-grammar', 'a-english-vocab', 'a-english-conversation', 'a-english-reading'] },
    { id: 'a-teacher-1', partId: 'a', kind: 'subject', subjectId: 'a-teacher', number: 1, title: 'ฝึกข้าราชการที่ดี ชุดที่ 1', questionCount: 10, topicIds: ['a-teacher-law', 'a-teacher-ethics', 'a-teacher-rules'] },
  ],
};
