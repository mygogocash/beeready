import {
  DEFAULT_PRICING,
  FREE_ROUND_QUESTIONS,
  type KruCalendarResponse,
  type KruPartId,
  type OfficialDate,
  type Pricing,
  OFFICIAL_DATES,
  bangkokDay,
  examCountdown,
  officialMarks,
  suggestPlan,
} from '@beeready/shared';
import { router } from 'expo-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, View } from 'react-native';

import { Button, Card, color, hardShadow, Highlight, InView, NumberDot, SlideUp, Sticker, type StickerName, Text, useReducedMotion } from '@/components/bee';
import { CalendarBlock } from '@/components/kru/calendar';
import { KruPage, SectionTitle } from '@/components/kru/page';
import { PartCards } from '@/components/kru/part-cards';
import { api } from '@/lib/api';
import { useKruCatalog } from '@/lib/kru-hooks';
import { setReturnTo } from '@/lib/onboarding';
import { useTrialDays } from '@/lib/trial-days';

/**
 * Guest mode (L, 2026-12-20, guest home v3 learned from GoGoCash): a signed-out learner sees the
 * same home as a member, in the same order, with guest versions of the personal blocks: the
 * overview asks for the free exam, the calendar shows the official dates and the suggested plan
 * but adding marks needs an account. Then the landing's 1% card, จุดเด่นของเรา and the iPad band,
 * and one plan section (trial first, yearly first and highlighted, one sign-up button).
 * Lessons, practice and เฉลย reasons stay locked: a lock opens LockSheet.
 */

/** Admin prices and official dates (GET /api/public-config), the built-ins until it answers. */
type PublicBits = { pricing: Pricing; officialDates: OfficialDate[] };
let knownCfg: PublicBits = {
  pricing: DEFAULT_PRICING,
  officialDates: OFFICIAL_DATES,
};
let askedCfg: Promise<void> | null = null;

function usePublicConfig(): PublicBits {
  const [cfg, setCfg] = useState(knownCfg);
  useEffect(() => {
    let alive = true;
    askedCfg ??= api
      .publicConfig()
      .then((c) => {
        if (c?.pricing && Array.isArray(c.officialDates)) knownCfg = { pricing: c.pricing, officialDates: c.officialDates };
      })
      .catch(() => {
        askedCfg = null;
      });
    void askedCfg.then(() => {
      if (alive) setCfg(knownCfg);
    });
    return () => {
      alive = false;
    };
  }, []);
  return cfg;
}

export function GuestHome() {
  const { catalog } = useKruCatalog();
  const { pricing, officialDates } = usePublicConfig();
  const [sheet, setSheet] = useState<{
    kicker: string;
    title: string;
    returnTo?: string;
  } | null>(null);
  // The calendar a member starts with: official dates plus the suggested plan from today.
  const calendar = useMemo<KruCalendarResponse>(() => {
    const today = bangkokDay(Date.now());
    const official = officialMarks(officialDates);
    const exam = examCountdown(official, today);
    const plan = exam ? suggestPlan(catalog, ['a'], today, exam.day) : [];
    return {
      today,
      marks: [...official, ...plan],
      countdown: exam,
      officialConfirmed: officialDates.every((d) => d.confirmed),
    };
  }, [catalog, officialDates]);
  const openPart = (id: KruPartId) => {
    if (id === 'c') setSheet({ kicker: 'ส่วนนี้สำหรับสมาชิก', title: 'ภาค ค · สัมภาษณ์และแฟ้ม' });
    else router.push(`/kru/lessons?part=${id}` as never);
  };

  return (
    <KruPage testID="kru-guest-home" auth="public">
      <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
        <Sticker name="bee-wave" size={64} />
        <Text variant="lead" weight="medium">
          สวัสดี ว่าที่คุณครู
        </Text>
      </View>

      <View className="gap-3">
        <Text variant="h1">ภาพรวมการเตรียมสอบ</Text>
        <Card tone="white" size="box" shadow className="gap-3.5" testID="guest-overview">
          <Highlight size="small">จุดที่ควรเน้นก่อน</Highlight>
          <View className="flex-row flex-wrap gap-2">
            {['ภาค ก. · ความรู้ทั่วไป', 'ภาค ก. · ภาษาอังกฤษ', 'ภาค ข. · วิชาชีพครู'].map((t, i) => (
              <View key={t} className="flex-row items-center gap-2 rounded-full border-[1.5px] border-dashed border-[#E1BD82] py-1.5 pl-1.5 pr-3">
                <NumberDot n={i + 1} />
                <Text variant="small" tone="muted">
                  {t}
                </Text>
                <Text variant="small" weight="bold" style={{ color: '#E1BD82' }}>
                  ?%
                </Text>
              </View>
            ))}
          </View>
          <Text variant="body">ทำข้อสอบฟรี {FREE_ROUND_QUESTIONS} ข้อ แล้วรู้เลยว่าควรเน้นเรื่องไหนก่อน</Text>
          <View className="gap-2">
            <Button variant="honey" size="lg" block label={`เริ่มทำข้อสอบฟรี ${FREE_ROUND_QUESTIONS} ข้อ`} href="/free" testID="guest-free-exam" />
            <Text variant="caption" tone="muted" className="text-center text-[13px]">
              ไม่ต้องสมัคร · เห็นคะแนนทันทีหลังส่ง
            </Text>
          </View>
        </Card>
      </View>

      <SectionTitle title="ภาคสอบ" sub="ทุกคนสอบครบทุกภาค เลือกภาคที่จะเรียนหรือฝึก" />
      <PartCards onOpen={openPart} />

      <CalendarBlock
        data={calendar}
        onChanged={() => undefined}
        guest={{
          onLocked: () => setSheet({ kicker: 'สำหรับสมาชิก', title: 'จดแผนอ่านของฉันเอง' }),
        }}
      />

      <QuoteCard />
      <Features />
      <IpadBand />
      <PlanSection pricing={pricing} />

      <LockSheet visible={!!sheet} onClose={() => setSheet(null)} kicker={sheet?.kicker} title={sheet?.title ?? ''} returnTo={sheet?.returnTo} />
    </KruPage>
  );
}

/* ------------------------------------------------------------------ landing sections */

/** "better 1% everyday" (the landing quote card, L's tagline). */
function QuoteCard() {
  return (
    <InView kind="pop">
      <View testID="guest-quote" style={hardShadow(4)} className="items-start gap-3 rounded-[30px] border-[1.5px] border-cocoa-900 bg-hive-300 p-6">
        <View>
          <View className="flex-row items-center gap-2">
            <Text variant="display" weight="bold" className="text-[44px] leading-[52px]">
              better
            </Text>
            <View className="rounded-full bg-white px-4">
              <Text variant="display" weight="bold" className="text-[40px] leading-[52px]">
                1%
              </Text>
            </View>
          </View>
          <Text variant="display" weight="bold" className="text-[44px] leading-[52px]">
            everyday
          </Text>
        </View>
        <Text variant="h3">เก่งขึ้นวันละ 1%</Text>
        <Text variant="body" weight="bold">
          วันละนิด ก็ไปถึงวันสอบได้
        </Text>
        <View className="w-full items-center pt-2">
          <Sticker name="prop-calendar-circled" size={170} float />
        </View>
      </View>
    </InView>
  );
}

const FEATURES: { icon: StickerName; title: string; body: string }[] = [
  {
    icon: 'prop-lightbulb',
    title: 'เฉลยละเอียด พร้อมเหตุผลทุกข้อ',
    body: 'ไม่ใช่แค่รู้ว่าข้อไหนถูก แต่เข้าใจว่าทำไมถึงถูก อ่านเฉลยแล้วข้อที่เคยพลาดจะไม่พลาดอีกในห้องสอบ',
  },
  {
    icon: 'prop-honeycomb-cluster',
    title: '3 แบบต่อโจทย์ ไม่จำข้อ',
    body: 'โจทย์เดียวมี 3 แบบ เปลี่ยนตัวเลข เปลี่ยนสิ่งที่ถาม เปลี่ยนเรื่องราว ฝึกจนเข้าใจหลักการจริง ไม่ใช่จำข้อเดิม',
  },
  {
    icon: 'prop-calendar-page',
    title: 'แผนอ่านรายวัน + ปฏิทินวันสอบจริง',
    body: 'มีแผนอ่านแต่ละวันให้ทันวันสอบ พร้อมวันสมัครและวันสอบตามประกาศในปฏิทิน ไม่ต้องจดเอง',
  },
  {
    icon: 'prop-magnifying-glass',
    title: 'วิเคราะห์จุดอ่อนรายภาค',
    body: 'ดูผลแยกตามภาคและวิชา รู้ทันทีว่าเรื่องไหนยังอ่อน แล้วไปฝึกเฉพาะเรื่องนั้น',
  },
  {
    icon: 'prop-stopwatch',
    title: 'สอบจำลองชุดเต็ม จับเวลาจริง',
    body: 'ทำข้อสอบเต็มชุดแบบจับเวลาเหมือนสอบจริง ดูคะแนนและเปอร์เซ็นต์เทียบเกณฑ์ผ่านทันที',
  },
  {
    icon: 'prop-paper-sheet',
    title: 'พิมพ์ชุดข้อสอบได้ ประหยัดหมึก',
    body: 'พิมพ์บทเรียนและข้อสอบเป็นไฟล์ขาวดำประหยัดหมึก เอาไปอ่านต่อที่ไหนก็ได้',
  },
  {
    icon: 'prop-book-stack',
    title: 'ครบ ภาค ก ข ค รวมพอร์ตและสัมภาษณ์',
    body: 'เรียนและฝึกครบทุกภาคในที่เดียว ภาค ก ความรู้ทั่วไป ภาค ข วิชาเอก และภาค ค เตรียมแฟ้มผลงานกับการสัมภาษณ์',
  },
];

/** จุดเด่นของเรา: the landing accordion (first item open). */
function Features() {
  const [open, setOpen] = useState(0);
  return (
    <View className="gap-4" testID="guest-features">
      <View className="gap-1">
        <Highlight size="h2">จุดเด่นของเรา</Highlight>
        <Text variant="small">สิ่งที่คุณได้ตั้งแต่วันแรก</Text>
      </View>
      <View className="gap-3">
        {FEATURES.map((f, i) => {
          const on = open === i;
          return (
            <InView key={f.title}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: on }}
                onPress={() => setOpen(on ? -1 : i)}
                style={hardShadow(3)}
                className={`gap-2 rounded-[20px] border-[1.5px] border-cocoa-900 px-4 py-3.5 ${on ? 'bg-hive-200' : 'bg-white'}`}
                testID={`guest-feature-${i}`}
              >
                <View className="flex-row items-center gap-3">
                  <Sticker name={f.icon} size={40} />
                  <Text variant="h4" className="flex-1">
                    {f.title}
                  </Text>
                  <View className="h-8 w-8 items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-white">
                    <Text variant="h4" weight="bold">
                      {on ? '−' : '+'}
                    </Text>
                  </View>
                </View>
                {on ? (
                  <SlideUp>
                    <Text variant="small" className="pl-[52px] text-[15px] leading-[23px]">
                      {f.body}
                    </Text>
                  </SlideUp>
                ) : null}
              </Pressable>
            </InView>
          );
        })}
      </View>
    </View>
  );
}

const IPAD_BENEFITS = [
  'ไม่เปลืองกระดาษ เขียน จด คิดเลขบนจอได้เลย',
  'ฝึกได้ไม่หยุด ทำต่อได้ทุกเวลา ไม่ต้องรอชุดใหม่',
  'ฝึกได้จากทุกที่ ทั้ง iPad มือถือ และคอมพิวเตอร์',
  'เซฟโน้ตพร้อมลายมือ กลับมาทวนได้ทุกข้อ',
];

/** The landing iPad band, without its sign-up button (one sign-up button per page). */
function IpadBand() {
  return (
    <View testID="guest-ipad" className="-mx-4 gap-4 bg-hive-50 px-4 py-8 md:mx-0 md:rounded-[32px] md:px-8">
      <Text variant="h2" weight="bold">
        {'ปัญหาของคนเตรียมสอบ\nเราจัดการให้แล้ว'}
      </Text>
      <Text variant="body">เขียนบน iPad ได้เหมือนกระดาษจริง ไม่ต้องหอบหนังสือ ไม่ต้องสลับไปหยิบกระดาษทด</Text>
      <View className="gap-3">
        {IPAD_BENEFITS.map((b) => (
          <View key={b} className="flex-row items-center gap-3">
            <View className="h-7 w-7 items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-hive-500">
              <Text variant="small" weight="bold">
                ✓
              </Text>
            </View>
            <Text variant="body" className="flex-1 text-[15px]">
              {b}
            </Text>
          </View>
        ))}
      </View>
      <InView kind="pop">
        <View className="mt-4 h-[300px] items-center justify-center" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={[{ transform: [{ rotate: '-4deg' }] }, hardShadow(5)]} className="h-[240px] w-[300px] rounded-[26px] bg-cocoa-900 p-3">
            <View className="flex-1 gap-3 rounded-[16px] bg-white px-5 py-4">
              <Text variant="h4" tone="sky" weight="bold" style={{ color: color.sky900 }}>
                ข้อ 3
              </Text>
              <Text variant="h3" weight="bold" style={{ color: color.sky900 }}>
                12 × 5 ={' '}
                <Text
                  variant="h3"
                  weight="bold"
                  style={{
                    color: color.sky900,
                    backgroundColor: color.honey300,
                  }}
                >
                  60
                </Text>
              </Text>
              <Text variant="body" weight="bold" style={{ color: '#D2463C' }}>
                เฉลย: จำสูตรนี้ไว้!
              </Text>
              <Text variant="small" tone="muted" className="self-end">
                ★ ออกสอบบ่อย
              </Text>
            </View>
          </View>
          <View className="absolute right-2 top-0">
            <Sticker name="prop-apple-pencil" size={88} float tilt={-20} />
          </View>
          <View className="absolute bottom-0 left-0">
            <Sticker name="bee-hold-pencil" size={104} float />
          </View>
          <View style={[{ transform: [{ rotate: '-5deg' }] }, hardShadow(3, '#C9B98A')]} className="absolute bottom-2 right-0 w-[150px] bg-hive-300 px-3 py-2">
            <Text variant="small" weight="bold" className="text-center">
              {'จด ขีด คิดเลข\nได้เหมือนกระดาษ'}
            </Text>
          </View>
        </View>
      </InView>
    </View>
  );
}

/* ------------------------------------------------------------------ plans */

/**
 * Trial first, then the plans (global paywall practice, L agreed 2026-12-20): a 2-step trial line,
 * the yearly card first and highlighted with the crossed-out price, the monthly card below, and one
 * sign-up button. Prices come from the admin settings.
 */
function PlanSection({ pricing }: { pricing: Pricing }) {
  const days = useTrialDays();
  return (
    <View className="gap-4" testID="guest-plans">
      <View className="gap-2">
        <Highlight size="h3">เตรียมสอบง่ายๆ สบายกระเป๋า</Highlight>
        <Text variant="body" className="text-[15px]">
          จ่ายครั้งเดียว ไม่ต่ออายุเอง ชำระด้วยบัตรหรือพร้อมเพย์
        </Text>
      </View>
      <View className="gap-2.5 rounded-[16px] border-[1.5px] border-[#E1BD82] bg-hive-50 px-4 py-3">
        <Step n={1} title="วันนี้" line={`ใช้ฟรีครบทุกอย่าง ${days} วัน`} />
        <Step n={2} title={`วันที่ ${days}`} line="เลือกแพ็กเกจ หรือหยุดไว้ก่อน ข้อมูลยังอยู่" />
      </View>
      <InView kind="pop">
        <PlanCard
          best
          name="รายปี"
          price={pricing.year}
          list={pricing.yearList > pricing.year ? pricing.yearList : null}
          per="/ 365 วัน"
          head="ไม่ถึงวันละบาท"
          lines={['ทุกอย่างเหมือนรายเดือน', 'ประหยัดกว่าจ่ายรายเดือนเกือบครึ่ง', 'ใช้ได้ยาวถึงวันสอบ']}
        />
      </InView>
      <InView>
        <PlanCard
          name="รายเดือน"
          price={pricing.month}
          per="/ 30 วัน"
          head="ลองเริ่มเดือนเดียวก็ได้"
          lines={['ฝึกไม่จำกัด ภาค ก ข และ ค', 'เฉลยพร้อมเหตุผลทุกข้อ', 'เขียนบน iPad ได้']}
        />
      </InView>
      <View className="mt-1 gap-2">
        <Button variant="honey" size="lg" block label="สมัครใช้งาน" href="/kru/register" testID="guest-signup" />
        <Text variant="caption" tone="muted" className="text-center text-[13px]">
          ไม่ต้องใส่บัตร · เลือกแพ็กเกจทีหลังได้
        </Text>
      </View>
    </View>
  );
}

function Step({ n, title, line }: { n: number; title: string; line: string }) {
  return (
    <View className="flex-row items-start gap-3">
      <View className="h-7 w-7 items-center justify-center rounded-full bg-cocoa-900">
        <Text variant="caption" tone="white" weight="bold">
          {n}
        </Text>
      </View>
      <View className="flex-1">
        <Text variant="body" weight="bold" className="text-[15px] leading-[22px]">
          {title}
        </Text>
        <Text variant="caption" tone="muted" className="text-[13px] leading-[19px]">
          {line}
        </Text>
      </View>
    </View>
  );
}

function PlanCard({
  best,
  name,
  price,
  list,
  per,
  head,
  lines,
}: {
  best?: boolean;
  name: string;
  price: number;
  list?: number | null;
  per: string;
  head: string;
  lines: string[];
}) {
  return (
    <View
      style={hardShadow(3)}
      className={`gap-2.5 rounded-[24px] border-[1.5px] border-cocoa-900 p-5 ${best ? 'bg-[#F9D46A]' : 'bg-white'}`}
      testID={best ? 'plan-year' : 'plan-month'}
    >
      <View className="flex-row items-center justify-between">
        <Text variant="h4" weight="bold">
          {name}
        </Text>
        {best ? (
          <View className="rounded-full bg-cocoa-900 px-3 py-0.5">
            <Text variant="caption" tone="white" weight="bold" className="text-[13px]">
              คุ้มสุด
            </Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row flex-wrap items-baseline gap-2">
        <Text variant="display" weight="bold" className="text-[40px] leading-[46px]">
          ฿{price.toLocaleString('th-TH')}
        </Text>
        {list ? (
          <Text variant="h4" tone="muted" className="line-through">
            ฿{list.toLocaleString('th-TH')}
          </Text>
        ) : null}
        <Text variant="body" className="text-[15px]">
          {per}
        </Text>
      </View>
      <Text variant="h4" weight="bold">
        {head}
      </Text>
      <View className="gap-1.5">
        {lines.map((l) => (
          <Text key={l} variant="body" className="text-[15px] leading-[22px]">
            ✓ {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ lock sheet */

const EASE = Easing.bezier(0.2, 0.8, 0.2, 1);

/**
 * The lock prompt (frame 8): a bottom sheet over a faded page. It names the locked item, lists
 * what an account opens, offers the free trial first and the plans second, and promises to come
 * back to the same item after sign-up. Slides up and fades the backdrop in (off with reduced motion).
 */
export function LockSheet({
  visible,
  onClose,
  title,
  kicker = 'บทนี้สำหรับสมาชิก',
  returnTo,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  returnTo?: string;
}) {
  const days = useTrialDays();
  const { pricing } = usePublicConfig();
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(visible);
  useEffect(() => {
    if (visible) setShown(true);
    if (reduced) {
      v.setValue(visible ? 1 : 0);
      if (!visible) setShown(false);
      return;
    }
    const a = Animated.timing(v, {
      toValue: visible ? 1 : 0,
      duration: visible ? 320 : 200,
      easing: EASE,
      useNativeDriver: Platform.OS !== 'web',
    });
    a.start(({ finished }) => finished && !visible && setShown(false));
    return () => a.stop();
  }, [visible, reduced, v]);
  // Plans need an account too: sign up first, then the plans page opens.
  const go = (back: string | undefined) => {
    if (back) setReturnTo(back);
    onClose();
    router.push('/kru/register' as never);
  };
  if (!shown) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} accessibilityLabel={title}>
      <View className="flex-1 justify-end">
        <Animated.View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            opacity: v,
          }}
        >
          <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ flex: 1, backgroundColor: color.backdrop }} />
        </Animated.View>
        <Animated.View
          testID="lock-sheet"
          accessibilityViewIsModal
          style={{
            width: '100%',
            maxWidth: 560,
            alignSelf: 'center',
            transform: [
              {
                translateY: v.interpolate({
                  inputRange: [0, 1],
                  outputRange: [420, 0],
                }),
              },
            ],
          }}
        >
          {/* Animated.View takes no className (NativeWind doesn't wrap it): the sheet's look sits on this View. */}
          <View className="rounded-t-[24px] border-t-[1.5px] border-cocoa-900 bg-hive-50 px-5 pb-8 pt-2.5">
            <View className="mb-3 h-[5px] w-10 self-center rounded-full bg-[#E1BD82]" />
            <View className="mb-3.5 flex-row items-center gap-3">
              <Sticker name="bee-read-book" size={72} />
              <View className="flex-1">
                <Text variant="caption" tone="muted" weight="bold" className="text-[13px]">
                  {kicker}
                </Text>
                <Text variant="h2" weight="bold">
                  {title}
                </Text>
              </View>
            </View>
            <View className="mb-4 gap-2 rounded-[16px] border-[1.5px] border-[#E1BD82] bg-white px-3.5 py-3">
              {['เรียนครบทุกบท พร้อมลองทำ 5 ข้อท้ายบท', 'เฉลยพร้อมเหตุผลทุกข้อ', 'ฝึกจับเวลา และสอบชุดเต็ม'].map((l) => (
                <View key={l} className="flex-row gap-2.5">
                  <Text variant="body" weight="bold" tone="success">
                    ✓
                  </Text>
                  <Text variant="body" className="flex-1 text-[15px]">
                    {l}
                  </Text>
                </View>
              ))}
            </View>
            <Button variant="honey" size="lg" block label={`สมัครฟรี ${days} วัน แล้วเริ่มเลย`} onPress={() => go(returnTo)} testID="lock-sheet-signup" />
            <Text variant="caption" tone="muted" className="mb-2 mt-2.5 text-center text-[13px]">
              {returnTo ? 'สมัครเสร็จ กลับมาที่บทนี้ทันที · ไม่ต้องใส่บัตร' : 'ไม่ต้องใส่บัตร'}
            </Text>
            <SheetLink label={`ดูแพ็กเกจ ${pricing.month} บาท/เดือน · ${pricing.year} บาท/ปี`} onPress={() => go('/kru/plans')} testID="lock-sheet-plans" />
            <SheetLink label="ไว้ก่อน" muted onPress={onClose} testID="lock-sheet-later" />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SheetLink({ label, onPress, muted, testID }: { label: string; onPress: () => void; muted?: boolean; testID?: string }): ReactNode {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[44px] items-center justify-center" testID={testID}>
      <Text variant="body" weight="bold" tone={muted ? 'muted' : 'ink'} className={muted ? '' : 'underline'}>
        {label}
      </Text>
    </Pressable>
  );
}
