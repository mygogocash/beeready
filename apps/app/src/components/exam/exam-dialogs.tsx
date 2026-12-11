import { formatClock } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { Bee } from '@/components/mascot';
import { Button, Sheet, T } from '@/components/ui';


/** "Submit now?" confirmation: what is still unanswered or flagged, with quick jumps to them. */
export function SubmitDialog({
  visible,
  answers,
  flags,
  remaining,
  onConfirm,
  onCancel,
  onJump,
}: {
  visible: boolean;
  answers: readonly (number | null)[];
  flags: readonly boolean[];
  remaining: number;
  onConfirm: () => void;
  onCancel: () => void;
  onJump: (index: number) => void;
}) {
  const unansweredIdx = answers.flatMap((a, i) => (a === null ? [i] : []));
  const flaggedIdx = flags.flatMap((f, i) => (f ? [i] : []));
  const answered = answers.length - unansweredIdx.length;
  return (
    <Sheet visible={visible} onClose={onCancel} kind="dialog" testID="submit-dialog" label="ยืนยันส่งคำตอบ">
      <View className="gap-4">
        <View className="flex-row items-center gap-3">
          <Bee mood="think" size={64} />
          <View className="flex-1">
            <T className="text-xl font-bold text-navy-900">ส่งคำตอบเลยไหม</T>
            <T className="text-sm text-ink-500">{`เหลือเวลาอีก ${formatClock(remaining)} · ส่งแล้วแก้ไม่ได้`}</T>
          </View>
        </View>

        <View className="flex-row gap-2">
          <Stat label="ตอบแล้ว" value={`${answered}/${answers.length}`} />
          <Stat label="ยังไม่ได้ตอบ" value={String(unansweredIdx.length)} tone={unansweredIdx.length ? 'bad' : 'plain'} />
          <Stat label="ทำเครื่องหมาย" value={String(flaggedIdx.length)} tone={flaggedIdx.length ? 'honey' : 'plain'} />
        </View>

        {unansweredIdx.length ? (
          <JumpList
            title={`ยังไม่ได้ตอบ ${unansweredIdx.length} ข้อ`}
            titleClass="text-bad-700"
            indexes={unansweredIdx}
            onJump={onJump}
            testID="submit-unanswered"
          />
        ) : (
          <T className="font-bold text-ok-700" testID="submit-unanswered">
            ตอบครบทุกข้อแล้ว
          </T>
        )}
        {flaggedIdx.length ? (
          <JumpList
            title={`ทำเครื่องหมายไว้ ${flaggedIdx.length} ข้อ`}
            titleClass="text-honey-700"
            indexes={flaggedIdx}
            onJump={onJump}
            testID="submit-flagged"
          />
        ) : null}

        <View className="gap-2 pt-1">
          <Button testID="submit-confirm" size="lg" label="ส่งคำตอบ" onPress={onConfirm} />
          <Button testID="submit-cancel" variant="ghost" label="กลับไปทำต่อ" onPress={onCancel} />
        </View>
      </View>
    </Sheet>
  );
}

function Stat({ label, value, tone = 'plain' }: { label: string; value: string; tone?: 'plain' | 'bad' | 'honey' }) {
  const box = tone === 'bad' ? 'bg-bad-50' : tone === 'honey' ? 'bg-honey-50' : 'bg-navy-50';
  const text = tone === 'bad' ? 'text-bad-700' : tone === 'honey' ? 'text-honey-700' : 'text-navy-900';
  return (
    <View className={`flex-1 items-center rounded-2xl px-1 py-2 ${box}`}>
      <T className={`text-xl font-bold ${text}`}>{value}</T>
      <T className="text-center text-xs text-ink-700">{label}</T>
    </View>
  );
}

const MAX_JUMPS = 12;

function JumpList({
  title,
  titleClass,
  indexes,
  onJump,
  testID,
}: {
  title: string;
  titleClass: string;
  indexes: number[];
  onJump: (index: number) => void;
  testID: string;
}) {
  const shown = indexes.slice(0, MAX_JUMPS);
  return (
    <View className="gap-2" testID={testID}>
      <T className={`font-bold ${titleClass}`}>{title}</T>
      <View className="flex-row flex-wrap gap-2">
        {shown.map((i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={`ไปที่ข้อ ${i + 1}`}
            onPress={() => onJump(i)}
            className="min-h-11 min-w-11 items-center justify-center rounded-xl border-2 border-ink-100 bg-white px-2 active:bg-navy-50"
          >
            <T className="font-bold text-navy-800">{i + 1}</T>
          </Pressable>
        ))}
        {indexes.length > shown.length ? (
          <T className="self-center text-sm text-ink-500">{`และอีก ${indexes.length - shown.length} ข้อ`}</T>
        ) : null}
      </View>
    </View>
  );
}

/** Leaving mid-exam: the answers stay on this device, but the clock keeps running. */
export function LeaveDialog({ visible, onStay, onLeave }: { visible: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <Sheet visible={visible} onClose={onStay} kind="dialog" testID="leave-dialog" label="ออกจากการสอบ">
      <View className="gap-4">
        <T className="text-xl font-bold text-navy-900">ออกจากห้องสอบไหม</T>
        <T className="text-ink-700">คำตอบถูกเก็บไว้ในเครื่องนี้แล้ว แต่เวลายังเดินต่อเหมือนสอบจริง กลับมาทำต่อได้ก่อนหมดเวลา</T>
        <View className="gap-2">
          <Button testID="leave-cancel" size="lg" label="ทำข้อสอบต่อ" onPress={onStay} />
          <Button testID="leave-confirm" variant="ghost" label="ออกไปก่อน" onPress={onLeave} />
        </View>
      </View>
    </Sheet>
  );
}

/** Shown when the clock runs out: the answers were already submitted. */
export function TimeUpDialog({ visible, onContinue }: { visible: boolean; onContinue: () => void }) {
  return (
    <Sheet visible={visible} onClose={onContinue} kind="dialog" testID="timeup-dialog" label="หมดเวลา">
      <View className="items-center gap-3">
        <Bee mood="think" size={88} />
        <T className="text-3xl font-bold text-navy-900">
          หมดเวลา
        </T>
        <T className="text-center text-ink-700">ระบบส่งคำตอบให้แล้ว กำลังไปหน้าผลสอบ…</T>
        <Button testID="timeup-results" size="lg" label="ดูผลสอบ" onPress={onContinue} className="self-stretch" />
      </View>
    </Sheet>
  );
}
