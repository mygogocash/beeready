import { KRU_CATALOG, SUGGESTED_MINUTES_PER_QUESTION, kruPart, kruSet, kruSubject, parseMinutes, timerPlan } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Highlight, TimerRow, ErrorState, StickyNote, Text, TextLink } from '@/components/bee';

import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { errorMessage, kruApi, trialEnded } from '@/lib/kru-api';
import { useKruMe } from '@/lib/kru-hooks';

/**
 * Practice intro: what the set covers, the learner's affirmation (sticky note), and the T3 timer row
 * (switch, "จับเวลา", typed minutes). A full set shows its fixed time, locked.
 */
export default function SetIntro() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const set = kruSet(KRU_CATALOG, id ?? '');
  const me = useKruMe();
  const plan = set ? timerPlan(set) : null;
  const [timerOn, setTimerOn] = useState(true);
  const [minutesText, setMinutesText] = useState(plan?.mode === 'adjustable' ? String(plan.suggestedMinutes) : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const discardTarget = useRef<string | null>(null);
  const restartUnsure = useRef(false);

  if (!set || !plan) return <KruPage><ErrorState message="ไม่พบชุดฝึกนี้" /></KruPage>;
  const part = kruPart(KRU_CATALOG, set.partId)!;
  const subject = set.subjectId ? kruSubject(KRU_CATALOG, set.subjectId) : undefined;
  const topics = (subject ? subject.topics : part.subjects.flatMap((s) => s.topics)).filter((t) => set.kind === 'full' || set.topicIds.includes(t.id));
  const minutes = parseMinutes(minutesText);
  const notebook = me?.profile?.notebook;

  const start = async (restart = false) => {
    // Restart drops a try: only once the page knows whose account it shows, and only that one's.
    const owner = me?.user.id;
    if (restart && !owner) return;
    setBusy(restart ? 'restart' : 'start');
    setError(null);
    try {
      // An unfinished try of this set comes back as `resumed` and continues where it stopped.
      // "เริ่มใหม่" then drops exactly that try (a newer one, from another tab, is kept).
      // The try to drop is found once: a retry after a lost answer sends the same one again, never
      // a newer try that another tab may have started or resumed meanwhile.
      // If the lookup itself got no answer, what it found (or made) is unknown: the retry opens the
      // try it finds instead of dropping it, since it may be a newer one in use in another tab.
      let open;
      if (restart && discardTarget.current) open = await kruApi.startSet(set.id, { timerOn, minutes, discardId: discardTarget.current }, owner);
      else {
        const unsure = restartUnsure.current;
        restartUnsure.current = restart;
        open = await kruApi.startSet(set.id, { timerOn, minutes }, restart ? owner : undefined);
        restartUnsure.current = false;
        if (restart && open.resumed && !unsure) {
          discardTarget.current = open.attemptId;
          open = await kruApi.startSet(set.id, { timerOn, minutes, discardId: open.attemptId }, owner);
        }
      }
      discardTarget.current = null;
      router.push(`/kru/attempt?id=${open.attemptId}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  if (trialEnded(error)) return <KruPage><TrialGate /></KruPage>;

  return (
    <KruPage testID="kru-set-intro">
      <BackLink href={`/kru/part?id=${set.partId}`} label={`กลับ ${part.title}`} />
      <View className="flex-row flex-wrap items-start gap-10">
        <View className="min-w-full sm:min-w-[300px] flex-[1.4] gap-4">
          <Highlight size="small">
            {part.title} · {set.kind === 'full' ? 'สอบชุดเต็ม' : subject?.title}
          </Highlight>
          <Text variant="h1">{set.title}</Text>
          <Text>
            {set.kind === 'full'
              ? `เหมือนสอบจริงทั้งชุด ทั้ง ${part.subjects.map((s) => s.shortTitle).join(', ')} เวลาเดินตามจริงและหยุดไม่ได้ ผ่านเมื่อได้ ${KRU_CATALOG.passPct}% ขึ้นไป`
              : 'ชุดฝึกสั้น ๆ ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลยทีเดียวตอนจบ'}
          </Text>
          <View className="mt-2 border-t border-cocoa-900">
            {(set.kind === 'full'
              ? [
                  ['คะแนนเต็ม', `${part.fullMarks} คะแนน`],
                  ['วิชา', part.subjects.map((s) => `${s.shortTitle} ${s.fullMarks}`).join(' · ')],
                  ['เกณฑ์ผ่าน', `${KRU_CATALOG.passPct}% ของทั้งภาค`],
                  ['จำนวนข้อ', `${set.questionCount} ข้อ (ชุดตัวอย่าง)`],
                  ['เฉลย', 'ดูได้หลังส่งคำตอบครบทั้งชุด'],
                ]
              : [
                  ['จำนวนข้อ', `${set.questionCount} ข้อ`],
                  ['หัวข้อ', topics.map((t) => t.title).join(' · ')],
                  ['เฉลย', 'ดูได้หลังส่งคำตอบครบทั้งชุด'],
                ]
            ).map(([k, v]) => (
              <View key={k} className="flex-row gap-4 border-b border-cocoa-900 py-3.5">
                <Text weight="medium" className="w-28">
                  {k}
                </Text>
                <Text className="flex-1">{v}</Text>
              </View>
            ))}
          </View>
        </View>
        <View className="min-w-full sm:min-w-[260px] flex-1 items-center pt-8">
          <StickyNote testID="sticky-note">
            <Text variant="small">คำกำลังใจของ{me?.profile?.nickname ?? 'คุณ'}</Text>
            <Text variant="h3" weight="bold">
              {notebook?.affirmation || 'ทุกข้อที่ฝึกวันนี้ คือคะแนนในวันสอบ'}
            </Text>
            {notebook?.goal ? <Text variant="small">เป้าหมาย: {notebook.goal}</Text> : null}
          </StickyNote>
        </View>
      </View>

      <TimerRow
        mode={plan.mode}
        on={timerOn}
        onToggle={setTimerOn}
        minutes={plan.mode === 'locked' ? String(plan.minutes) : minutesText}
        onMinutes={setMinutesText}
        invalid={minutes === null}
        lockedNote={plan.mode === 'locked' ? `เวลาเท่าสอบจริง ปรับไม่ได้${plan.confirmed ? '' : ' · ตัวเลขสมมติ ใส่ตามประกาศสอบจริง'}` : undefined}
        hint={
          plan.mode === 'adjustable' ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text variant="caption" tone="muted">
                แนะนำ {plan.suggestedMinutes} นาที ({SUGGESTED_MINUTES_PER_QUESTION} นาทีต่อข้อ)
              </Text>
              {minutesText !== String(plan.suggestedMinutes) ? <TextLink size="caption" label="ใช้เวลาแนะนำ" onPress={() => setMinutesText(String(plan.suggestedMinutes))} /> : null}
            </View>
          ) : undefined
        }
        action={<Button label="เริ่มทำ" onPress={() => start(false)} busy={busy === 'start'} disabled={timerOn && plan.mode === 'adjustable' && minutes === null} testID="set-start" />}
      />
      {error ? (
        <Text tone="danger" testID="set-error">
          {errorMessage(error, 'เริ่มไม่สำเร็จ ลองอีกครั้ง')}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" label="เริ่มใหม่ (ทิ้งชุดที่ทำค้าง)" onPress={() => start(true)} busy={busy === 'restart'} disabled={!me?.user.id} />
        <Text variant="caption" tone="muted">
          ถ้ามีชุดนี้ที่ทำค้างไว้ "เริ่มทำ" จะพาไปทำต่อจากเดิม
        </Text>
      </View>
    </KruPage>
  );
}
