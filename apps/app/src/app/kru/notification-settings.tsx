import { type NoticePrefs, normaliseTime } from '@beeready/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, TextInput, View } from 'react-native';

import { BackButton, Card, ErrorState, Highlight, Loading, Switch, Text } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { KruPage } from '@/components/kru/page';
import { errorMessage, kruApi, type NoticeSettings } from '@/lib/kru-api';
import { useKruMe } from '@/lib/kru-hooks';
import { showToast } from '@/lib/kru-toast';
import { enablePush, pushPermission, pushSupported } from '@/lib/push';

/**
 * ตั้งค่าการแจ้งเตือน (L, 2026-12-21, canvas "3 แจ้งเตือน" frame ④): the study reminder and its
 * time, which kinds to get, the channels, and quiet hours. Every change saves at once. Slip and
 * payment notices cannot be switched off. LINE shows only for a LINE sign-in, email only for a real
 * address; phone push only in the phone app.
 */
export default function NotificationSettingsPage() {
  useKruMe();
  const [data, setData] = useState<NoticeSettings | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [push, setPush] = useState<'granted' | 'denied' | 'undetermined'>('denied');
  const load = () => {
    setError(null);
    kruApi
      .noticePrefs()
      .then(setData)
      .catch((e: unknown) => setError(e));
  };
  useEffect(() => {
    load();
    if (pushSupported) void pushPermission().then(setPush);
  }, []);

  // Quick taps: each change is applied on screen at once and sent one after another, so the server
  // never merges two at the same time (the later one used to overwrite the earlier), and an older
  // answer never replaces what is on screen while newer changes are still on their way.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inFlight = useRef(0);
  const save = (patch: Partial<NoticePrefs>) => {
    setData((d) => (d ? { ...d, prefs: { ...d.prefs, ...patch } } : d));
    inFlight.current += 1;
    queue.current = queue.current.then(() =>
      kruApi
        .saveNoticePrefs(patch)
        .then((fresh) => {
          inFlight.current -= 1;
          if (inFlight.current === 0) setData(fresh);
        })
        .catch((e: unknown) => {
          inFlight.current -= 1;
          showToast(errorMessage(e, 'บันทึกไม่สำเร็จ ลองอีกครั้ง'), 'error');
          if (inFlight.current === 0) load();
        }),
    );
  };
  const togglePush = async (on: boolean) => {
    if (on && pushSupported && push !== 'granted') {
      const ok = await enablePush().catch(() => false);
      setPush(ok ? 'granted' : await pushPermission());
      if (!ok) {
        showToast('เปิดการแจ้งเตือนของ BeeReady ได้ที่ การตั้งค่า ของเครื่อง', 'info');
        return;
      }
    }
    save({ push: on });
  };

  return (
    <KruPage testID="kru-notification-settings">
      <BackButton href="/kru/notifications" label="การแจ้งเตือน" />
      <Text variant="h1">ตั้งค่าการแจ้งเตือน</Text>
      {!data && !error ? <Loading /> : null}
      {!data && error ? <ErrorState message={errorMessage(error, 'โหลดการตั้งค่าไม่สำเร็จ')} onRetry={load} /> : null}
      {data ? (
        <>
          <Section tag="เตือนเรียน">
            <Row first>
              <Switch value={data.prefs.study} onChange={(v) => save({ study: v })} accessibilityLabel="เตือนเรียนทุกวัน" testID="pref-study" />
              <Label title="เตือนเรียนทุกวัน" sub="ตามแผนในปฏิทิน วันละครั้ง" />
              <TimeBox value={data.prefs.studyAt} onSave={(t) => save({ studyAt: t })} label="เวลาเตือนเรียน" testID="pref-study-at" />
            </Row>
          </Section>

          <Section tag="เรื่องที่แจ้ง">
            <Row first>
              <Label title="วันรับสมัครและวันสอบ" sub="ก่อน 7 วัน และ 1 วัน" />
              <Switch value={data.prefs.dates} onChange={(v) => save({ dates: v })} accessibilityLabel="วันรับสมัครและวันสอบ" testID="pref-dates" />
            </Row>
            <Row>
              <Label title="ทดลองฟรีใกล้หมด" sub="ก่อน 3 วัน และวันสุดท้าย" />
              <Switch value={data.prefs.trial} onChange={(v) => save({ trial: v })} accessibilityLabel="ทดลองฟรีใกล้หมด" testID="pref-trial" />
            </Row>
            <Row>
              <Label title="ข้อความจากทีม BeeReady" sub="เช่น เพิ่มวันใช้งานให้" />
              <Switch value={data.prefs.team} onChange={(v) => save({ team: v })} accessibilityLabel="ข้อความจากทีม BeeReady" testID="pref-team" />
            </Row>
            <Row>
              <Label title="ชวนกลับมาฝึก" sub="เมื่อไม่ได้ฝึก 3 วัน" />
              <Switch value={data.prefs.nudge} onChange={(v) => save({ nudge: v })} accessibilityLabel="ชวนกลับมาฝึก" testID="pref-nudge" />
            </Row>
            <Row>
              <Label title="สลิปและการชำระเงิน" sub="ผลตรวจสลิป และใบเสร็จ" />
              <View testID="pref-slip-locked" className="flex-row items-center gap-1 rounded-full bg-hive-200 px-2.5 py-1">
                <Icon name="lock" size={14} color="#2B1A10" />
                <Text variant="caption" weight="bold">
                  แจ้งเสมอ
                </Text>
              </View>
            </Row>
          </Section>

          <Section tag="ช่องทาง">
            {pushSupported ? (
              <Row first>
                <Label title="แจ้งเตือนบนมือถือ" sub={push === 'denied' ? 'ปิดอยู่ในการตั้งค่าของเครื่อง' : `แอป BeeReady บน ${Platform.OS === 'ios' ? 'iPhone' : 'มือถือ'}`} />
                <Switch value={data.prefs.push && push === 'granted'} onChange={(v) => void togglePush(v)} accessibilityLabel="แจ้งเตือนบนมือถือ" testID="pref-push" />
              </Row>
            ) : null}
            {data.has.line ? (
              <Row first={!pushSupported}>
                <Label title="LINE BeeReady" sub="เพิ่มเพื่อน LINE BeeReady เพื่อรับข้อความ" />
                <Switch value={data.prefs.line} onChange={(v) => save({ line: v })} accessibilityLabel="LINE BeeReady" testID="pref-line" />
              </Row>
            ) : null}
            {data.has.email ? (
              <Row first={!pushSupported && !data.has.line}>
                <Label title="อีเมล" sub="ทดลองฟรี สลิป และข้อความจากทีม" />
                <Switch value={data.prefs.email} onChange={(v) => save({ email: v })} accessibilityLabel="อีเมล" testID="pref-email" />
              </Row>
            ) : null}
            {!pushSupported && !data.has.line && !data.has.email ? (
              <Row first>
                <Label title="ในแอปเท่านั้น" sub="ดูได้ที่ การแจ้งเตือน" />
              </Row>
            ) : null}
          </Section>

          <Section tag="ช่วงงดแจ้งเตือน">
            <Row first>
              <Switch value={data.prefs.quiet} onChange={(v) => save({ quiet: v })} accessibilityLabel="ช่วงงดแจ้งเตือน" testID="pref-quiet" />
              <TimeBox value={data.prefs.quietFrom} onSave={(t) => save({ quietFrom: t })} label="เริ่มงดแจ้งเตือน" testID="pref-quiet-from" />
              <Text variant="body">ถึง</Text>
              <TimeBox value={data.prefs.quietTo} onSave={(t) => save({ quietTo: t })} label="หยุดงดแจ้งเตือน" testID="pref-quiet-to" />
            </Row>
          </Section>
          <Text variant="caption" tone="muted" className="text-center">
            เปลี่ยนแล้วบันทึกให้ทันที
          </Text>
        </>
      ) : null}
    </KruPage>
  );
}

function Section({ tag, children }: { tag: string; children: ReactNode }) {
  return (
    <Card tone="white" size="box" className="gap-2 px-4 py-4">
      <Highlight size="caption">{tag}</Highlight>
      <View>{children}</View>
    </Card>
  );
}

function Row({ first, children }: { first?: boolean; children: ReactNode }) {
  return <View className={`min-h-[56px] flex-row items-center gap-3 py-2 ${first ? '' : 'border-t border-[#EADFD3]'}`}>{children}</View>;
}

function Label({ title, sub }: { title: string; sub: string }) {
  return (
    <View className="min-w-0 flex-1">
      <Text variant="body" weight="medium">
        {title}
      </Text>
      <Text variant="caption" tone="muted">
        {sub}
      </Text>
    </View>
  );
}

/** "19:30": typed freely, saved when the box is left (Enter on the web); a bad time goes back. */
function TimeBox({ value, onSave, label, testID }: { value: string; onSave: (t: string) => void; label: string; testID?: string }) {
  const [text, setText] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value);
    }
  }, [value]);
  const commit = () => {
    const t = normaliseTime(text);
    if (!t) {
      setText(value);
      return;
    }
    setText(t);
    if (t !== value) onSave(t);
  };
  return (
    <TextInput
      testID={testID}
      value={text}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      keyboardType="numbers-and-punctuation"
      maxLength={5}
      accessibilityLabel={label}
      style={{ width: 76, flexShrink: 0 }}
      className="h-[44px] rounded-[12px] border-[1.5px] border-cocoa-900 bg-white text-center font-head text-[16px] text-cocoa-ink"
    />
  );
}
