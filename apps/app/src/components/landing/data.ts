import {
  DEFAULT_PRICING,
  DEFAULT_PROMO,
  DEFAULT_SESSIONS,
  FREE_ROUND_QUESTIONS,
  KRU_CATALOG,
  KRU_MAJORS,
  OFFICIAL_DATES,
  PASS_DAYS,
  SITE_CONFIG,
  formatThaiDate,
  type OfficialDate,
  type PublicConfigResponse,
} from '@beeready/shared';

export const SITE_URL = SITE_CONFIG.prodOrigin;
export const LINE_OA_URL = SITE_CONFIG.lineOaUrl;

export const DEFAULT_PUBLIC_CONFIG: PublicConfigResponse = {
  officialDates: OFFICIAL_DATES.filter((d) => d.confirmed),
  pricing: DEFAULT_PRICING,
  trialDays: DEFAULT_PROMO.trialDays,
  maxDevices: DEFAULT_SESSIONS.maxDevices,
  passPct: KRU_CATALOG.passPct,
  freeRoundSize: FREE_ROUND_QUESTIONS,
};

export const SAMPLE_QUESTION = {
  tag: 'ข้อสอบตัวอย่าง',
  prompt: 'สมุด 20 เล่ม เล่มละ 50 บาท ลด 10% แล้วใช้คูปองหักอีก 50 บาท จ่ายเท่าไร',
  choices: [
    { key: 'ก', label: '900 บาท', correct: false },
    { key: 'ข', label: '850 บาท', correct: true },
    { key: 'ค', label: '950 บาท', correct: false },
    { key: 'ง', label: '800 บาท', correct: false },
  ],
  correctExplanation: 'อยากรู้ว่าคิดยังไง? เฉลยพร้อมเหตุผลอยู่ข้างในหลังเข้าสู่ระบบ',
} as const;

export const SAMPLE_CORRECT_CHOICE = SAMPLE_QUESTION.choices.find((c) => c.correct) ?? SAMPLE_QUESTION.choices[0];

export type ScheduleItem = {
  date: string;
  time: string;
  title: string;
  desc: string;
  cta: string;
  href: string;
  icon: string;
  dotColor: string;
  iconBg: string;
};

/**
 * Builds landing schedule rows dynamically from admin-managed `officialDates` (with built-in
 * `OFFICIAL_DATES` from `@beeready/shared` as SSR default).
 */
export function buildScheduleItems(dates: readonly OfficialDate[]): ScheduleItem[] {
  const apply = dates.find((d) => d.type === 'apply');
  const exam = dates.find((d) => d.type === 'exam');
  const items: ScheduleItem[] = [];
  if (apply) {
    items.push({
      date: formatThaiDate(apply.day),
      time: '',
      title: 'เปิดรับสมัครสอบครูผู้ช่วย',
      desc: 'เริ่มสมัครได้วันนี้ ดูขั้นตอนและเอกสารที่ต้องเตรียมไว้ก่อน',
      cta: 'ดูขั้นตอนการสมัคร',
      href: '/login',
      icon: '/landing-img/s/prop-calendar-circled.svg',
      dotColor: '#FFD24D',
      iconBg: '#FFE7A0',
    });
    if (apply.until) {
      items.push({
        date: formatThaiDate(apply.until),
        time: '',
        title: 'ปิดรับสมัคร',
        desc: 'วันสุดท้ายของการสมัคร เช็กให้ครบก่อนกดส่งนะ',
        cta: 'ดูรายการเช็กก่อนส่ง',
        href: '/login',
        icon: '/landing-img/s/prop-checklist.svg',
        dotColor: '#7CCBF5',
        iconBg: '#D6EFFC',
      });
    }
  }
  if (exam) {
    items.push({
      date: formatThaiDate(exam.day),
      time: '09:00 น.',
      title: 'วันสอบ ภาค ก และ ข',
      desc: 'สอบเช้า 09:00 น. เตรียมบัตรและของที่ต้องใช้ให้พร้อม',
      cta: 'ดูวิธีเตรียมตัววันสอบ',
      href: '/login',
      icon: '/landing-img/s/prop-exam-paper.svg',
      dotColor: '#FFC4D3',
      iconBg: '#FFD9E2',
    });
  }
  return items;
}

/** Picks the earliest upcoming official date (09:00 ICT) for the hero countdown, or the last date if all passed. */
export function countdownTargetIso(dates: readonly OfficialDate[], nowMs: number): string {
  const candidates = dates.map((d) => `${d.day}T09:00:00+07:00`).filter((iso) => Number.isFinite(Date.parse(iso)));
  const upcoming = candidates.find((iso) => Date.parse(iso) > nowMs);
  return upcoming ?? candidates[candidates.length - 1] ?? `${OFFICIAL_DATES[0]!.day}T09:00:00+07:00`;
}

export const IPAD_BENEFITS = [
  'ไม่เปลืองกระดาษ เขียน จด คิดเลขบนจอได้เลย',
  'ฝึกได้ไม่หยุด ทำต่อได้ทุกเวลา ไม่ต้องรอชุดใหม่',
  'ฝึกได้จากทุกที่ ทั้ง iPad มือถือ และคอมพิวเตอร์',
  'เซฟโน้ตพร้อมลายมือ กลับมาทวนได้ทุกข้อ',
] as const;

export const FEATURE_ITEMS = [
  {
    icon: '/landing-img/s/prop-lightbulb.svg',
    title: 'เฉลยละเอียด พร้อมเหตุผล',
    body: 'สมัครฟรีแล้วอ่านเหตุผลได้ทุกข้อ ไม่ใช่แค่รู้ว่าข้อไหนถูก แต่เข้าใจว่าทำไมถึงถูก ข้อที่เคยพลาดจะไม่พลาดอีกในห้องสอบ',
  },
  {
    icon: '/landing-img/s/prop-honeycomb-cluster.svg',
    title: '3 แบบต่อโจทย์ ไม่จำข้อ',
    body: 'โจทย์เดียวมี 3 แบบ เปลี่ยนตัวเลข เปลี่ยนสิ่งที่ถาม เปลี่ยนเรื่องราว ฝึกจนเข้าใจหลักการจริง ไม่ใช่จำข้อเดิม',
  },
  {
    icon: '/landing-img/s/prop-calendar-page.svg',
    title: 'แผนอ่านรายวัน + ปฏิทินวันสอบจริง',
    body: 'มีแผนอ่านแต่ละวันให้ทันวันสอบ พร้อมวันสมัครและวันสอบตามประกาศในปฏิทิน ไม่ต้องจดเอง',
  },
  {
    icon: '/landing-img/s/prop-magnifying-glass.svg',
    title: 'วิเคราะห์จุดอ่อนรายภาค',
    body: 'ดูผลแยกตามภาคและวิชา รู้ทันทีว่าเรื่องไหนยังอ่อน แล้วไปฝึกเฉพาะเรื่องนั้น',
  },
  {
    icon: '/landing-img/s/prop-stopwatch.svg',
    title: 'สอบจำลองชุดเต็ม จับเวลาจริง',
    body: 'ทำข้อสอบเต็มชุดแบบจับเวลาเหมือนสอบจริง ดูคะแนนและเปอร์เซ็นต์เทียบเกณฑ์ผ่านทันที',
  },
  {
    icon: '/landing-img/s/prop-paper-sheet.svg',
    title: 'พิมพ์ชุดข้อสอบได้ ประหยัดหมึก',
    body: 'พิมพ์บทเรียนและข้อสอบเป็นไฟล์ขาวดำประหยัดหมึก เอาไปอ่านต่อที่ไหนก็ได้',
  },
  {
    icon: '/landing-img/s/prop-book-stack.svg',
    title: 'ครบ ภาค ก ข ค รวมพอร์ตและสัมภาษณ์',
    body: 'เรียนและฝึกครบทุกภาคในที่เดียว ภาค ก ความรู้ทั่วไป ภาค ข วิชาเอก และภาค ค เตรียมแฟ้มผลงานกับการสัมภาษณ์',
  },
] as const;

export const CURRICULUM_SUBJECTS = [
  {
    name: 'English',
    headerBg: '#D6EFFC',
    icon: '/landing-img/s/prop-book-open.svg',
    lessons: [
      { no: '01', title: 'Grammar', sub: 'Tense และ Passive ที่ออกสอบบ่อย' },
      { no: '02', title: 'Reading', sub: 'อ่านจับใจความให้ทันใน 3 นาที' },
      { no: '03', title: 'Vocabulary', sub: 'คำศัพท์ราชการและครูที่เจอบ่อย' },
      { no: '04', title: 'Writing', sub: 'เติมคำและเรียงประโยคให้ถูก' },
    ],
  },
  {
    name: 'Analysis',
    headerBg: '#FFEDB8',
    icon: '/landing-img/s/icon-part-a-brain.svg',
    lessons: [
      { no: '01', title: 'อนุกรมและตัวเลข', sub: 'หาแพทเทิร์นของตัวเลขที่หายไป' },
      { no: '02', title: 'โจทย์คณิตพื้นฐาน', sub: 'ร้อยละ อัตราส่วน และโจทย์ปัญหา' },
      { no: '03', title: 'เงื่อนไขภาษา', sub: 'สรุปจากข้อความให้ไม่หลงเงื่อนไข' },
      { no: '04', title: 'สรุปความ', sub: 'จับประเด็นหลักจากบทความสั้น' },
    ],
  },
  {
    name: 'Good teacher',
    headerBg: '#FFD9E2',
    icon: '/landing-img/s/prop-graduation-cap.svg',
    lessons: [
      { no: '01', title: 'กฎหมายการศึกษา', sub: 'พ.ร.บ.การศึกษาแห่งชาติ ฉบับย่อ' },
      { no: '02', title: 'จรรยาบรรณครู', sub: 'มาตรฐานวิชาชีพที่ครูต้องรู้' },
      { no: '03', title: 'ระเบียบข้าราชการครู', sub: 'วินัย การลา และสิทธิที่ควรรู้' },
      { no: '04', title: 'ความรู้รอบตัว', sub: 'ข่าวการศึกษาและนโยบายล่าสุด' },
    ],
  },
] as const;

export const PART_A_SUBJECT_COUNT = CURRICULUM_SUBJECTS.length;
/** Lessons that are live in ภาค ก (from the catalog, so the page never goes stale when lessons are added). */
const READY_A_LESSONS = KRU_CATALOG.lessons.filter((l) => l.partId === 'a' && l.ready);
export const PART_A_LESSON_COUNT = READY_A_LESSONS.length;
/** Live lesson count of one landing subject card (the card lists a few highlights). */
export const SUBJECT_LESSON_COUNT: Record<string, number> = {
  English: READY_A_LESSONS.filter((l) => l.subjectId === 'a-english').length,
  Analysis: READY_A_LESSONS.filter((l) => l.subjectId === 'a-analysis').length,
  'Good teacher': READY_A_LESSONS.filter((l) => l.subjectId === 'a-teacher').length,
};
export const MAJOR_COUNT = KRU_MAJORS.length;

export const PART_SUMMARY_CARDS = [
  {
    badge: 'ภาค ข',
    title: `วิชาการศึกษา และ ${MAJOR_COUNT} วิชาเอก`,
    desc: 'เลือกวิชาเอกเป้าหมายได้ในโปรไฟล์ ครบทั้งคณิตศาสตร์ ภาษาไทย ภาษาอังกฤษ วิทยาศาสตร์ คอมพิวเตอร์ สังคมศึกษา และอีกมากมาย',
    bg: '#FFF1D0',
  },
  {
    badge: 'ภาค ค',
    title: 'แฟ้มสะสมผลงานและสัมภาษณ์',
    desc: 'เช็กลิสต์เตรียมพอร์ต แนวคำถามสัมภาษณ์ครูผู้ช่วย และโครงสร้างการนำเสนอให้มั่นใจในวันสอบจริง',
    bg: '#D6EFFC',
  },
] as const;

export function buildFaqItems(cfg: PublicConfigResponse) {
  return [
    {
      q: 'ทดลองฟรีต้องใส่บัตรไหม',
      a: `ไม่ต้อง ทดลองใช้ฟรี ${cfg.trialDays} วัน ฝึก ภาค ก ได้ครบ ไม่ต้องใส่บัตรเครดิต (ภาค ข เปิดกับแพ็กเกจแบบชำระเงิน) และยังมีรอบข้อสอบฟรีวันละ ${cfg.freeRoundSize} ข้อที่ทำได้ทันทีโดยไม่ต้องสมัครสมาชิก`,
    },
    {
      q: 'ยกเลิกได้ไหม ข้อมูลหายไหม',
      a: 'ได้ แพ็กเกจเป็นแบบจ่ายครั้งเดียวไม่ต่ออายุเอง หากพักการใช้งาน ผลการฝึกและโน้ตของคุณยังอยู่ครบ กลับมาใช้ต่อได้เมื่อพร้อม',
    },
    {
      q: 'จ่ายทางไหน ราคาเท่าไร',
      a: `จ่ายด้วยบัตรหรือพร้อมเพย์ผ่านหน้าชำระเงินที่ปลอดภัย รายเดือน ฿${cfg.pricing.month} (${PASS_DAYS.month} วัน) หรือรายปี ฿${cfg.pricing.year} จากราคา ฿${cfg.pricing.yearList} (${PASS_DAYS.year} วัน) จ่ายครั้งเดียว ไม่ต่ออายุเอง`,
    },
    {
      q: 'รองรับการใช้งานบนอุปกรณ์ไหนบ้าง',
      a: 'ใช้งานได้บนเว็บเบราว์เซอร์ทั้ง iPad มือถือ และคอมพิวเตอร์ รวมถึง LINE MINI App บน iPad เขียนทดด้วย Apple Pencil ได้เหมือนกระดาษ',
    },
    {
      q: 'ข้อสอบมาจากไหน อัปเดตบ่อยแค่ไหน',
      a: `ข้อสอบเขียนขึ้นตามโครงสอบครูผู้ช่วย ภาค ก พร้อมเฉลยพร้อมเหตุผลทุกข้อ เกณฑ์ผ่าน ${cfg.passPct}% และเพิ่มชุดฝึกใหม่อย่างต่อเนื่อง ภาค ข และ ค กำลังจะเปิดตามมา`,
    },
    {
      q: 'ล็อกอินพร้อมกันได้กี่เครื่อง',
      a: `1 บัญชีล็อกอินพร้อมกันได้ ${cfg.maxDevices} เครื่อง เช่น iPad กับมือถือ ผลการฝึก โน้ตลายมือ และความคืบหน้าซิงก์ตามไปทุกเครื่องอัตโนมัติ`,
    },
  ] as const;
}

export function buildLandingJsonLd(cfg: PublicConfigResponse) {
  const faqItems = buildFaqItems(cfg);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: SITE_CONFIG.name,
        alternateName: SITE_CONFIG.thaiName,
        legalName: SITE_CONFIG.companyLegalName,
        url: `${SITE_URL}/`,
        logo: {
          '@type': 'ImageObject',
          url: `${SITE_URL}/icons/icon-512.png`,
          width: 512,
          height: 512,
        },
        sameAs: [LINE_OA_URL],
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          email: SITE_CONFIG.supportEmail,
          availableLanguage: ['th', 'en'],
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        url: `${SITE_URL}/`,
        name: `${SITE_CONFIG.name} · เตรียมสอบครูผู้ช่วย`,
        alternateName: [SITE_CONFIG.name, SITE_CONFIG.thaiName],
        description: 'แพลตฟอร์มเตรียมสอบครูผู้ช่วยออนไลน์ ภาค ก เปิดแล้ว พร้อมเฉลยละเอียด บทเรียนสั้น และข้อสอบจับเวลา ภาค ข และ ค เร็ว ๆ นี้',
        inLanguage: 'th-TH',
        publisher: { '@id': `${SITE_URL}/#organization` },
      },
      {
        '@type': 'WebPage',
        '@id': `${SITE_URL}/#webpage`,
        url: `${SITE_URL}/`,
        name: `${SITE_CONFIG.name} · เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว`,
        isPartOf: { '@id': `${SITE_URL}/#website` },
        about: { '@id': `${SITE_URL}/#course` },
        breadcrumb: { '@id': `${SITE_URL}/#breadcrumb` },
        inLanguage: 'th-TH',
        description: `เรียนสั้น ๆ ทำข้อสอบ แล้วอ่านเฉลยพร้อมเหตุผล ภาค ก เปิดแล้ว ภาค ข และ ค เร็ว ๆ นี้ เริ่มต้นฟรี ${cfg.trialDays} วัน ไม่ต้องใช้บัตรเครดิต`,
        speakable: {
          '@type': 'SpeakableSpecification',
          cssSelector: ['.s-hero h1', '.s-hero p', '#faq'],
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${SITE_URL}/#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: `หน้าแรก ${SITE_CONFIG.name}`,
            item: `${SITE_URL}/`,
          },
        ],
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${SITE_URL}/#app`,
        name: SITE_CONFIG.name,
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Web, LINE MINI App',
        inLanguage: 'th',
        url: `${SITE_URL}/`,
        image: `${SITE_URL}/og-image.png`,
        description: 'เว็บเตรียมสอบครูผู้ช่วย ภาค ก มีข้อสอบจำลองจับเวลา เฉลยพร้อมเหตุผล แฟลชการ์ด และสมุดเขียนทดบน iPad',
        offers: [
          {
            '@type': 'Offer',
            name: `ทดลองใช้ฟรี ${cfg.trialDays} วัน / ข้อสอบฟรีวันละ ${cfg.freeRoundSize} ข้อ`,
            price: '0',
            priceCurrency: 'THB',
            availability: 'https://schema.org/InStock',
            url: `${SITE_URL}/free`,
          },
          {
            '@type': 'Offer',
            name: `แพ็กเกจรายเดือน (${PASS_DAYS.month} วัน)`,
            price: String(cfg.pricing.month),
            priceCurrency: 'THB',
            availability: 'https://schema.org/InStock',
            url: `${SITE_URL}/login`,
          },
          {
            '@type': 'Offer',
            name: `แพ็กเกจรายปี (${PASS_DAYS.year} วัน)`,
            price: String(cfg.pricing.year),
            priceCurrency: 'THB',
            availability: 'https://schema.org/InStock',
            url: `${SITE_URL}/login`,
          },
        ],
      },
      {
        '@type': 'Course',
        '@id': `${SITE_URL}/#course`,
        name: `คอร์สเตรียมสอบครูผู้ช่วย ภาค ก — ${SITE_CONFIG.name}`,
        description: `บทเรียนสั้น ${PART_A_LESSON_COUNT} บทเรียน และคลังข้อสอบพร้อมเฉลยละเอียด ของภาค ก (ความสามารถในการวิเคราะห์ ภาษาอังกฤษ ความรู้และลักษณะการเป็นข้าราชการที่ดี) ภาค ข และ ค เร็ว ๆ นี้`,
        provider: { '@id': `${SITE_URL}/#organization` },
        inLanguage: 'th',
        educationalLevel: 'ปริญญาตรี / ผู้เตรียมสอบบรรจุข้าราชการครู',
        teaches: [
          'สอบครูผู้ช่วย ภาค ก: ความสามารถในการวิเคราะห์ ภาษาอังกฤษ และความรู้และลักษณะการเป็นข้าราชการที่ดี',
        ],
        hasCourseInstance: {
          '@type': 'CourseInstance',
          courseMode: 'online',
          courseWorkload: 'PT15M',
          inLanguage: 'th',
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${SITE_URL}/#faq`,
        mainEntity: faqItems.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  };
}

export const DEFAULT_LANDING_JSON_LD = buildLandingJsonLd(DEFAULT_PUBLIC_CONFIG);
