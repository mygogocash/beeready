import { type TutorKind, parseTutorText } from '@beeready/shared';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';

import { ApiError } from '@/lib/api';
import { askTutor, useStore } from '@/lib/store';

import { Icon } from './icons';
import { RichTxt, Txt } from './lesson/txt';
import { Bee } from './mascot';
import { ReportSheet } from './report-sheet';
import { Button, IconButton, Sheet } from './ui';

const LABEL: Record<TutorKind, string> = { explain: 'อธิบายเพิ่ม', example: 'ยกตัวอย่าง' };
/** The first learner to ask about a question waits for the text to be written; say so after a while. */
const SLOW_MS = 6_000;

/** The message for a failed request, and whether trying again can help (no retry button if not). */
function tutorError(e: unknown): { message: string; retry: boolean } {
  if (e instanceof ApiError) {
    if (e.status === 429) return { message: 'ขอคำอธิบายถี่เกินไป รอสักครู่แล้วลองอีกครั้ง', retry: true };
    // askTutor already checked a practice answer again; what is left needs a check or a submitted set.
    if (e.status === 403) {
      return { message: 'ดูคำอธิบายจาก AI ได้หลังจากตรวจคำตอบข้อนี้ หรือส่งข้อสอบชุดที่มีข้อนี้แล้ว', retry: false };
    }
    if (e.status === 503) return { message: 'ตอนนี้ยังใช้ผู้ช่วย AI ไม่ได้', retry: false };
    return { message: 'ผู้ช่วย AI ยังตอบไม่ได้ในตอนนี้ ลองอีกครั้ง', retry: true };
  }
  return { message: 'ยังไม่ได้เชื่อมต่ออินเทอร์เน็ต ต่อเน็ตแล้วลองอีกครั้ง', retry: true };
}

/**
 * "อธิบายเพิ่ม" and "ยกตัวอย่าง" under a question's feedback: each opens a sheet with the AI tutor's
 * text for that question. Hidden while the Worker has the tutor off (/api/features). Only offer it
 * where the answer has already been shown: the server refuses the tutor before that.
 */
export function TutorButtons({
  questionId,
  choice,
  onOpenChange,
  testID = 'tutor',
}: {
  questionId: string;
  /** The practice answer that was checked, so a check the server has no record of can be sent again. */
  choice?: number | null;
  /** True while the tutor or its report sheet is open (the lesson's keyboard shortcuts pause). */
  onOpenChange?: (open: boolean) => void;
  testID?: string;
}) {
  const enabled = useStore((s) => s.features?.tutor === true);
  const [open, setOpen] = useState<TutorKind | null>(null);
  const [reporting, setReporting] = useState<TutorKind | null>(null);
  const busy = open !== null || reporting !== null;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(busy);
  }, [busy]);

  if (!enabled) return null;
  return (
    <View testID={testID}>
      <View className="flex-row gap-2">
        {(['explain', 'example'] as const).map((kind) => (
          <Pressable
            key={kind}
            testID={`${testID}-${kind}`}
            accessibilityRole="button"
            accessibilityHint="คำอธิบายจากผู้ช่วย AI"
            onPress={() => setOpen(kind)}
            className="min-h-11 flex-1 flex-row items-center justify-center gap-1.5 rounded-full border-2 border-navy-100 bg-white px-3 active:bg-navy-50"
          >
            <Icon name="sparkle" size={18} color="#DB9D00" />
            <Txt className="text-sm font-bold text-navy-800">{LABEL[kind]}</Txt>
          </Pressable>
        ))}
      </View>
      <TutorSheet
        questionId={questionId}
        kind={open}
        choice={choice}
        onClose={() => setOpen(null)}
        onReport={(kind) => {
          setOpen(null);
          setReporting(kind);
        }}
      />
      <ReportSheet questionId={questionId} tutorKind={reporting} visible={reporting !== null} onClose={() => setReporting(null)} />
    </View>
  );
}

type TutorState = { status: 'loading'; slow: boolean } | { status: 'ready'; text: string } | { status: 'error'; message: string; retry: boolean };

function TutorSheet({
  questionId,
  kind,
  choice,
  onClose,
  onReport,
}: {
  questionId: string;
  kind: TutorKind | null;
  choice?: number | null;
  onClose: () => void;
  onReport: (kind: TutorKind) => void;
}) {
  const [state, setState] = useState<TutorState>({ status: 'loading', slow: false });
  const [attempt, setAttempt] = useState(0);
  // Keeps the title while the sheet fades out after `kind` went back to null.
  const shown = useRef<TutorKind>('explain');
  if (kind) shown.current = kind;
  const { height } = useWindowDimensions();

  useEffect(() => {
    if (!kind) return;
    let live = true;
    setState({ status: 'loading', slow: false });
    const slow = setTimeout(() => live && setState((s) => (s.status === 'loading' ? { status: 'loading', slow: true } : s)), SLOW_MS);
    askTutor(questionId, kind, choice).then(
      (text) => live && setState({ status: 'ready', text }),
      (e: unknown) => live && setState({ status: 'error', ...tutorError(e) }),
    );
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [questionId, kind, choice, attempt]);

  const title = LABEL[shown.current];
  return (
    <Sheet visible={kind !== null} onClose={onClose} testID="tutor-sheet" label={title}>
      <View className="gap-3">
        <View className="flex-row items-center gap-2">
          <View className="h-9 w-9 items-center justify-center rounded-full bg-honey-100">
            <Icon name="sparkle" size={20} color="#DB9D00" />
          </View>
          <Txt accessibilityRole="header" className="flex-1 text-xl font-bold text-navy-900">
            {title}
          </Txt>
          <IconButton testID="tutor-close" accessibilityLabel="ปิด" onPress={onClose}>
            <Icon name="close" color="#3C4460" />
          </IconButton>
        </View>

        <ScrollView style={{ maxHeight: Math.max(220, Math.round(height * 0.55)) }} accessibilityLiveRegion="polite">
          {state.status === 'loading' ? (
            <View testID="tutor-loading" className="items-center gap-3 py-6">
              <Bee mood="think" size={72} />
              <View className="flex-row items-center gap-2">
                <ActivityIndicator color="#14224A" />
                <Txt className="text-base text-ink-700">ผึ้งกำลังเรียบเรียงคำอธิบาย…</Txt>
              </View>
              {state.slow ? (
                <Txt className="text-center text-sm text-ink-500">ข้อนี้ยังไม่เคยมีใครถาม อาจใช้เวลาราวครึ่งนาที</Txt>
              ) : null}
            </View>
          ) : state.status === 'error' ? (
            <View testID="tutor-error" className="items-center gap-3 py-6">
              <Bee mood="think" size={64} />
              <Txt className="text-center text-base text-ink-700">{state.message}</Txt>
              {state.retry ? (
                <Button testID="tutor-retry" variant="ghost" label="ลองอีกครั้ง" onPress={() => setAttempt((n) => n + 1)} />
              ) : null}
            </View>
          ) : (
            <TutorText text={state.text} testID="tutor-text" />
          )}
        </ScrollView>

        {state.status === 'ready' ? (
          <View className="flex-row items-center gap-2 border-t border-ink-100 pt-3">
            <Icon name="info" size={16} color="#687089" />
            <Txt testID="tutor-disclaimer" className="flex-1 text-xs text-ink-500">
              คำอธิบายโดย AI อาจมีข้อผิดพลาด
            </Txt>
            <Pressable
              testID="tutor-report"
              accessibilityRole="button"
              accessibilityLabel="รายงานคำอธิบายนี้"
              onPress={() => kind && onReport(kind)}
              hitSlop={8}
              className="min-h-11 flex-row items-center gap-1 rounded-full px-2 active:bg-navy-50"
            >
              <Icon name="flag" size={14} color="#3C4460" />
              <Txt className="text-xs font-bold text-navy-700 underline">รายงาน</Txt>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

/** A tutor text as paragraphs, numbered steps and bullets, with **key terms** highlighted. */
export function TutorText({ text, testID }: { text: string; testID?: string }) {
  return (
    <View testID={testID} className="gap-2.5 pb-1">
      {parseTutorText(text).map((b, i) =>
        b.type === 'paragraph' ? (
          <RichTxt key={i} text={b.text} className="text-base text-ink-900" />
        ) : (
          <View key={i} className="flex-row items-start gap-2">
            {b.type === 'step' ? (
              <View className="mt-0.5 h-6 min-w-6 items-center justify-center rounded-full bg-navy-50 px-1">
                <Txt className="text-xs font-bold text-navy-700">{b.marker.replace('.', '')}</Txt>
              </View>
            ) : (
              <Txt className="w-6 text-center text-base text-honey-700">•</Txt>
            )}
            <View className="flex-1">
              <RichTxt text={b.text} className="text-base text-ink-900" />
            </View>
          </View>
        ),
      )}
    </View>
  );
}
