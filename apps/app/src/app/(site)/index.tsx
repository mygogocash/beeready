import { isConfirmed } from '@beeready/shared';
import { View } from 'react-native';

import { AccordionItem } from '@/components/accordion';
import { Icon, type IconName } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { LinkButton, TextLink } from '@/components/site/link-button';
import { H } from '@/components/site/heading';
import { PageColumn } from '@/components/site/page-column';
import { Chip, T } from '@/components/ui';
import { getExam, subjectsOf } from '@/lib/content';
import { FAQ_BASICS } from '@/lib/faq-basics';
import { pageMetadata } from '@/lib/metadata';
import { PUBLIC_PAGES } from '@/lib/site';

/**
 * The landing page (/): what BeeReady is, for first-time visitors, search engines and link previews.
 * Returning learners never see it: the pre-paint script in +html.tsx sends anyone with an
 * onboarding profile to /home before anything renders. The page starts no guest session (the root
 * layout syncs only on app screens), so crawlers and ad clicks create no users.
 *
 * The exam facts are read from the catalog (checked against the OCSC announcement); nothing here
 * restates a number by hand.
 */

const exam = getExam();
const subjects = subjectsOf(exam);
const mock = exam.mocks?.[0];
const MOCK_HREF = mock ? `/exam?id=${mock.id}` : '/welcome';
const OCSC_ANNOUNCEMENT = {
  title: 'ประกาศสำนักงาน ก.พ. เรื่อง รับสมัครสอบเพื่อวัดความรู้ความสามารถทั่วไปด้วยระบบอิเล็กทรอนิกส์ ประจำปี 2570',
  date: 'ประกาศ ณ วันที่ 27 พฤศจิกายน 2569',
  url: exam.source?.urls[0],
};

/** Static <head> tags (title, description, canonical, social cards), written at export time. */
export const generateMetadata = () => pageMetadata(PUBLIC_PAGES.home);

export default function Landing() {
  return (
    <PageColumn testID="landing">
      <Hero />
      <Features />
      <AboutExam />
      <FaqTeaser />
      <FinalCta />
    </PageColumn>
  );
}

function Hero() {
  return (
    <View testID="landing-hero" className="gap-8 pb-4 pt-8 md:flex-row md:items-center md:gap-10 md:pb-10 md:pt-14">
      <View className="gap-5 md:flex-1">
        <View className="flex-row flex-wrap gap-2">
          <Chip label="ฟรี" className="bg-honey-100" textClassName="text-navy-900" />
          <Chip label="ไม่ต้องสมัครสมาชิก" />
          <Chip label="ระดับปริญญาตรี" />
        </View>
        <H level={1} className="text-3xl font-bold text-navy-900 md:text-4xl">
          เตรียมสอบ ก.พ. ภาค ก ฟรี ฝึกทีละนิดกับบี
        </H>
        <T className="text-lg text-ink-700">
          ฝึกทำข้อสอบครบ 3 วิชาของ ก.พ. ภาค ก รู้ผลทันทีพร้อมคำอธิบายทุกข้อ แล้วลองทำข้อสอบเสมือนจริงแบบจับเวลาเหมือนสอบ e-Exam
        </T>
        <View className="gap-3 md:flex-row">
          <LinkButton testID="cta-start" href="/welcome" label="เริ่มฝึกฟรี" size="lg" icon={<Icon name="chevron-right" size={20} color="#fff" />} className="md:px-8" />
          <LinkButton testID="cta-mock" href={MOCK_HREF} label="ทำข้อสอบจำลอง" variant="ghost" size="lg" icon={<Icon name="clock" size={20} color="#14224A" />} className="md:px-8" />
        </View>
        <T className="text-sm text-ink-500">
          ข้อสอบทุกข้อเป็นข้อสอบตัวอย่างที่ทีมเขียนขึ้นใหม่ ไม่ใช่ข้อสอบจริงของสำนักงาน ก.พ.
        </T>
      </View>
      <View className="items-center gap-4 rounded-3xl border border-ink-100 bg-white p-6 md:w-[360px] lg:w-[420px]">
        <Bee mood="cheer" size={148} />
        <View className="w-full gap-3">
          <Point icon="bolt" text="ตอบแล้วรู้ผลทันที" />
          <Point icon="clock" text={mock ? `ข้อสอบเสมือนจริง ${mock.questionCount} ข้อ ${mock.minutes} นาที` : 'ข้อสอบเสมือนจริงแบบจับเวลา'} />
          <Point icon="target" text="เห็นจุดอ่อนรายหัวข้อ" />
        </View>
      </View>
    </View>
  );
}

function Point({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View className="flex-row items-center gap-3 rounded-2xl bg-cream px-4 py-3">
      <Icon name={icon} size={20} color="#B37F00" />
      <T className="flex-1 font-bold text-navy-900">{text}</T>
    </View>
  );
}

interface Feature {
  id: string;
  icon: IconName;
  title: string;
  text: string;
  soon?: boolean;
}

// Only what is live on main. The weekly ranking and the AI tutor are not built yet: "เร็ว ๆ นี้".
const FEATURES: Feature[] = [
  {
    id: 'path',
    icon: 'path',
    title: 'เส้นทางการเรียน',
    text: `บทสั้น ๆ เรียงตามหัวข้อของแต่ละวิชา ทำทีละบทแล้วปลดล็อกบทถัดไป หรือทำแบบทดสอบวัดระดับ ${exam.placement?.length ?? 10} ข้อเพื่อข้ามบทที่รู้แล้ว`,
  },
  {
    id: 'practice',
    icon: 'bolt',
    title: 'ฝึกแล้วรู้ผลทันที',
    text: 'ตอบแล้วรู้เลยว่าถูกหรือผิด พร้อมเฉลยและคำอธิบาย มีคำใบ้เมื่อติด และนับวันฝึกต่อเนื่องให้',
  },
  {
    id: 'mock',
    icon: 'clock',
    title: 'ข้อสอบเสมือนจริงจับเวลา',
    text: 'เหมือนสอบ e-Exam: ไม่เฉลยจนกว่าจะส่ง ปักธงข้อที่ไม่แน่ใจ กระโดดไปข้ออื่นได้ และส่งอัตโนมัติเมื่อหมดเวลา',
  },
  {
    id: 'results',
    icon: 'target',
    title: 'ผลสอบและจุดอ่อน',
    text: 'คะแนนแต่ละวิชาเทียบเกณฑ์ผ่าน คะแนนรายหัวข้อ และหัวข้อที่ยังอ่อน พร้อมปุ่มฝึกจุดอ่อนต่อทันที',
  },
  {
    id: 'review',
    icon: 'refresh',
    title: 'ทบทวนข้อที่ผิด',
    text: 'หลังส่งข้อสอบ ดูเฉลยและคำอธิบายทุกข้อ กรองเฉพาะข้อที่ตอบผิดหรือไม่ได้ตอบเพื่อทบทวนได้',
  },
  { id: 'ranking', icon: 'trophy', title: 'อันดับประจำสัปดาห์', text: 'แข่งสะสม XP กับเพื่อนที่เตรียมสอบเหมือนกันในแต่ละสัปดาห์', soon: true },
  { id: 'tutor', icon: 'sparkle', title: 'ติวเตอร์ AI', text: 'ถามข้อที่ไม่เข้าใจ แล้วให้ AI อธิบายทีละขั้น', soon: true },
];

function Features() {
  return (
    <View testID="landing-features" className="gap-5 py-10">
      <View className="gap-2">
        <H level={2} className="text-2xl font-bold text-navy-900">
          ทุกอย่างที่ใช้เตรียมสอบ ในที่เดียว
        </H>
        <T className="text-ink-700">ฝึกได้ทุกที่จากเบราว์เซอร์บนมือถือ แท็บเล็ต หรือคอมพิวเตอร์ ไม่ต้องดาวน์โหลดแอป</T>
      </View>
      <View role="list" className="gap-3 md:flex-row md:flex-wrap md:gap-4">
        {FEATURES.map((f) => (
          <View
            key={f.id}
            role="listitem"
            testID={`feature-${f.id}`}
            className={`gap-2 rounded-3xl border p-5 md:w-[calc(50%-8px)] lg:w-[calc(33.333%-11px)] ${f.soon ? 'border-dashed border-ink-300 bg-cream' : 'border-ink-100 bg-white'}`}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className={`h-11 w-11 items-center justify-center rounded-2xl ${f.soon ? 'bg-ink-100' : 'bg-honey-50'}`}>
                <Icon name={f.icon} size={22} color={f.soon ? '#687089' : '#B37F00'} />
              </View>
              {f.soon ? <Chip label="เร็ว ๆ นี้" testID={`feature-${f.id}-soon`} /> : null}
            </View>
            <H level={3} className={`text-lg font-bold ${f.soon ? 'text-ink-700' : 'text-navy-900'}`}>
              {f.title}
            </H>
            <T className="text-ink-700">{f.text}</T>
          </View>
        ))}
      </View>
    </View>
  );
}

function AboutExam() {
  const total = subjects.reduce((n, s) => n + s.fullMarks, 0);
  const hours = exam.realMinutes && isConfirmed(exam, 'realMinutes') ? exam.realMinutes / 60 : null;
  return (
    <View testID="landing-exam" className="gap-5 py-10">
      <View className="gap-2">
        <H level={2} className="text-2xl font-bold text-navy-900">
          รู้จักข้อสอบ ก.พ. ภาค ก
        </H>
        <T className="text-ink-700">
          {`การสอบวัดความรู้ความสามารถทั่วไป (ภาค ก) ระดับปริญญาตรี มี ${subjects.length} วิชา รวม ${total} คะแนน ต้องผ่านทุกวิชาในการสอบครั้งเดียวกัน`}
        </T>
      </View>
      <View className="gap-3 md:flex-row md:gap-4">
        {subjects.map((s) => (
          <View key={s.id} testID={`exam-subject-${s.id}`} className="gap-3 rounded-3xl border border-ink-100 bg-white p-5 md:flex-1">
            <H level={3} className="font-bold text-navy-900">
              {`วิชา${s.title}`}
            </H>
            <View className="flex-row gap-3">
              <Fact label="คะแนนเต็ม" value={`${s.fullMarks}`} />
              <Fact label="เกณฑ์ผ่าน" value={`${s.passPct}%`} hint={`${(s.fullMarks * s.passPct) / 100} คะแนนขึ้นไป`} />
            </View>
          </View>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Chip label={`รวม ${total} คะแนน`} className="bg-white" />
        {hours ? <Chip testID="exam-hours" label={`สอบรอบละ ${hours} ชั่วโมง`} className="bg-white" /> : null}
      </View>
      {OCSC_ANNOUNCEMENT.url ? (
        <T testID="exam-source" className="text-sm text-ink-500">
          {'ที่มา: '}
          <TextLink href={OCSC_ANNOUNCEMENT.url}>{OCSC_ANNOUNCEMENT.title}</TextLink>
          {` (${OCSC_ANNOUNCEMENT.date}) ข้อ 6 วิชาและคะแนนเต็ม ข้อ 7 เกณฑ์ผ่าน และเอกสารแนบท้าย 3 เวลาสอบ`}
        </T>
      ) : null}
    </View>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View className="flex-1 rounded-2xl bg-cream px-4 py-3">
      <T className="text-xs text-ink-500">{label}</T>
      <T className="text-2xl font-bold text-navy-900">{value}</T>
      {hint ? <T className="text-xs text-ink-500">{hint}</T> : null}
    </View>
  );
}

function FaqTeaser() {
  return (
    <View testID="landing-faq" className="gap-5 py-10">
      <H level={2} className="text-2xl font-bold text-navy-900">
        คำถามที่พบบ่อย
      </H>
      <View className="gap-3">
        {FAQ_BASICS.map((item) => (
          <AccordionItem key={item.id} title={item.question} testID={`faq-${item.id}`}>
            <T className="text-ink-700">{item.answer}</T>
          </AccordionItem>
        ))}
      </View>
      <LinkButton testID="faq-all" href="/faq" label="ดูคำถามทั้งหมด" variant="ghost" className="self-start" />
    </View>
  );
}

function FinalCta() {
  return (
    <View className="mb-2 mt-6 items-center gap-4 rounded-3xl bg-navy-800 px-6 py-10">
      <Bee mood="happy" size={72} />
      <H level={2} className="text-center text-2xl font-bold text-white">
        เริ่มเตรียมสอบวันนี้ วันละนิดก็พอ
      </H>
      <T className="text-center text-navy-100">ตอบคำถามสั้น ๆ 4 ข้อแล้วเริ่มได้เลย ไม่ต้องสมัครสมาชิก</T>
      <LinkButton testID="cta-start-bottom" href="/welcome" label="เริ่มฝึกฟรี" variant="honey" size="lg" className="px-8" />
    </View>
  );
}
