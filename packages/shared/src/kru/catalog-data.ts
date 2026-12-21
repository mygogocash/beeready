import { KRU_PART_A_FULL_MINUTES, KRU_PART_A_SITTINGS, type KruCatalog } from './catalog';
import { KRU_MAJORS } from './majors';

/**
 * The ครูผู้ช่วย catalog, bundled into the app and the Worker.
 *
 * Marks follow ก.ค.ศ. ว14/2566 (general round): ภาค ก 200 (คิดวิเคราะห์ 100, ภาษาอังกฤษ 50,
 * ความรู้และลักษณะการเป็นข้าราชการที่ดี 50), ภาค ข 200 (วิชาเอก 100, การจัดการเรียนการสอน 75,
 * กฎหมายและระเบียบที่เกี่ยวข้อง 25), ภาค ค 100 (interview, portfolio, teaching). All ภาค ก and ข papers are
 * written multiple choice. Pass (ว14/2566 ข้อ 5): at least 60% in each part, so subjects inside a part offset each
 * other; ภาค ก and ข must both reach 60% to be assessed on ภาค ค. There is no separate Thai subject: Thai is
 * การคิดวิเคราะห์เชิงภาษา (Thai reading, main idea, summary, interpretation) inside คิดวิเคราะห์.
 *
 * Lesson titles are the 12 ภาค ก lessons in the approved design. Only lessons with ready: true have
 * text (content/kru/lessons). The full set follows the real ภาค ก: 100 questions at 2 marks (50 + 25 + 25),
 * three timed sittings of 150, 90 and 60 minutes. The bundled sample set below has only the 30 questions
 * in content/kru; the full-size sets come from the question bank. Pass: 60% of the ภาค ก total (120/200); question counts and times are not in ว14/2566, so unconfirmed.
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
            { id: 'a-analysis-inequalities', title: 'เงื่อนไขสัญลักษณ์และอสมการ' },
            { id: 'a-analysis-tables', title: 'การวิเคราะห์ตารางและกราฟ' },
            { id: 'a-analysis-logic', title: 'อุปมาอุปไมยและการสรุปเหตุผล' },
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
            { id: 'a-teacher-admin', title: 'พ.ร.บ.ระเบียบบริหารราชการแผ่นดิน' },
            { id: 'a-teacher-governance', title: 'หลักธรรมาภิบาลและการบริหารกิจการบ้านเมืองที่ดี' },
            { id: 'a-teacher-procedure', title: 'วิธีปฏิบัติราชการทางปกครองและความรับผิดทางละเมิด' },
            { id: 'a-teacher-conduct', title: 'มาตรฐานทางจริยธรรมและวินัยข้าราชการ' },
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
        {
          id: 'b-major',
          partId: 'b',
          title: 'วิชาเอก',
          shortTitle: 'วิชาเอก',
          fullMarks: 100,
          topics: [
            { id: 'b-major-stem', title: 'กลุ่มวิทยาศาสตร์และคณิตศาสตร์' },
            { id: 'b-major-humanities', title: 'กลุ่มภาษาและมนุษยศาสตร์' },
            { id: 'b-major-early', title: 'ปฐมวัยและประถมศึกษา' },
            ...KRU_MAJORS.map((m) => ({ id: `b-${m.id}`, title: m.title })),
          ],
        },
        {
          id: 'b-teaching',
          partId: 'b',
          title: 'การจัดการเรียนการสอน',
          shortTitle: 'การสอน',
          fullMarks: 75,
          topics: [
            { id: 'b-teaching-curriculum', title: 'หลักสูตรและการจัดการเรียนรู้' },
            { id: 'b-teaching-psychology', title: 'จิตวิทยาการศึกษาและการแนะแนว' },
            { id: 'b-teaching-assessment', title: 'การวัดและประเมินผลการศึกษา' },
          ],
        },
        {
          id: 'b-law',
          partId: 'b',
          title: 'กฎหมายและระเบียบที่เกี่ยวข้อง',
          shortTitle: 'กฎหมาย',
          fullMarks: 25,
          topics: [
            { id: 'b-law-education', title: 'กฎหมายและระเบียบที่เกี่ยวข้องกับการศึกษา' },
          ],
        },
      ],
    },
    {
      id: 'c',
      title: 'ภาค ค.',
      subtitle: 'ความเหมาะสมกับวิชาชีพ: แฟ้มสะสมงานและสัมภาษณ์',
      fullMarks: 100,
      contentReady: false,
      format: 'portfolio',
      subjects: [
        {
          id: 'c-sjt',
          partId: 'c',
          title: 'สถานการณ์จำลองและสมรรถนะวิชาชีพ',
          shortTitle: 'SJT',
          fullMarks: 100,
          topics: [
            { id: 'c-sjt-ethics', title: 'คุณธรรม จริยธรรม และอุดมการณ์ความเป็นครู' },
            { id: 'c-sjt-demo', title: 'การสาธิตการสอนและสัมภาษณ์' },
          ],
        },
      ],
    },
  ],
  lessons: [
    { id: 'a-en-grammar', partId: 'a', subjectId: 'a-english', order: 1, title: 'Grammar', description: 'Tense, Passive และจุดที่ออกสอบบ่อย', topicIds: ['a-english-grammar'], ready: true },
    { id: 'a-en-reading', partId: 'a', subjectId: 'a-english', order: 2, title: 'Reading', description: 'อ่านจับใจความให้ทันใน 3 นาที', topicIds: ['a-english-reading'], ready: true },
    { id: 'a-en-vocab', partId: 'a', subjectId: 'a-english', order: 3, title: 'Vocabulary', description: 'คำศัพท์ราชการและครูที่เจอบ่อย', topicIds: ['a-english-vocab'], ready: true },
    { id: 'a-en-conversation', partId: 'a', subjectId: 'a-english', order: 4, title: 'Conversation', description: 'ตอบให้ตรงหน้าที่: ขอบคุณ ขอร้อง เสนอ ชวน และโทรศัพท์', topicIds: ['a-english-conversation'], ready: true },
    { id: 'a-en-writing', partId: 'a', subjectId: 'a-english', order: 5, title: 'Writing', description: 'เติมคำและเรียงประโยคให้ถูก', topicIds: ['a-english-grammar'], ready: true },
    { id: 'a-an-series', partId: 'a', subjectId: 'a-analysis', order: 6, title: 'อนุกรมและตัวเลข', description: 'หาแพทเทิร์นของตัวเลขที่หายไป', topicIds: ['a-analysis-series'], ready: true },
    { id: 'a-an-math', partId: 'a', subjectId: 'a-analysis', order: 7, title: 'โจทย์คณิตพื้นฐาน', description: 'ร้อยละ อัตราส่วน และโจทย์ปัญหา', topicIds: ['a-analysis-math'], ready: true },
    { id: 'a-an-equation', partId: 'a', subjectId: 'a-analysis', order: 8, title: 'สมการและโจทย์ปัญหา', description: 'ตั้งสมการจากโจทย์ แล้วแก้ทีละบรรทัด', topicIds: ['a-analysis-math'], ready: true },
    { id: 'a-an-fraction', partId: 'a', subjectId: 'a-analysis', order: 9, title: 'สมการเศษส่วน', description: 'คูณ ค.ร.น. ให้เศษส่วนหาย แล้วแก้ทีละบรรทัด', topicIds: ['a-analysis-math'], ready: true },
    { id: 'a-an-conditions', partId: 'a', subjectId: 'a-analysis', order: 10, title: 'เงื่อนไขภาษา', description: 'สรุปจากข้อความให้ไม่หลงเงื่อนไข', topicIds: ['a-analysis-conditions'], ready: true },
    { id: 'a-an-ineq', partId: 'a', subjectId: 'a-analysis', order: 11, title: 'เงื่อนไขสัญลักษณ์และอสมการ', description: 'ต่อเครื่องหมายเป็นห่วงโซ่ และแก้อสมการตัวเลข', topicIds: ['a-analysis-inequalities'], ready: true },
    { id: 'a-an-tables', partId: 'a', subjectId: 'a-analysis', order: 12, title: 'การวิเคราะห์ตารางและกราฟ', description: 'อ่านตาราง กราฟแท่ง กราฟเส้น วงกลม และสูตรร้อยละ', topicIds: ['a-analysis-tables'], ready: true },
    { id: 'a-an-logic', partId: 'a', subjectId: 'a-analysis', order: 13, title: 'อุปมาอุปไมยและการสรุปเหตุผล', description: 'หาคำเชื่อมของคู่คำ และสรุปจาก ถ้า...แล้ว... ให้ถูก', topicIds: ['a-analysis-logic'], ready: true },
    { id: 'a-an-summary', partId: 'a', subjectId: 'a-analysis', order: 14, title: 'สรุปความ', description: 'จับประเด็นหลักจากบทความสั้น', topicIds: ['a-analysis-summary'], ready: true },
    { id: 'a-gt-law', partId: 'a', subjectId: 'a-teacher', order: 15, title: 'กฎหมายการศึกษา', description: 'พ.ร.บ.การศึกษาแห่งชาติ ฉบับย่อ', topicIds: ['a-teacher-law'], ready: true },
    { id: 'a-gt-ethics', partId: 'a', subjectId: 'a-teacher', order: 16, title: 'จรรยาบรรณครู', description: 'มาตรฐานวิชาชีพที่ครูต้องรู้', topicIds: ['a-teacher-ethics'], ready: true },
    { id: 'a-gt-rules', partId: 'a', subjectId: 'a-teacher', order: 17, title: 'ระเบียบข้าราชการครู', description: 'ครูผู้ช่วย วินัย โทษ 5 สถาน และสิทธิอุทธรณ์', topicIds: ['a-teacher-rules'], ready: true },
    { id: 'a-gt-admin', partId: 'a', subjectId: 'a-teacher', order: 18, title: 'พ.ร.บ.ระเบียบบริหารราชการแผ่นดิน', description: 'ส่วนกลาง ภูมิภาค ท้องถิ่น นิติบุคคล และกฎหมายที่ใช้ตั้งหน่วยงาน', topicIds: ['a-teacher-admin'], ready: true },
    { id: 'a-gt-governance', partId: 'a', subjectId: 'a-teacher', order: 19, title: 'ธรรมาภิบาล', description: 'เป้าหมาย 7 ข้อ หลัก 6 ประการ ตอบหนังสือ 15 วัน และการเปิดเผยข้อมูล', topicIds: ['a-teacher-governance'], ready: true },
    { id: 'a-gt-procedure', partId: 'a', subjectId: 'a-teacher', order: 20, title: 'วิธีปฏิบัติราชการทางปกครอง', description: 'ผู้พิจารณาที่เป็นกลาง เหตุผลในคำสั่ง อุทธรณ์ 15 วัน และความรับผิดทางละเมิด', topicIds: ['a-teacher-procedure'], ready: true },
    { id: 'a-gt-conduct', partId: 'a', subjectId: 'a-teacher', order: 21, title: 'มาตรฐานทางจริยธรรม', description: 'มาตรฐาน 7 ข้อ ประมวลจริยธรรม ก.ม.จ. และความต่างจากวินัยและจรรยาบรรณ', topicIds: ['a-teacher-conduct'], ready: true },
    { id: 'a-gt-current', partId: 'a', subjectId: 'a-teacher', order: 22, title: 'ความรู้รอบตัว', description: 'ผู้บริหาร ศธ. นโยบาย All-In และหน่วยงานใหม่', topicIds: ['a-teacher-current'], ready: true },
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
      minutes: KRU_PART_A_FULL_MINUTES,
      minutesConfirmed: false,
      sittings: KRU_PART_A_SITTINGS.map((x) => ({ ...x })),
    },
    { id: 'a-analysis-1', partId: 'a', kind: 'subject', subjectId: 'a-analysis', number: 1, title: 'ฝึกคิดวิเคราะห์ ชุดที่ 1', questionCount: 10, topicIds: ['a-analysis-series', 'a-analysis-math', 'a-analysis-conditions', 'a-analysis-summary'] },
    { id: 'a-english-1', partId: 'a', kind: 'subject', subjectId: 'a-english', number: 1, title: 'ฝึกภาษาอังกฤษ ชุดที่ 1', questionCount: 10, topicIds: ['a-english-grammar', 'a-english-vocab', 'a-english-conversation', 'a-english-reading'] },
    { id: 'a-teacher-1', partId: 'a', kind: 'subject', subjectId: 'a-teacher', number: 1, title: 'ฝึกข้าราชการที่ดี ชุดที่ 1', questionCount: 10, topicIds: ['a-teacher-law', 'a-teacher-ethics', 'a-teacher-rules'] },
  ],
};
