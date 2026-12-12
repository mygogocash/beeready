import { REPORT_REASONS, type ReportReason, type TutorKind } from '@beeready/shared';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { reportQuestion } from '@/lib/store';

import { Button, Sheet, T } from './ui';

const REASON_LABEL: Record<Exclude<ReportReason, 'ai-tutor'>, string> = {
  'wrong-answer': 'เฉลยไม่ถูกต้อง',
  unclear: 'โจทย์ไม่ชัดเจน',
  typo: 'พิมพ์ผิด',
  other: 'อื่น ๆ',
};
const QUESTION_REASONS = REPORT_REASONS.filter((r): r is Exclude<ReportReason, 'ai-tutor'> => r !== 'ai-tutor');

/**
 * "Report this question" sheet behind the flag button. Sends POST /api/reports. With `tutorKind`
 * it reports the AI tutor's text instead (the "รายงาน" link under it): the reason is "ai-tutor"
 * and only the note is asked for.
 */
export function ReportSheet({
  questionId,
  visible,
  onClose,
  tutorKind,
}: {
  questionId: string;
  visible: boolean;
  onClose: () => void;
  tutorKind?: TutorKind | null;
}) {
  const [picked, setPicked] = useState<ReportReason | null>(null);
  const reason: ReportReason | null = tutorKind ? 'ai-tutor' : picked;
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const close = () => {
    onClose();
    setPicked(null);
    setNote('');
    setStatus('idle');
  };

  return (
    <Sheet visible={visible} onClose={close} testID="report-sheet" label="แจ้งปัญหาข้อสอบ">
      {status === 'sent' ? (
        <View className="gap-4">
          <T className="text-xl font-bold text-navy-900">ขอบคุณที่แจ้งเรา</T>
          <T className="text-ink-700">ทีมงานจะตรวจสอบข้อนี้อีกครั้ง</T>
          <Button label="ปิด" onPress={close} testID="report-close" />
        </View>
      ) : (
        <View className="gap-3">
          <T className="text-xl font-bold text-navy-900">{tutorKind ? 'คำอธิบายโดย AI มีปัญหาอะไร' : 'ข้อนี้มีปัญหาอะไร'}</T>
          {tutorKind ? (
            <T testID="report-tutor" className="text-sm text-ink-700">
              บอกเราได้ว่าส่วนไหนผิดหรือไม่ชัด ทีมงานจะตรวจและให้ AI เขียนใหม่
            </T>
          ) : null}
          {(tutorKind ? [] : QUESTION_REASONS).map((r) => (
            <Pressable
              key={r}
              accessibilityRole="radio"
              accessibilityState={{ selected: reason === r }}
              aria-checked={reason === r}
              onPress={() => setPicked(r)}
              testID={`report-reason-${r}`}
              className={`min-h-12 justify-center rounded-2xl border-2 px-4 ${
                reason === r ? 'border-navy-700 bg-navy-50' : 'border-ink-100 bg-white'
              }`}
            >
              <T className="text-base">{REASON_LABEL[r]}</T>
            </Pressable>
          ))}
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="รายละเอียดเพิ่มเติม (ไม่บังคับ)"
            maxLength={500}
            multiline
            className="min-h-20 rounded-2xl border-2 border-ink-100 bg-white px-4 py-3 font-thai text-base text-ink-900"
          />
          {status === 'error' ? <T className="text-sm text-bad-700">ส่งไม่สำเร็จ ลองอีกครั้ง</T> : null}
          <View className="flex-row gap-3">
            <Button variant="ghost" label="ยกเลิก" onPress={close} className="flex-1" />
            <Button
              label="ส่ง"
              className="flex-1"
              testID="report-send"
              disabled={!reason}
              busy={status === 'sending'}
              onPress={() => {
                if (!reason) return;
                setStatus('sending');
                reportQuestion(questionId, reason, note, tutorKind ?? undefined).then(
                  () => setStatus('sent'),
                  () => setStatus('error'),
                );
              }}
            />
          </View>
        </View>
      )}
    </Sheet>
  );
}
