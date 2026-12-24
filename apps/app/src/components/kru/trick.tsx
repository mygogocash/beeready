import { mathRuns, stripHighlights } from '@beeready/shared';
import { Fragment, type ReactNode } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';

import { InView, Sticker, Text, textClass } from '@/components/bee';
import { Fx, FxStyle } from '@/components/free/motion';
import { MathText } from '@/components/kru/choices';
import { drawMath, spoken } from '@/components/math-text';
import { type Beat, type Comic, comicOf } from '@/lib/comic';

/**
 * ทริก and จุดระวัง as a comic of three panels (L, 2026-12-24, pick A). A first version cut the words to under 5%
 * and L refused it: every fact of the tip stays, on show, with nothing hidden behind a link. These few are written
 * by hand; every other tip is cut into panels from its own words (lib/comic.ts).
 */
const COMICS: (Comic & { match: string })[] = [
  {
    match: 'อ่านไฟล์นี้เป็นอันดับแรก',
    title: 'อ่านบทนี้เป็นอันดับแรก',
    beats: [
      { bee: 'bee-dizzy', say: 'เรื่องซับซ้อน\nอ่านแล้วล้าสมอง!' },
      { bee: 'bee-read-book', say: 'อ่านบทนี้**ก่อนเริ่มบทเรียน** ใช้หลักประสาทวิทยาศาสตร์สากล เปลี่ยนเรื่องซับซ้อนให้**จำง่าย**' },
      { bee: 'bee-flex', say: 'ไม่ล้าสมอง และไม่ตื่นเต้นจนสมองตื้อในห้องสอบ' },
    ],
  },
  {
    match: 'กู้สมองตื้อ',
    title: 'กู้สมองตื้อใน 16 วินาที',
    beats: [
      { bee: 'bee-dizzy', say: 'เข้าห้องสอบแล้ว**ใจเต้นแรง มือเย็น** อ่านโจทย์แล้ว**สมองว่างเปล่า!**', note: 'เพราะฮอร์โมนความเครียด Cortisol บล็อกสมองส่วนความจำ' },
      { bee: 'bee-sleepy', say: 'วางดินสอ แล้วหายใจเป็นจังหวะสี่เหลี่ยม **2 รอบ**', steps: ['สูดลมหายใจเข้าลึก **4\u00a0วินาที**', 'กลั้นไว้ **4\u00a0วินาที**', 'ผ่อนออกช้าๆ **4\u00a0วินาที**', 'พัก **4\u00a0วินาที**'], note: 'Box Breathing 4-4-4-4 ของนักบินและหน่วยกู้ภัยสากล' },
      { bee: 'bee-flex', say: '**ชีพจรลดลงทันที** สมองส่วนดึงความจำกลับมาทำงานปกติ!' },
    ],
  },
  {
    match: 'ภาพที่ 4: จริยธรรม 7 ประการ',
    title: 'จริยธรรม 7 ประการ',
    beats: [
      { bee: 'bee-thinking', say: '**พ.ร.บ.มาตรฐานทางจริยธรรม 2562** มีอะไรบ้างนะ?' },
      { bee: 'bee-point', say: 'มี **7 ประการ**', steps: ['ยึดมั่นสถาบันหลัก', 'ซื่อสัตย์รับผิดชอบ', 'กล้าทำสิ่งถูกต้อง', 'คิดถึงประโยชน์ส่วนรวม', 'มุ่งผลสัมฤทธิ์', 'เป็นธรรมไม่เลือกปฏิบัติ', 'เป็นแบบอย่างที่ดี'] },
      { bee: 'bee-thumbs-up', say: '**นายกฯ** เป็นประธาน ก.ม.จ.\n**เลขาธิการ ก.พ.** เป็นเลขานุการ' },
    ],
  },
  {
    match: 'มองหา be + V.3',
    title: 'หา Passive ให้เจอ',
    beats: [
      { bee: 'bee-thinking', say: 'Active หรือ Passive นะ?' },
      { bee: 'bee-point', say: 'มองหา **be + V.3** ก่อน\nถ้าเจอคือ **Passive**' },
      { bee: 'bee-thumbs-up', say: 'แล้วเช็กว่า **be** ตรงกับ **tense** และ**ประธาน**ของประโยค' },
    ],
  },
  {
    match: 'ถ้าโจทย์ถามว่ามีกี่',
    title: 'รูปแบบ หรือ ระดับ',
    beats: [
      { bee: 'bee-dizzy', say: 'สองคำนี้มักถูกสลับกันในตัวเลือก!' },
      { bee: 'bee-point', say: 'ถามว่ามีกี่ **รูปแบบ**\nตอบ **3**' },
      { bee: 'bee-thumbs-up', say: 'ถามว่ามีกี่ **ระดับ**\nตอบ **2**' },
    ],
  },
  {
    match: 'โจทย์ที่มีคำว่า **ฟรี**',
    title: '9 ปี หรือ 12 ปี',
    beats: [
      { bee: 'bee-dizzy', say: '9 ปี หรือ 12 ปี?\nอย่าสลับกัน!' },
      { bee: 'bee-point', say: 'เห็นคำว่า **ฟรี** หรือ **ไม่เก็บค่าใช้จ่าย** คือขั้นพื้นฐาน **12 ปี**' },
      { bee: 'bee-thumbs-up', say: 'เห็นคำว่า **บังคับ** หรือ **ต้องเรียน** คือภาคบังคับ **9 ปี**' },
    ],
  },
  {
    match: 'principal',
    title: 'principal หรือ principle',
    beats: [
      { bee: 'bee-dizzy', say: 'สองคำนี้ต่างกันยังไง?' },
      { bee: 'bee-point', say: '**principal** ลงท้าย -pal คือ **คน** (ผู้อำนวยการ) จำว่า pal คือเพื่อนของเรา' },
      { bee: 'bee-thumbs-up', say: '**principle** ลงท้าย -ple คือ **หลักการ**' },
    ],
  },
];

const COCOA = '#4A2C1C';
const dots = (c: string) => ({ backgroundImage: `radial-gradient(${c} 1.6px, transparent 1.9px)`, backgroundSize: '11px 11px' }) as object;
const rays = { backgroundImage: 'repeating-conic-gradient(from 0deg at 50% 62%, #FFE9A6 0deg 9deg, #FFF6DC 9deg 18deg)' } as object;
const LOOK: { bg: string; pattern: object }[] = [
  { bg: '#FFE6D6', pattern: dots('rgba(217,120,80,.28)') },
  { bg: '#FFFFFF', pattern: dots('rgba(74,44,28,.13)') },
  { bg: '#FFF6DC', pattern: rays },
];

const WEB = Platform.OS === 'web';

/** The comic's shout: a burst with the word on it, tilted. The phone app has no svg: a tilted honey tag there. */
function Burst({ label, warn }: { label: string; warn?: boolean }) {
  if (!WEB)
    return (
      <View className="rounded-lg px-3 py-1" style={{ backgroundColor: warn ? '#F58A3C' : '#FFC93C', borderColor: COCOA, borderWidth: 2, transform: [{ rotate: '-5deg' }] }}>
        <Text variant="h4" weight="bold">{label}</Text>
      </View>
    );
  const n = 14;
  const pts = Array.from({ length: n * 2 }, (_, i) => {
    const a = (Math.PI * i) / n - Math.PI / 2;
    const r = i % 2 ? 0.76 : 1;
    return `${(66 + 64 * r * Math.cos(a)).toFixed(1)},${(34 + 32 * r * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
  return (
    <div style={{ position: 'relative', width: 132, height: 68, transform: 'rotate(-7deg)' }}>
      <svg viewBox="0 0 132 68" width="132" height="68" aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <polygon points={pts} transform="translate(2.5 3.5)" fill={COCOA} />
        <polygon points={pts} fill={warn ? '#F58A3C' : '#FFC93C'} stroke={COCOA} strokeWidth="2.2" strokeLinejoin="round" />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'SpaceGrotesk, Sarabun, sans-serif', fontWeight: 700, fontSize: warn ? 20 : 23, color: '#2B1A10' }}>{label}</div>
    </div>
  );
}

/** White speech bubble; its tail points down to the bee, or left / right to it. Holds a whole beat. */
function Say({ beat: b, tail = 'left', twoCols }: { beat: Beat; tail?: 'down' | 'left' | 'right'; twoCols?: boolean }) {
  const centred = tail === 'down' && !b.steps;
  return (
    <View style={{ borderColor: COCOA, borderWidth: 2, backgroundColor: '#fff' }} className="relative gap-2 rounded-[18px] px-3.5 py-3">
      {b.say ? <Bold text={b.say} className={centred ? 'text-center' : ''} /> : null}
      {b.steps ? (
        <View className={twoCols ? 'flex-row flex-wrap gap-y-1.5' : 'gap-1.5'}>
          {b.steps.map((t, n) => (
            <View key={n} className="flex-row items-start gap-2" style={twoCols ? { width: '50%' } : undefined}>
              <View className="h-6 w-6 items-center justify-center rounded-full" style={{ backgroundColor: '#FFC93C', borderColor: COCOA, borderWidth: 1.5 }}>
                <Text variant="small" weight="bold">
                  {(b.from ?? 1) + n}
                </Text>
              </View>
              <View className="min-w-0 flex-1">
                <Bold text={t} />
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {b.note ? <MathText text={b.note} variant="small" tone="muted" className={centred ? 'text-center' : ''} /> : null}
      {WEB ? (
        tail === 'down' ? (
          <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true" style={{ position: 'absolute', left: 'calc(50% - 11px)', bottom: -13 }}>
            <path d="M2 0 L8 12 L18 0" fill="#fff" stroke={COCOA} strokeWidth="2" strokeLinejoin="round" />
            <path d="M3 -1 H17" stroke="#fff" strokeWidth="3" />
          </svg>
        ) : (
          <svg width="14" height="22" viewBox="0 0 14 22" aria-hidden="true" style={{ position: 'absolute', [tail]: -13, bottom: 20, transform: tail === 'right' ? 'scaleX(-1)' : undefined }}>
            <path d="M14 3 L1 14 L14 18" fill="#fff" stroke={COCOA} strokeWidth="2" strokeLinejoin="round" />
            <path d="M14 4 V17" stroke="#fff" strokeWidth="3" />
          </svg>
        )
      ) : null}
    </View>
  );
}

/** Key words in a bubble are bold only: no marker inside a comic. */
function Bold({ text, className = '' }: { text: string; className?: string }) {
  const runs = mathRuns(text);
  return (
    <Text weight="medium" className={className} {...spoken(stripHighlights(text), runs.some((r) => r.parts.some((p) => typeof p !== 'string')))}>
      {runs.map((r, i) => (r.highlight ? <Text key={i} weight="bold">{drawMath(r.parts, `${textClass('body')} font-bold`)}</Text> : <Fragment key={i}>{drawMath(r.parts, `${textClass('body')} font-medium`)}</Fragment>))}
    </Text>
  );
}

function PanelBox({ look, children, style, delay = 0 }: { look: number; children: ReactNode; style?: object; delay?: number }) {
  return (
    <View style={[{ borderColor: COCOA, borderWidth: 2.5, borderRadius: 14, backgroundColor: LOOK[look]!.bg, overflow: 'hidden' }, WEB ? LOOK[look]!.pattern : null, style as object]}>
      <Fx kind="pop" delay={delay} style={{ flexGrow: 1 }}>
        {children}
      </Fx>
    </View>
  );
}

/** The shout and what the trick is about. */
function Head({ title, warn }: { title?: string; warn?: boolean }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="-ml-1.5">
        <Burst label={warn ? 'ระวัง!' : 'ทริก!'} warn={warn} />
      </View>
      {title ? (
        <View className="flex-1">
          <MathText variant="h4" weight="bold" text={title} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The panels. Rows on a phone, and on an iPad when one is long. On a wide screen side by side; with steps in a later
 * panel, the first goes across the top. A tip too short to break up is one panel.
 */
function Strip({ comic, phone, wide }: { comic: Comic; phone: boolean; wide: boolean }) {
  const { beats } = comic;
  const steps = beats.some((b) => b.steps);
  const cell = (i: number, row: boolean, flex?: number) => {
    const b = beats[i]!;
    const flip = phone && i === 1;
    return (
      <PanelBox key={i} look={beats.length === 1 ? 1 : i} delay={i * 260} style={flex ? { flex, minWidth: 0 } : undefined}>
        {row ? (
          <View className={`flex-1 gap-3.5 ${phone ? 'items-end px-2.5 py-3' : 'items-center px-4 py-4'} ${flip ? 'flex-row-reverse' : 'flex-row'}`}>
            <Sticker name={b.bee} size={phone ? (b.steps ? 80 : 92) : 118} />
            <View className="min-w-0 flex-1 pb-1">
              <Say beat={b} tail={flip ? 'right' : 'left'} twoCols={!phone && !flex && (b.steps?.length ?? 0) > 3} />
            </View>
          </View>
        ) : (
          <View className="flex-1 items-center justify-between gap-4 px-3 pb-2 pt-4">
            <View className="w-full">
              <Say beat={b} tail="down" />
            </View>
            <Sticker name={b.bee} size={steps ? 140 : 124} />
          </View>
        )}
      </PanelBox>
    );
  };
  const all = beats.map((_, i) => i);
  const long = steps || beats.some((b) => (b.say?.length ?? 0) > 60);
  if (phone || beats.length === 1 || (long && !wide)) return <View className="gap-2">{all.map((i) => cell(i, true))}</View>;
  if (!steps) return <View className="flex-row gap-2.5">{all.map((i) => cell(i, false, 1))}</View>;
  // Steps only in the middle or the end: the opening line across the top, the rest side by side under it.
  if (beats.length < 3 || beats[0]!.steps) return <View className="gap-2.5">{all.map((i) => cell(i, true))}</View>;
  const both = !!beats[1]!.steps && !!beats[2]!.steps;
  return (
    <View className="gap-2.5">
      {cell(0, true)}
      <View className="flex-row gap-2.5">
        {cell(1, true, both || !beats[1]!.steps ? 1 : 2.4)}
        {cell(2, !!beats[2]!.steps, both ? 1 : beats[2]!.steps ? 1.6 : 1)}
      </View>
    </View>
  );
}

export function TrickBlock({ text, warn }: { text: string; warn?: boolean }) {
  const { width } = useWindowDimensions();
  const comic = COMICS.find((c) => text.includes(c.match)) ?? comicOf(text, warn);
  return (
    <View testID="trick" className="gap-1.5">
      <FxStyle />
      <Head title={comic.title} warn={warn} />
      <InView kind="pop">
        <Strip comic={comic} phone={width < 768} wide={width >= 1100} />
      </InView>
    </View>
  );
}
