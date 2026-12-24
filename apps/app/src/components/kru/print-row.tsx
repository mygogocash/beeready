import { type ReactNode, useState } from 'react';
import { View } from 'react-native';

import { Button, Checkbox, ChoiceChips, Text } from '@/components/bee';
import { type PrintTarget, openPrint } from '@/lib/kru-print';
import { showToast } from '@/lib/kru-toast';

/**
 * The print settings, in the page and the same everywhere: what to print, an optional choice, then
 * one button for colour and one for black and white. Paid plans only (the server checks it too).
 */
function PrintRow({ label, target, owner, paid, ready = true, testID, children }: { label: string; target: PrintTarget; owner: string; paid: boolean; ready?: boolean; testID: string; children?: ReactNode }) {
  const [busy, setBusy] = useState<'color' | 'bw' | null>(null);
  const print = (mode: 'color' | 'bw') => {
    setBusy(mode);
    openPrint(target, mode, owner)
      .then((err) => {
        if (err) showToast(err, 'error');
      })
      .finally(() => setBusy(null));
  };
  const off = !paid || !ready || busy !== null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-3" testID={testID}>
      <Text variant="small" tone="muted">
        {label}
      </Text>
      {paid ? children : null}
      <View className="flex-row gap-2">
        <Button variant="outline" size="sm" label="ฉบับสี" disabled={off} busy={busy === 'color'} onPress={() => print('color')} testID={`${testID}-color`} />
        <Button variant="outline" size="sm" label="ฉบับขาวดำ" disabled={off} busy={busy === 'bw'} onPress={() => print('bw')} testID={`${testID}-bw`} />
      </View>
    </View>
  );
}

type Look = 'plain' | 'mark';
const LOOKS: readonly Look[] = ['plain', 'mark'];
const LOOK_TEXT: Record<Look, string> = { plain: 'ธรรมดา', mark: 'ไฮไลต์' };

/** Lesson pages (one lesson or a whole part): plain, or with the key words highlighted. */
export function LessonPrintRow({ target, ...row }: { label: string; target: Exclude<PrintTarget, { setId: string }>; owner: string; paid: boolean; testID: string }) {
  const [look, setLook] = useState<Look>('mark');
  return (
    <PrintRow {...row} target={{ ...target, highlight: look === 'mark' }}>
      <ChoiceChips options={LOOKS} value={look} label={(v) => LOOK_TEXT[v]} onChange={setLook} groupLabel="แบบตัวหนังสือ" testIDPrefix={row.testID} />
    </PrintRow>
  );
}

/** A practice set: the question paper, the 2B-pencil answer sheet, or both. */
export function SetPrintRow({ setId, owner, paid }: { setId: string; owner: string; paid: boolean }) {
  const [questions, setQuestions] = useState(true);
  const [sheet, setSheet] = useState(true);
  return (
    <PrintRow label="พิมพ์ชุดนี้ (A4)" target={{ setId, parts: { questions, sheet } }} owner={owner} paid={paid} ready={questions || sheet} testID="set-print">
      <View className="flex-row gap-4">
        <Checkbox checked={questions} onChange={setQuestions} label={<Text variant="small">ข้อสอบ</Text>} testID="set-print-questions" />
        <Checkbox checked={sheet} onChange={setSheet} label={<Text variant="small">กระดาษคำตอบ</Text>} testID="set-print-sheet" />
      </View>
    </PrintRow>
  );
}
