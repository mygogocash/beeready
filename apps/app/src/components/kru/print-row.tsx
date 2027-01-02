import { type ReactNode, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Checkbox, Text } from '@/components/bee';
import { spaceActivates } from '@/components/bee/keys';
import type { PrintTarget } from '@/lib/kru-print';
import { useKruMe } from '@/lib/kru-hooks';
import { showToast } from '@/lib/kru-toast';
import { type PrintTable } from '@/lib/table-print';
import { type ReadMode, setReadMode, useReadMode } from '@/lib/read-mode';

/**
 * The print settings, in the page and the same everywhere: what to print, an optional choice, then
 * one button for colour and one for black and white. Paid plans only (the server checks it too).
 */
function PrintRow({ label, target, owner, paid, ready = true, testID, children }: { label: string; target: PrintTarget; owner: string; paid: boolean; ready?: boolean; testID: string; children?: ReactNode }) {
  const [busy, setBusy] = useState<'color' | 'bw' | null>(null);
  if (Platform.OS !== 'web') return null;
  const print = (mode: 'color' | 'bw') => {
    setBusy(mode);
    import('@/lib/kru-print')
      .then(({ openPrint }) => openPrint(target, mode, owner))
      .then((err) => {
        if (err) showToast(err, 'error');
      })
      .catch(() => showToast('เปิดหน้าพิมพ์ไม่สำเร็จ ลองอีกครั้ง', 'error'))
      .finally(() => setBusy(null));
  };
  const off = !paid || !ready || busy !== null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-3 md:gap-x-4" testID={testID}>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      {paid ? children : null}
      <View className="flex-row gap-2">
        <Button variant="outline" size="xs" label="ฉบับสี" disabled={off} busy={busy === 'color'} onPress={() => print('color')} testID={`${testID}-color`} />
        <Button variant="outline" size="xs" label="ฉบับขาวดำ" disabled={off} busy={busy === 'bw'} onPress={() => print('bw')} testID={`${testID}-bw`} />
      </View>
    </View>
  );
}

const MODES: readonly [ReadMode, string][] = [
  ['plain', 'ธรรมดา'],
  ['mark', 'ไฮไลต์'],
];

/** Plain or highlighted lessons: one setting for reading on screen and for printing. A switch, so it does not look like the print buttons beside it. */
function ReadModeSwitch() {
  const mode = useReadMode();
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2" testID="read-mode">
      <Text variant="caption" tone="muted">
        อ่านและพิมพ์แบบ
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="อ่านและพิมพ์แบบ" aria-label="อ่านและพิมพ์แบบ" className="flex-row rounded-[10px] border-[1.5px] border-cocoa-900 bg-white p-[2px]">
        {MODES.map(([m, label]) => (
          <Pressable
            key={m}
            accessibilityRole="radio"
            accessibilityState={{ checked: mode === m }}
            aria-checked={mode === m}
            onPress={() => setReadMode(m)}
            {...spaceActivates(() => setReadMode(m))}
            hitSlop={8}
            testID={`read-${m}`}
            className={`min-h-[26px] justify-center rounded-[7px] px-3 ${mode === m ? 'bg-sky-100' : ''}`}
          >
            <Text variant="caption" weight={mode === m ? 'bold' : 'regular'}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Lesson settings: how lessons read and print, then the print buttons (one lesson or a whole part). */
export function LessonSettings({ target, ...row }: { label: string; target: Exclude<PrintTarget, { setId: string } | { table: PrintTable }>; owner: string; paid: boolean; testID: string }) {
  const mode = useReadMode();
  return (
    <View className="flex-row flex-wrap items-center gap-x-10 gap-y-3">
      <ReadModeSwitch />
      <PrintRow {...row} target={{ ...target, highlight: mode === 'mark' }} />
    </View>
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

/** A word list or flashcard table on A4 (or saved as PDF), with the same buttons and the same paid rule as lessons. */
export function TablePrintRow({ table, testID }: { table: PrintTable; testID: string }) {
  const narrow = useWindowDimensions().width < 768;
  const me = useKruMe({ redirect: false, requireProfile: false });
  if (!me) return null;
  return <PrintRow label={narrow ? 'PDF' : 'พิมพ์ตารางนี้ (PDF)'} target={{ table, userName: me.profile?.nickname ?? me.user.name }} owner={me.user.id} paid={me.trial.state === 'paid'} testID={testID} />;
}
