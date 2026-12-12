import { REPORT_REASONS, type ReportReason } from '@beeready/shared';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { reportQuestion } from '@/lib/store';

import { Button, Sheet, T } from './ui';

const REASON_LABEL: Record<ReportReason, string> = {
  'wrong-answer': 'เฉลยไม่ถูกต้อง',
  unclear: 'โจทย์ไม่ชัดเจน',
  typo: 'พิมพ์ผิด',
  other: 'อื่น ๆ',
};

/** "Report this question" sheet behind the flag button. Sends POST /api/reports. */
export function ReportSheet({
  questionId,
  catalogVersion,
  visible,
  onClose,
}: {
  questionId: string;
  catalogVersion: number;
  visible: boolean;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const close = () => {
    onClose();
    setReason(null);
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
          <T className="text-xl font-bold text-navy-900">ข้อนี้มีปัญหาอะไร</T>
          {REPORT_REASONS.map((r) => (
            <Pressable
              key={r}
              accessibilityRole="radio"
              accessibilityState={{ selected: reason === r }}
              aria-checked={reason === r}
              onPress={() => setReason(r)}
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
                reportQuestion(questionId, catalogVersion, reason, note).then(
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
