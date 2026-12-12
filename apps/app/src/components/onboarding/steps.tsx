import { DAILY_GOALS, type DailyGoal, type ExamInfo, type StartMode, daysUntilExam, formatThaiDate, isDayKey } from '@beeready/shared';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Icon, type IconName } from '../icons';
import { T } from '../ui';
import { DateField } from './date-field';
import { Mark, OptionCard } from './option-card';
import { Pill } from './pill';

// ---- 1. intro ---------------------------------------------------------------------------------------

const PERKS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'path', title: 'เรียนทีละบท', text: 'วันละนิด จากพื้นฐานไปจนพร้อมสอบ' },
  { icon: 'clock', title: 'ข้อสอบเสมือนจริง', text: 'ฝึกทำแบบจับเวลา ให้ชินกับสนามจริง' },
  { icon: 'target', title: 'รู้จุดอ่อน', text: 'แล้วฝึกตรงจุดที่ยังพลาดบ่อย' },
];

export function IntroBody() {
  return (
    <View className="gap-3">
      {PERKS.map((p) => (
        <View key={p.title} className="flex-row items-center gap-3 rounded-3xl border border-ink-100 bg-white px-4 py-3">
          <View className="h-12 w-12 items-center justify-center rounded-2xl bg-honey-100">
            <Icon name={p.icon} size={24} color="#14224A" />
          </View>
          <View className="flex-1">
            <T className="font-bold text-navy-900">{p.title}</T>
            <T className="text-sm text-ink-500">{p.text}</T>
          </View>
        </View>
      ))}
      <View className="mt-1 flex-row items-center justify-center gap-2">
        <Icon name="sparkle" size={18} color="#B37F00" />
        <T className="text-sm text-ink-700">ไม่ต้องสมัครสมาชิก เริ่มใช้ได้ทันที</T>
      </View>
      <T className="px-2 text-center text-xs text-ink-500" testID="welcome-legal">
        เมื่อเริ่มใช้งาน ถือว่าคุณยอมรับ{' '}
        <Link href="/terms" testID="welcome-terms-link" className="font-bold text-navy-700 underline">
          ข้อกำหนดการใช้งาน
        </Link>{' '}
        และรับทราบ{' '}
        <Link href="/privacy" testID="welcome-privacy-link" className="font-bold text-navy-700 underline">
          นโยบายความเป็นส่วนตัว
        </Link>
      </T>
    </View>
  );
}

// ---- 2. exam ----------------------------------------------------------------------------------------

export function ExamBody({
  exams,
  value,
  onChange,
}: {
  exams: readonly ExamInfo[];
  value: string | null;
  onChange: (examId: string) => void;
}) {
  const open = exams.filter((e) => e.available);
  const soon = exams.filter((e) => !e.available);
  return (
    <View className="gap-3" accessibilityRole="radiogroup">
      {open.map((e) => (
        <OptionCard
          key={e.id}
          testID={`exam-option-${e.id}`}
          title={e.title}
          subtitle={e.subtitle}
          icon={<Icon name="book" size={24} color="#14224A" />}
          selected={value === e.id}
          onPress={() => onChange(e.id)}
        />
      ))}
      {soon.length > 0 ? <T className="mt-2 px-1 text-sm font-bold text-ink-500">การสอบอื่น</T> : null}
      {soon.map((e) => (
        <OptionCard
          key={e.id}
          testID={`exam-option-${e.id}`}
          compact
          title={e.title}
          icon={<Icon name="lock" size={20} color="#687089" />}
          selected={false}
          disabled
        >
          <Pill label="เร็ว ๆ นี้" tone="honey" />
        </OptionCard>
      ))}
    </View>
  );
}

// ---- 3. exam date -----------------------------------------------------------------------------------

export function DateBody({
  value,
  unknown,
  today,
  nowMs,
  error,
  onChange,
  onToggleUnknown,
}: {
  value: string;
  unknown: boolean;
  today: string;
  nowMs: number;
  error: string | null;
  onChange: (day: string) => void;
  onToggleUnknown: () => void;
}) {
  const days = !unknown && !error && isDayKey(value) ? daysUntilExam(value, nowMs) : null;
  return (
    <View className="gap-3">
      <DateField value={unknown ? '' : value} min={today} onChange={onChange} error={unknown ? null : error} />
      {days !== null ? (
        <View testID="date-preview" className="flex-row items-center gap-4 rounded-3xl bg-navy-800 p-4">
          <View className="min-w-20 items-center rounded-2xl bg-honey-400 px-3 py-2">
            <T className="text-xs font-bold text-navy-900">{days === 0 ? 'สอบ' : 'อีก'}</T>
            <T className="text-3xl font-bold text-navy-900">{days === 0 ? 'วันนี้' : days}</T>
            {days === 0 ? null : <T className="text-xs font-bold text-navy-900">วัน</T>}
          </View>
          <View className="flex-1 gap-0.5">
            <T className="font-bold text-white">สอบ {formatThaiDate(value)}</T>
            <T className="text-sm text-navy-100">
              {days === 0
                ? 'สู้ ๆ นะ ทบทวนเบา ๆ ก็พอ'
                : days <= 30
                  ? 'ใกล้แล้ว ฝึกทุกวันให้ต่อเนื่องนะ'
                  : 'มีเวลาพอ ค่อย ๆ ฝึกวันละนิดก็ทัน'}
            </T>
          </View>
        </View>
      ) : null}
      <OptionCard
        testID="date-unknown"
        kind="checkbox"
        title="ยังไม่ทราบวันสอบ"
        subtitle="ตั้งทีหลังได้ที่แท็บ ฉัน"
        selected={unknown}
        onPress={onToggleUnknown}
      />
    </View>
  );
}

// ---- 4. start mode ----------------------------------------------------------------------------------

export function StartBody({
  value,
  onChange,
  note,
}: {
  value: StartMode | null;
  onChange: (mode: StartMode) => void;
  /** Edit mode: what happens to the earlier placement result. */
  note?: string | null;
}) {
  return (
    <View className="gap-3">
      <View className="gap-3 md:flex-row" accessibilityRole="radiogroup">
        <BigChoice
          testID="start-scratch"
          icon="book"
          title="เริ่มจากพื้นฐาน"
          text="เรียนตั้งแต่บทแรก ทีละขั้น เหมาะกับคนที่เพิ่งเริ่มอ่าน"
          selected={value === 'scratch'}
          onPress={() => onChange('scratch')}
        />
        <BigChoice
          testID="start-placement"
          icon="target"
          title="วัดระดับก่อน"
          chip="10 ข้อ ประมาณ 5 นาที"
          text="ถ้าทำได้ดี จะปลดล็อกบทถัดไปให้ ข้ามเรื่องที่รู้แล้วได้เลย"
          selected={value === 'placement'}
          onPress={() => onChange('placement')}
        />
      </View>
      {note ? (
        <View className="flex-row items-center gap-2 rounded-2xl bg-navy-50 px-4 py-3">
          <Icon name="info" size={20} color="#1B2852" />
          <T className="flex-1 text-sm text-navy-700">{note}</T>
        </View>
      ) : null}
    </View>
  );
}

function BigChoice({
  testID,
  icon,
  title,
  chip,
  text,
  selected,
  onPress,
}: {
  testID: string;
  icon: IconName;
  title: string;
  chip?: string;
  text: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={`${title} ${chip ?? ''} ${text}`}
      aria-checked={selected}
      onPress={onPress}
      className={`gap-3 rounded-3xl border-2 p-5 md:flex-1 ${
        selected ? 'border-honey-400 bg-honey-50' : 'border-ink-100 bg-white active:bg-navy-50'
      }`}
    >
      <View className="flex-row items-center justify-between">
        <View className={`h-14 w-14 items-center justify-center rounded-2xl ${selected ? 'bg-honey-200' : 'bg-navy-50'}`}>
          <Icon name={icon} size={28} color="#14224A" />
        </View>
        <Mark on={selected} />
      </View>
      <View className="gap-1">
        <T className="text-xl font-bold text-navy-900">{title}</T>
        {chip ? <Pill label={chip} tone="honey" icon="clock" /> : null}
        <T className="text-sm text-ink-700">{text}</T>
      </View>
    </Pressable>
  );
}

// ---- 5. daily goal ----------------------------------------------------------------------------------

const GOAL_COPY: Record<DailyGoal, { label: string; minutes: number }> = {
  10: { label: 'สบาย ๆ', minutes: 5 },
  20: { label: 'จริงจัง', minutes: 10 },
  30: { label: 'เข้มข้น', minutes: 15 },
};

export function GoalBody({ value, onChange }: { value: DailyGoal; onChange: (goal: DailyGoal) => void }) {
  return (
    <View className="gap-3">
      <View className="gap-3 md:flex-row" accessibilityRole="radiogroup">
        {DAILY_GOALS.map((g) => {
          const selected = value === g;
          const copy = GOAL_COPY[g];
          return (
            <Pressable
              key={g}
              testID={`goal-${g}`}
              accessibilityRole="radio"
              accessibilityLabel={`${g} ข้อต่อวัน ${copy.label}`}
              aria-checked={selected}
              onPress={() => onChange(g)}
              className={`min-h-16 flex-row items-center gap-4 rounded-3xl border-2 px-4 py-3 md:flex-1 md:flex-col md:gap-2 md:py-6 ${
                selected ? 'border-honey-400 bg-honey-50' : 'border-ink-100 bg-white active:bg-navy-50'
              }`}
            >
              <View
                className={`h-14 w-14 items-center justify-center rounded-2xl md:h-16 md:w-16 ${
                  selected ? 'bg-honey-400' : 'bg-navy-50'
                }`}
              >
                <T className="text-2xl font-bold text-navy-900">{g}</T>
              </View>
              <View className="flex-1 md:flex-none md:items-center">
                <T className="text-lg font-bold text-navy-900">{copy.label}</T>
                <T className="text-sm text-ink-500">
                  {g} ข้อต่อวัน · ราว {copy.minutes} นาที
                </T>
              </View>
              <Mark on={selected} />
            </Pressable>
          );
        })}
      </View>
      <T className="text-center text-sm text-ink-500">เปลี่ยนเป้าได้ทุกเมื่อที่แท็บ ฉัน</T>
    </View>
  );
}
