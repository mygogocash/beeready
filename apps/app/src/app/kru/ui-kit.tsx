import { DEFAULT_PROMO, KRU_CATALOG, copyrightLine } from '@beeready/shared';
import { Redirect } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { ScrollView, View } from 'react-native';

import {
  Art,
  type ArtName,
  ArrowLink,
  ArtPlaceholder,
  SCENES,
  AvatarButton,
  AvatarCircle,
  BackButton,
  Bee,
  STICKERS,
  Sticker,
  type StickerName,
  Button,
  Card,
  Checkbox,
  ChoiceChips,
  CircleButton,
  DarkStrip,
  DayCell,
  FaqItem,
  FilterBar,
  FooterBar,
  HeaderBar,
  Highlight,
  InfoHero,
  LessonBanner,
  Loading,
  EmptyState,
  MarkSwatch,
  MenuPanel,
  MeterBar,
  NotebookPaper,
  NumberChip,
  NumberedRow,
  PAGE_COLUMN,
  PartBannerCard,
  PassBar,
  Pill,
  Popup,
  ProgressLine,
  QuoteSlider,
  ScoreColumns,
  SectionHeading,
  StatusTag,
  StickyNote,
  Switch,
  Tabs,
  Text,
  TextField,
  TextLink,
  TimerRow,
  ToastView,
  TrialPill,
  color,
} from '@/components/bee';

/**
 * /kru/ui-kit: every component of the BeeReady UI kit (components/bee) in the final style, with
 * sample data, so screens are assembled from it instead of from scratch. Not linked from the app;
 * needs no sign-in.
 */
const SWATCHES: [string, string, string][] = [
  ['Honey', color.honey, 'แบรนด์ ป้ายไฮไลต์ ปุ่มสมัคร'],
  ['Cocoa', color.cocoa, 'บล็อกเข้ม เส้นขอบ เงาแข็ง'],
  ['Cream', color.cream, 'การ์ดอ่อน'],
  ['Ink', color.ink, 'ตัวหนังสือ'],
  ['Sky', color.sky, 'ที่เลือก / ตำแหน่ง เท่านั้น'],
  ['Success', color.success, 'ถูก ผ่าน'],
  ['Danger', color.danger, 'ผิด ข้อผิดพลาด'],
  ['Warning', color.warning, 'เตือน'],
];

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View className="gap-5 border-t border-cocoa-200 pt-10">
      <View className="gap-1">
        <Highlight size="h3">{title}</Highlight>
        {note ? (
          <Text variant="small" tone="muted">
            {note}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export default function UiKit() {
  if (!__DEV__) return <Redirect href="/kru" />;
  return <UiKitContent />;
}

function UiKitContent() {
  const [filter, setFilter] = useState('overall');
  const [tab, setTab] = useState('all');
  const [row, setRow] = useState(true);
  const [faq, setFaq] = useState(0);
  const [sw, setSw] = useState(true);
  const [minutes, setMinutes] = useState('15');
  const [check, setCheck] = useState(true);
  const [chip, setChip] = useState<'apply' | 'exam' | 'study' | 'practice' | 'todo'>('study');
  const [popup, setPopup] = useState(false);
  const [menu, setMenu] = useState(false);
  const [name, setName] = useState('');
  const [day, setDay] = useState(12);

  return (
    <ScrollView testID="ui-kit" className="flex-1 bg-white" contentContainerClassName={`${PAGE_COLUMN} gap-10 pb-0`}>
      <HeaderBar
        homeHref="/kru/ui-kit"
        right={
          <>
            <TrialPill text="ทดลองฟรี เหลือ 5 วัน" />
            <View>
              <AvatarButton avatar={<AvatarCircle id="bee" bg="#F6B23E" size={34} />} name="มายด์" open={menu} onPress={() => setMenu((m) => !m)} />
              {menu ? (
                <MenuPanel
                  title="มายด์ ใจดี"
                  subtitle="เข้าสู่ระบบด้วย LINE"
                  items={['โปรไฟล์ของฉัน', 'ประวัติการฝึก', 'ช่วยเหลือ', 'ออกจากระบบ'].map((label) => ({ label, onPress: () => setMenu(false) }))}
                />
              ) : null}
            </View>
          </>
        }
      />
      <View className="gap-3">
        <Highlight size="h2">BeeReady UI kit</Highlight>
        <Text variant="lead">ชิ้นส่วนหน้าจอของแอปครูผู้ช่วย สไตล์ Honey &amp; Cocoa + Sky ใช้ประกอบทุกหน้าแทนการเขียนใหม่ (components/bee)</Text>
      </View>

      <Section title="Colours" note="Sky ใช้กับสิ่งที่เลือกหรือตำแหน่งเท่านั้น สีสถานะแยกต่างหาก">
        <View className="flex-row flex-wrap gap-4">
          {SWATCHES.map(([n, c, use]) => (
            <View key={n} className="w-[150px] gap-1">
              <View style={{ backgroundColor: c }} className="h-20 rounded-[18px] border-[1.5px] border-cocoa-900" />
              <Text variant="small" weight="bold">
                {n} {c}
              </Text>
              <Text variant="caption" tone="muted">
                {use}
              </Text>
            </View>
          ))}
        </View>
      </Section>

      <Section title="Type" note="หัวข้อ Space Grotesk + Sarabun, เนื้อหา Sarabun">
        <Text variant="display" tone="cocoa">
          56%
        </Text>
        <Text variant="h1">ควรเน้น ภาค ข. ก่อน</Text>
        <Text variant="h2">Overall Lessons</Text>
        <Text variant="h3">02 ผ่านแล้ว</Text>
        <Text variant="h4">Grammar</Text>
        <Text variant="lead">ข้อความนำ 18-20px สำหรับคำอธิบายสั้น ๆ</Text>
        <Text>เนื้อหา 17px อ่านง่ายบนทุกจอ ตัวอักษรไทยมีที่ว่างสำหรับสระและวรรณยุกต์</Text>
        <Text variant="small">ตัวเล็ก 15px</Text>
        <Text variant="caption" tone="muted">
          คำอธิบาย 13px
        </Text>
        <View className="flex-row flex-wrap items-center gap-3">
          <Highlight size="h2">Parts</Highlight>
          <Highlight size="small">ภาพรวม ภาค ก. + ข.</Highlight>
          <Highlight size="small" tone="white">
            บนการ์ดน้ำผึ้ง
          </Highlight>
          <TextLink label="ลิงก์ข้อความ" onPress={() => undefined} />
        </View>
      </Section>

      <Section title="Buttons">
        <View className="flex-row flex-wrap items-center gap-3">
          <Button label="Start practice" />
          <Button variant="honey" label="ถัดไป" />
          <Button variant="outline" label="ย้อนกลับ" />
          <Button variant="danger" label="ลบ" />
          <Button label="เริ่มทำ" busy />
          <Button label="ปิดอยู่" disabled />
          <Button size="sm" variant="outline" label="ดูเฉลย" />
          <Button size="lg" variant="honey" label={`สมัครเพื่อทดลองใช้ฟรี ${DEFAULT_PROMO.trialDays} วัน`} />
        </View>
        <View className="flex-row flex-wrap items-center gap-6">
          <BackButton href="/kru/ui-kit" label="Back" />
          <ArrowLink href="/kru/ui-kit" label="Learn more" />
          <CircleButton icon="down" accessibilityLabel="เปิด" onPress={() => undefined} />
          <CircleButton icon="right" accessibilityLabel="ไป" onPress={() => undefined} />
          <CircleButton icon="close" size={44} accessibilityLabel="ปิด" onPress={() => undefined} />
        </View>
        <View className="self-start rounded-[24px] bg-cocoa-900 p-5">
          <Button variant="light" label="บทถัดไป: Tenses" />
        </View>
      </Section>

      <Section title="Cards" note="การ์ดแบบเดียวกัน = หน้าตาเดียวกันทุกที่">
        <View className="flex-row flex-wrap gap-6">
          {(['white', 'cream', 'honey', 'cocoa', 'sky'] as const).map((t) => (
            <Card key={t} tone={t} size="card" className="w-[220px] gap-2">
              <Text variant="h4" tone={t === 'cocoa' ? 'white' : 'ink'}>
                {t}
              </Text>
              <Text variant="small" tone={t === 'cocoa' ? 'white' : 'ink'}>
                {{ white: 'บทเรียน ฟอร์ม', cream: 'แถวชุดฝึก แบนเนอร์', honey: 'การ์ดเด่นหนึ่งใบ', cocoa: 'บล็อกเข้ม', sky: 'แถวที่เปิดอยู่' }[t]}
              </Text>
            </Card>
          ))}
        </View>
        <Card tone="white" size="box" className="w-[260px] gap-1">
          <Text variant="caption" tone="muted">
            English
          </Text>
          <Text variant="h4">Grammar</Text>
          <Text variant="small">Tense, Passive และจุดที่ออกสอบบ่อย</Text>
          <View className="mt-3">
            <MeterBar pct={80} />
          </View>
        </Card>
      </Section>

      <Section title="Tags">
        <View className="flex-row flex-wrap items-center gap-3">
          <Pill>
            <Text variant="small">
              สอบชุดเต็มล่าสุด <Text variant="small" weight="bold">64%</Text>
            </Text>
          </Pill>
          <Pill>ขั้นที่ 1 จาก 2 · บัญชี</Pill>
          <StatusTag status="ok" label="ผ่านเกณฑ์" />
          <StatusTag status="error" label="ผิด" />
          <StatusTag status="warning" label="ใกล้ผ่าน" />
          <StatusTag status="focus" label="ต้องเน้น" />
          <StatusTag status="neutral" label="ยังไม่ส่ง" />
          <TrialPill text="ทดลองฟรี เหลือ 5 วัน" />
        </View>
        <View className="flex-row flex-wrap items-center gap-3">
          <Highlight size="small">จุดที่ควรเน้นก่อน</Highlight>
          <NumberChip n={1} label="ภาค ข. · วิชาการศึกษา" value="48%" />
          <NumberChip n={2} label="ภาค ก. · ภาษาอังกฤษ" value="48%" />
        </View>
      </Section>

      <Section title="Inputs">
        <View className="max-w-[480px] gap-4">
          <TextField label="ชื่อเล่น" value={name} onChange={setName} placeholder="เช่น มายด์" />
          <TextField label="อีเมล" value="mind@" onChange={() => undefined} error="อีเมลไม่ถูกต้อง" />
          <Checkbox checked={check} onChange={setCheck} label="ยอมรับ เงื่อนไขการใช้งาน และ นโยบายความเป็นส่วนตัว" />
          <ChoiceChips
            groupLabel="ประเภท"
            options={['apply', 'exam', 'study', 'practice', 'todo'] as const}
            value={chip}
            onChange={setChip}
            label={(v) => ({ apply: 'สมัครสอบ', exam: 'วันสอบ', study: 'เรียน', practice: 'ฝึกทำโจทย์', todo: 'สิ่งที่ต้องทำ' })[v]}
            swatch={(v) => <MarkSwatch kind={v} size={11} />}
          />
          <View className="flex-row items-center gap-3">
            <Switch value={sw} onChange={setSw} accessibilityLabel="ตัวอย่างสวิตช์" />
            <Text>สวิตช์ (เปิด = ฟ้า)</Text>
          </View>
        </View>
      </Section>

      <Section title="Timer row (T3)" note="สวิตช์ จับเวลา ช่องพิมพ์นาที ไม่มีปุ่ม −/+ ชุดเต็มล็อกเวลา">
        <TimerRow
          mode="adjustable"
          on={sw}
          onToggle={setSw}
          minutes={minutes}
          onMinutes={setMinutes}
          hint={
            <Text variant="caption" tone="muted">
              แนะนำ 15 นาที (1.5 นาทีต่อข้อ)
            </Text>
          }
          action={<Button label="เริ่มทำ" />}
        />
        <TimerRow mode="locked" on onToggle={() => undefined} minutes="180" onMinutes={() => undefined} lockedNote="เวลาเท่าสอบจริง ปรับไม่ได้ · ตัวเลขสมมติ" action={<Button label="เริ่มทำ" />} />
      </Section>

      <Section title="Filter bar and tabs">
        <FilterBar
          items={[
            { id: 'overall', label: 'Overall' },
            { id: 'en', label: 'English' },
            { id: 'an', label: 'Analysis' },
            { id: 'gt', label: 'Good teacher' },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <Tabs
          items={[
            { id: 'all', label: 'All', count: 12 },
            { id: 'en', label: 'English', count: 4 },
            { id: 'an', label: 'Analysis', count: 4 },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Section>

      <Section title="Accordion">
        <NumberedRow n="01" title="ชุดใหม่" open={row} onPress={() => setRow((r) => !r)}>
          <Text>ฝึก English ชุดที่ 3 · 10 ข้อ ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลย</Text>
          <Button label="Start practice" />
        </NumberedRow>
        <NumberedRow n="02" title="ผ่านแล้ว" meta="8 ชุด" href="/kru/ui-kit" />
        <FaqItem q={`ทดลองใช้ฟรี ${DEFAULT_PROMO.trialDays} วัน ได้อะไรบ้าง`} a={`ใช้บทเรียนและชุดฝึก ภาค ก ได้ครบตลอด ${DEFAULT_PROMO.trialDays} วัน ส่วน ภาค ข เปิดให้ฝึกกับแพ็กเกจแบบชำระเงิน`} open={faq === 0} onPress={() => setFaq(faq === 0 ? -1 : 0)} />
      </Section>

      <Section title="Bars and score chart">
        <View className="max-w-[420px] gap-6">
          <MeterBar pct={40} />
          <MeterBar pct={null} />
          <PassBar pct={64} />
          <ProgressLine pct={40} />
        </View>
        <View className="flex-row flex-wrap gap-8 rounded-[45px] bg-cocoa-900 p-8">
          <View className="min-w-full sm:min-w-[200px] gap-3">
            <Highlight size="small">ภาค ก. รวม</Highlight>
            <Text variant="display" tone="honey">
              60%
            </Text>
            <PassBar pct={48} tone="dark" showLabel={false} width={220} />
          </View>
          <View className="min-w-full sm:min-w-[280px] flex-1 pt-6">
            <ScoreColumns
              columns={[
                { label: 'Analysis', pct: 68, status: 'pass', statusText: 'ผ่าน' },
                { label: 'English', pct: 48, status: 'focus', statusText: 'ต้องเน้น' },
                { label: 'Good teacher', pct: 57, status: 'near', statusText: 'ใกล้ผ่าน' },
              ]}
            />
          </View>
        </View>
      </Section>

      <Section title="Calendar parts">
        <View className="flex-row flex-wrap items-center gap-4">
          {(['apply', 'exam', 'study', 'practice', 'todo'] as const).map((k) => (
            <View key={k} className="flex-row items-center gap-1.5">
              <MarkSwatch kind={k} size={12} />
              <Text variant="caption">{k}</Text>
            </View>
          ))}
          <View className="flex-row items-center gap-1.5">
            <MarkSwatch kind="study" plan size={12} />
            <Text variant="caption">แผนแนะนำ (ขอบประ)</Text>
          </View>
        </View>
        <View className="max-w-[420px] flex-row gap-1">
          {[10, 11, 12, 13, 14].map((d) => (
            <DayCell key={d} day={d} selected={d === day} today={d === 12} label={`${d}`} onPress={() => setDay(d)}>
              {d % 2 ? <MarkSwatch kind="study" size={9} /> : <MarkSwatch kind="apply" size={9} />}
            </DayCell>
          ))}
        </View>
      </Section>

      <Section title="Popup" note="พื้นหลังสีดำจาง ๆ ทั้งหน้า">
        <Button label="เปิด popup" variant="outline" onPress={() => setPopup(true)} />
        <Popup visible={popup} onClose={() => setPopup(false)} title="เพิ่มในปฏิทิน">
          <Text>12 ธ.ค.</Text>
          <View className="flex-row justify-end gap-2">
            <Button variant="outline" label="ยกเลิก" onPress={() => setPopup(false)} />
            <Button label="บันทึก" onPress={() => setPopup(false)} />
          </View>
        </Popup>
        <View className="items-start">
          <ToastView text="บันทึกแล้ว" onClose={() => undefined} testID="toast-sample" />
        </View>
        <ToastView text="เชื่อมต่ออินเทอร์เน็ตไม่ได้" tone="error" onClose={() => undefined} testID="toast-sample-error" />
        <Loading />
        <EmptyState art={<Bee width={72} />} title="ยังไม่มีชุดที่ผ่าน" description={`ชุดที่ได้ ${KRU_CATALOG.passPct}% ขึ้นไปจะมาอยู่ที่นี่ พร้อมเฉลยให้ดูซ้ำได้ตลอด`} action={<Button variant="honey" label="ไปเลือกชุดฝึก" />} />
        <EmptyState kind="no-results" title="ไม่พบบทเรียนในตัวกรองนี้" description="ลองเลือก All เพื่อดูบทเรียนทั้งหมด" action={<Button variant="outline" size="sm" label="ล้างตัวกรอง" />} />
        <TextField label="รหัสผ่าน" value="honey123" onChange={() => undefined} secure />
      </Section>

      <Section title="Banners and blocks">
        <SectionHeading title="Overall Lessons" sub="หัวข้อส่วน: ป้ายไฮไลต์และคำอธิบายสั้น ๆ ข้าง ๆ" />
        <PartBannerCard kicker="ครูผู้ช่วย · ภาค ก." title="ภาค ก." subtitle="ความรู้ความสามารถทั่วไป: English, Analysis และ Good teacher">
          <PassBar pct={64} width={260} />
        </PartBannerCard>
        <LessonBanner kicker="ภาค ก. · English · Grammar บทที่ 4" title="Active และ Passive Voice" subtitle="ดูให้ออกว่าใครเป็นผู้ทำ ใครถูกทำ แล้วเลือก be + V.3 ให้ถูก tense" />
        <InfoHero title="เกี่ยวกับ BeeReady" subtitle="เรียนทีละนิด ฝึกให้สม่ำเสมอ และรู้ว่าต้องเน้นตรงไหน" art="about" />
        <DarkStrip title="พร้อมเริ่มเตรียมสอบแล้วหรือยัง" action={<Button variant="honey" label={`สมัครฟรี ${DEFAULT_PROMO.trialDays} วัน`} />} />
        <QuoteSlider
          quotes={[
            ['วันนี้ทำได้แค่ชุดเดียวก็ไม่เป็นไร ทุกข้อที่ฝึกคือคะแนนที่เก็บไว้ในวันสอบ', 'สู้ต่ออีกนิด'],
            ['ยังไม่เก่งวันนี้ ไม่ได้แปลว่าจะไม่ผ่าน', 'ผิดเพื่อจำ'],
          ]}
        />
      </Section>

      <Section title="Notes and paper">
        <View className="flex-row flex-wrap items-start gap-16 pt-6">
          <StickyNote>
            <Text variant="small">คำกำลังใจของมายด์</Text>
            <Text variant="h3" weight="bold">
              ฉันเตรียมตัวมาดี และฉันทำได้
            </Text>
            <Text variant="small">เป้าหมาย: สอบติดครูผู้ช่วยรอบนี้</Text>
          </StickyNote>
          <View className="min-w-full sm:min-w-[300px] flex-1">
            <NotebookPaper filled>
              <Text variant="h3" weight="bold">
                สมุดกำลังใจ
              </Text>
              <Text variant="caption" tone="muted">
                เป้าหมายของฉัน
              </Text>
              <Text variant="h4">สอบติดครูผู้ช่วยรอบ ม.ค. 2570</Text>
            </NotebookPaper>
          </View>
        </View>
      </Section>

      <Section title="Art" note="เส้นโกโก้ วงกลมฟ้าบนการ์ดอ่อน ขาวบนการ์ดน้ำผึ้ง ดอกไม้ชมพู หัวใจฟ้า ผึ้งไม่เปลี่ยน">
        <View className="flex-row flex-wrap items-end gap-6">
          {(Object.keys(SCENES) as ArtName[]).map((n) => (
            <View key={n} className="items-center gap-1">
              <View className={`rounded-[24px] p-3 ${n === 'lesson' || n === 'part-c' ? 'bg-cocoa-900' : n === 'part-b' ? 'bg-hive-500' : 'bg-hive-200'}`}>
                <Art name={n} width={200} />
              </View>
              <Text variant="caption">{n}</Text>
            </View>
          ))}
          <View className="items-center gap-1">
            <Bee width={140} />
            <Text variant="caption">bee</Text>
          </View>
        </View>
        <View className="flex-row flex-wrap items-center gap-6">
          <ArtPlaceholder label="รูปการ์ตูนโปรไฟล์ (รอวาด)" width={160} height={120} />
          {['bee', 'bee-flex', 'flower-daisy', 'reward-star'].map((id, i) => (
            <AvatarCircle key={id} id={id} bg={['#F6B23E', '#BFE3F7', '#F4B6C2', '#CFE8C9'][i]!} size={64} />
          ))}
        </View>
      </Section>

      <Section title="Stickers" note="ชุดภาพจาก GPT 92 ภาพ: ผึ้ง อุปกรณ์ ดอกไม้ รางวัล ไอคอนภาค และภาพสถานะ · float = ลอยเบา ๆ (ปิดเมื่อลดการเคลื่อนไหว)">
        <View className="flex-row flex-wrap gap-3">
          {(Object.keys(STICKERS) as StickerName[]).map((n) => (
            <View key={n} className="w-[112px] items-center gap-1 rounded-[16px] bg-hive-100 p-2">
              <Sticker name={n} size={88} float={n === 'bee-wave'} />
              <Text variant="caption" className="text-center">
                {n}
              </Text>
            </View>
          ))}
        </View>
      </Section>

      <FooterBar
        links={[
          { label: 'เกี่ยวกับเรา', href: '/about' },
          { label: 'คำถามที่พบบ่อย', href: '/faq' },
          { label: 'ติดต่อเรา', href: '/contact' },
        ]}
        tagline="เตรียมสอบครูผู้ช่วยแบบง่าย ๆ ทีละก้าว เรียน ฝึก และดูว่าต้องเน้นตรงไหน"
        copyright={copyrightLine()}
      />
    </ScrollView>
  );
}
