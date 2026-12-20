import { DEFAULT_PRICING } from '@beeready/shared';

export const SITE_URL = 'https://beeready.ing';
export const LINE_OA_URL = 'https://line.me/R/ti/p/@614mmwyf';
export const EXAM_OPEN_ISO = '2026-12-22T09:00:00+07:00';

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

export const SCHEDULE_ITEMS = [
  {
    date: '22 ธ.ค. 2569',
    time: '',
    title: 'เปิดรับสมัครสอบครูผู้ช่วย',
    desc: 'เริ่มสมัครได้วันนี้ ดูขั้นตอนและเอกสารที่ต้องเตรียมไว้ก่อน',
    cta: 'ดูขั้นตอนการสมัคร',
    href: '/kru/login',
    icon: '/landing-img/s/prop-calendar-circled.svg',
    dotColor: '#FFD24D',
    iconBg: '#FFE7A0',
  },
  {
    date: '28 ธ.ค. 2569',
    time: '',
    title: 'ปิดรับสมัคร',
    desc: 'วันสุดท้ายของการสมัคร เช็กให้ครบก่อนกดส่งนะ',
    cta: 'ดูรายการเช็กก่อนส่ง',
    href: '/kru/login',
    icon: '/landing-img/s/prop-checklist.svg',
    dotColor: '#7CCBF5',
    iconBg: '#D6EFFC',
  },
  {
    date: '24 ม.ค. 2570',
    time: '09:00 น.',
    title: 'วันสอบ ภาค ก และ ข',
    desc: 'สอบเช้า 09:00 น. เตรียมบัตรและของที่ต้องใช้ให้พร้อม',
    cta: 'ดูวิธีเตรียมตัววันสอบ',
    href: '/kru/login',
    icon: '/landing-img/s/prop-exam-paper.svg',
    dotColor: '#FFC4D3',
    iconBg: '#FFD9E2',
  },
] as const;

export const IPAD_BENEFITS = [
  'ไม่เปลืองกระดาษ เขียน จด คิดเลขบนจอได้เลย',
  'ฝึกได้ไม่หยุด ทำต่อได้ทุกเวลา ไม่ต้องรอชุดใหม่',
  'ฝึกได้จากทุกที่ ทั้ง iPad มือถือ และคอมพิวเตอร์',
  'เซฟโน้ตพร้อมลายมือ กลับมาทวนได้ทุกข้อ',
] as const;

export const FEATURE_ITEMS = [
  {
    icon: '/landing-img/s/prop-lightbulb.svg',
    title: 'เฉลยละเอียด พร้อมเหตุผลทุกข้อ',
    body: 'ไม่ใช่แค่รู้ว่าข้อไหนถูก แต่เข้าใจว่าทำไมถึงถูก อ่านเฉลยแล้วข้อที่เคยพลาดจะไม่พลาดอีกในห้องสอบ',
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
    count: '4 บทเรียน',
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
    count: '4 บทเรียน',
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
    count: '4 บทเรียน',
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

export const PART_SUMMARY_CARDS = [
  {
    badge: 'ภาค ข',
    title: 'วิชาการศึกษา และ 14 วิชาเอก',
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

export const DEFAULT_PRICE_VALUES = {
  month: { price: DEFAULT_PRICING.month, list: DEFAULT_PRICING.month },
  year: { price: DEFAULT_PRICING.year, list: DEFAULT_PRICING.yearList },
};

export const FAQ_ITEMS = [
  {
    q: 'ทดลองฟรีต้องใส่บัตรไหม',
    a: 'ไม่ต้อง ทดลองใช้ฟรี 30 วัน ใช้ได้ครบทุกอย่าง ไม่ต้องใส่บัตรเครดิต และยังมีรอบข้อสอบฟรีวันละ 10 ข้อที่ทำได้ทันทีโดยไม่ต้องสมัครสมาชิก',
  },
  {
    q: 'ยกเลิกได้ไหม ข้อมูลหายไหม',
    a: 'ได้ แพ็กเกจเป็นแบบจ่ายครั้งเดียวไม่ต่ออายุเอง หากพักการใช้งาน ผลการฝึกและโน้ตของคุณยังอยู่ครบ กลับมาใช้ต่อได้เมื่อพร้อม',
  },
  {
    q: 'จ่ายทางไหน ราคาเท่าไร',
    a: `จ่ายด้วยบัตรหรือพร้อมเพย์ผ่านหน้าชำระเงินที่ปลอดภัย รายเดือน ฿${DEFAULT_PRICING.month} (30 วัน) หรือรายปี ฿${DEFAULT_PRICING.year} จากราคา ฿${DEFAULT_PRICING.yearList} (365 วัน) จ่ายครั้งเดียว ไม่ต่ออายุเอง`,
  },
  {
    q: 'รองรับการใช้งานบนอุปกรณ์ไหนบ้าง',
    a: 'ใช้งานได้ครบทุกช่องทาง ทั้งเว็บเบราว์เซอร์ แอป iOS (iPhone / iPad พร้อมเขียนทดบนจอ) แอป Android และ LINE MINI App เข้าสู่ระบบได้ด้วย LINE, Google, Apple, เบอร์โทรศัพท์ OTP และอีเมล',
  },
  {
    q: 'ข้อสอบมาจากไหน อัปเดตบ่อยแค่ไหน',
    a: 'ข้อสอบเขียนขึ้นตามโครงสอบครูผู้ช่วย ภาค ก, ข และ ค พร้อมเฉลยพร้อมเหตุผลทุกข้อ เกณฑ์ผ่าน 60% และเพิ่มชุดฝึกใหม่อย่างต่อเนื่อง',
  },
  {
    q: 'ล็อกอินพร้อมกันได้กี่เครื่อง',
    a: '1 บัญชีล็อกอินพร้อมกันได้ 2 เครื่อง เช่น iPad กับมือถือ ผลการฝึก โน้ตลายมือ และความคืบหน้าซิงก์ตามไปทุกเครื่องอัตโนมัติ',
  },
] as const;

export const LANDING_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'BeeReady',
      alternateName: 'บีเรดดี้',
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
        email: 'info@formulal.cc',
        availableLanguage: ['th', 'en'],
      },
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: 'BeeReady · เตรียมสอบครูผู้ช่วย',
      alternateName: ['BeeReady', 'บีเรดดี้'],
      description: 'แพลตฟอร์มเตรียมสอบครูผู้ช่วยออนไลน์ ครบทั้งภาค ก ข และ ค พร้อมเฉลยละเอียด บทเรียนสั้น ข้อสอบจับเวลา และแฟ้มสะสมผลงาน',
      inLanguage: 'th-TH',
      publisher: { '@id': `${SITE_URL}/#organization` },
    },
    {
      '@type': 'WebPage',
      '@id': `${SITE_URL}/#webpage`,
      url: `${SITE_URL}/`,
      name: 'BeeReady · เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว',
      isPartOf: { '@id': `${SITE_URL}/#website` },
      about: { '@id': `${SITE_URL}/#course` },
      breadcrumb: { '@id': `${SITE_URL}/#breadcrumb` },
      inLanguage: 'th-TH',
      description: 'เรียนสั้น ๆ ทำข้อสอบ แล้วอ่านเฉลยพร้อมเหตุผล ครบทั้งภาค ก ข และ ค ในที่เดียว เริ่มต้นฟรี 30 วัน ไม่ต้องใช้บัตรเครดิต',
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
          name: 'หน้าแรก BeeReady',
          item: `${SITE_URL}/`,
        },
      ],
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}/#app`,
      name: 'BeeReady',
      applicationCategory: 'EducationalApplication',
      operatingSystem: 'Web, iOS, Android, LINE MINI App',
      inLanguage: 'th',
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/og-image.png`,
      description: 'แอปเตรียมสอบครูผู้ช่วย ครบภาค ก ข ค มีข้อสอบจำลองจับเวลา เฉลยพร้อมเหตุผล แฟลชการ์ด และสมุดเขียนทดบน iPad',
      offers: [
        {
          '@type': 'Offer',
          name: 'ทดลองใช้ฟรี 30 วัน / ข้อสอบฟรีวันละ 10 ข้อ',
          price: '0',
          priceCurrency: 'THB',
          availability: 'https://schema.org/InStock',
          url: `${SITE_URL}/free`,
        },
        {
          '@type': 'Offer',
          name: 'แพ็กเกจรายเดือน (30 วัน)',
          price: String(DEFAULT_PRICING.month),
          priceCurrency: 'THB',
          availability: 'https://schema.org/InStock',
          url: `${SITE_URL}/kru/login`,
        },
        {
          '@type': 'Offer',
          name: 'แพ็กเกจรายปี (365 วัน)',
          price: String(DEFAULT_PRICING.year),
          priceCurrency: 'THB',
          availability: 'https://schema.org/InStock',
          url: `${SITE_URL}/kru/login`,
        },
      ],
    },
    {
      '@type': 'Course',
      '@id': `${SITE_URL}/#course`,
      name: 'คอร์สเตรียมสอบครูผู้ช่วย ครบภาค ก ข และ ค — BeeReady',
      description: 'บทเรียนสั้นและคลังข้อสอบเสมือนจริงพร้อมเฉลยละเอียด ครบภาค ก (ความสามารถในการวิเคราะห์ ภาษาอังกฤษ ข้าราชการที่ดี) ภาค ข (วิชาการศึกษาและ 14 วิชาเอก) และภาค ค (แฟ้มผลงานและการสัมภาษณ์)',
      provider: { '@id': `${SITE_URL}/#organization` },
      inLanguage: 'th',
      isAccessibleForFree: true,
      educationalLevel: 'ปริญญาตรี / ผู้เตรียมสอบบรรจุข้าราชการครู',
      teaches: [
        'สอบครูผู้ช่วย ภาค ก: English, Analysis, Good teacher (กฎหมายและจรรยาบรรณครู)',
        'สอบครูผู้ช่วย ภาค ข: วิชาการศึกษาและ 14 วิชาเอก',
        'สอบครูผู้ช่วย ภาค ค: แฟ้มสะสมผลงานและการสัมภาษณ์',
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
      mainEntity: FAQ_ITEMS.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    },
  ],
} as const;
