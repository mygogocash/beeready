import {
  REPEAT_HORIZON_DAYS,
  type CalendarMark,
  type DayMark,
  MARK_TYPES,
  MARK_TYPE_TEXT,
  type KruCalendarResponse,
  type MarkInput,
  type MarkType,
  REPEATS,
  REPEAT_TEXT,
  type Repeat,
  expandMarks,
  formatThaiDate,
  markLabel,
  monthGrid,
  upcoming,
} from '@beeready/shared';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, ChoiceChips, CircleButton, DayCell, Highlight, MarkSwatch, Popup, Text, TextField } from '@/components/bee';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrors, formError, kruApi, newClientId } from '@/lib/kru-api';
import { getKruMe, useKruCatalog } from '@/lib/kru-hooks';

import { NoticeAsk, shouldAskPush } from './notice-ask';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

/** The "+ สมัครสอบ" style quick-add buttons, coloured like their marks. */
const ADD_STYLE: Record<MarkType, string> = {
  apply: 'bg-hive-500 border-cocoa-900',
  exam: 'bg-cocoa-900 border-cocoa-900',
  study: 'bg-hive-100 border-cocoa-900',
  practice: 'bg-white border-cocoa-900',
  todo: 'bg-white border-cocoa-900',
};

function Dot({ mark }: { mark: CalendarMark }) {
  return <MarkSwatch kind={mark.type} plan={mark.source === 'plan'} size={7} round />;
}

export function CalendarBlock({ data, onChanged }: { data: KruCalendarResponse; onChanged: () => void }) {
  const [y0, m0] = data.today.split('-').map(Number) as [number, number];
  const { catalog } = useKruCatalog();
  const [ym, setYm] = useState({ y: y0, m: m0 });
  const [selected, setSelected] = useState(data.today);
  const [editing, setEditing] = useState<{ mark?: CalendarMark; input: Partial<MarkInput> } | null>(null);
  // Push is offered once a study time is saved (phone app only, while iOS can still ask).
  const [askAt, setAskAt] = useState<string | null | undefined>(undefined);

  const weeks = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const first = weeks.flat().find(Boolean)!;
  const last = [...weeks.flat()].reverse().find(Boolean)!;
  const byDay = useMemo(() => {
    const map = new Map<string, DayMark[]>();
    for (const m of expandMarks(data.marks, first, last)) map.set(m.on, [...(map.get(m.on) ?? []), m]);
    return map;
  }, [data.marks, first, last]);
  const dayMarks = useMemo(() => expandMarks(data.marks, selected, selected), [data.marks, selected]);
  const next = useMemo(() => upcoming(data.marks, data.today, 5), [data.marks, data.today]);
  const shift = (d: number) => setYm(({ y, m }) => (m + d < 1 ? { y: y - 1, m: 12 } : m + d > 12 ? { y: y + 1, m: 1 } : { y, m: m + d }));

  return (
    <View testID="calendar" className="mt-10 flex-col gap-8 rounded-[32px] bg-hive-200 p-4 md:mt-[70px] md:gap-10 md:rounded-[45px] md:p-[60px] lg:flex-row lg:flex-wrap">
      {/* Phones and tablets stack (no 100% min-width: the iPhone app let it run past the cream box, L 2026-12-21). */}
      <View className="gap-3 rounded-[20px] border-[1.5px] border-cocoa-900 bg-white p-4 md:p-6 lg:min-w-[300px] lg:flex-[1.6]">
        <View className="flex-row items-center justify-between">
          <Text variant="h3">
            {THAI_MONTHS[ym.m - 1]} {ym.y + 543}
          </Text>
          <View className="flex-row gap-2">
            <View style={{ transform: [{ scaleX: -1 }] }}>
              <CircleButton icon="right" size={44} accessibilityLabel="เดือนก่อน" onPress={() => shift(-1)} />
            </View>
            <CircleButton icon="right" size={44} accessibilityLabel="เดือนถัดไป" onPress={() => shift(1)} />
          </View>
        </View>
        <View className="flex-row">
          {DOW.map((d) => (
            <Text key={d} variant="caption" tone="muted" className="flex-1 text-center">
              {d}
            </Text>
          ))}
        </View>
        {/* Apple-style weeks: a hairline above each row, no gaps, no boxes. */}
        <View>
        {weeks.map((w, i) => (
          <View key={i} className="flex-row border-t border-cocoa-200">
            {w.map((day, j) =>
              day ? (
                <DayCell key={j} day={Number(day.slice(8))} label={formatThaiDate(day)} selected={day === selected} today={day === data.today} onPress={() => setSelected(day)}>
                  {(byDay.get(day) ?? []).slice(0, 3).map((m) => (
                    <Dot key={`${m.id}-${m.on}`} mark={m} />
                  ))}
                </DayCell>
              ) : (
                <View key={j} className="h-[56px] min-w-0 flex-1 basis-0" />
              ),
            )}
          </View>
        ))}
        </View>
        <View className="mt-1 flex-row flex-wrap items-center gap-x-4 gap-y-1">
          {MARK_TYPES.map((t) => (
            <View key={t} className="flex-row items-center gap-1.5">
              <MarkSwatch kind={t} size={11} />
              <Text variant="caption">{MARK_TYPE_TEXT[t]}</Text>
            </View>
          ))}
          {data.marks.some((m) => m.source === 'plan') ? (
            <View className="flex-row items-center gap-1.5" testID="legend-plan">
              <MarkSwatch kind="study" plan size={11} />
              <Text variant="caption">แผนแนะนำ</Text>
            </View>
          ) : null}
        </View>
        <View testID="selected-day" className="gap-1 border-t border-cocoa-200 pt-3">
          <Text variant="small" weight="bold">
            {formatThaiDate(selected)}
          </Text>
          {dayMarks.length === 0 ? (
            <Text variant="small" tone="muted">
              ยังไม่มีรายการ
            </Text>
          ) : null}
          {dayMarks.map((m) => (
            <Pressable
              key={`${m.id}-${m.on}`}
              disabled={m.source !== 'user'}
              accessibilityRole={m.source === 'user' ? 'button' : undefined}
              onPress={() => setEditing({ mark: m, input: { ...m } })}
              className="min-h-[44px] flex-row items-center gap-2"
            >
              <Dot mark={m} />
              <Text variant="small" className="flex-1">
                {(() => {
                  const lbl = markLabel(m, catalog);
                  const suffix =
                    m.source === 'plan'
                      ? ' (แผนแนะนำ)'
                      : m.source === 'official' && !data.officialConfirmed && !lbl.includes('(รอประกาศ)')
                        ? ' (รอประกาศ)'
                        : '';
                  return `${m.time ? `${m.time} · ` : ''}${lbl}${suffix}`;
                })()}
              </Text>
              {m.source === 'user' ? (
                <Text variant="caption" className="underline">
                  แก้ไข
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
        <View className="flex-row flex-wrap gap-2">
          {MARK_TYPES.map((t) => (
            <Pressable
              key={t}
              accessibilityRole="button"
              onPress={() => setEditing({ input: { day: selected, type: t, repeat: 'none' } })}
              className={`min-h-[40px] justify-center rounded-[12px] border-[1.5px] px-3.5 ${ADD_STYLE[t]}`}
            >
              <Text variant="small" tone={t === 'exam' ? 'white' : 'ink'}>
                + {MARK_TYPE_TEXT[t]}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View className="gap-4 lg:min-w-[240px] lg:flex-1">
        <Highlight size="small">นับถอยหลังวันสอบ</Highlight>
        {data.countdown ? (
          <View testID="countdown" className="gap-1">
            <Text variant="num">{data.countdown.days} วัน</Text>
            <Text variant="small">สอบวันที่ {formatThaiDate(data.countdown.day)}</Text>
            {/* An exam date still waiting for the official announcement says so, as the list rows do. */}
            {data.countdown.note ? (
              <Text variant="small" tone="muted" testID="countdown-note">
                {data.countdown.note}
              </Text>
            ) : null}
          </View>
        ) : (
          <Text tone="muted">ยังไม่มีวันสอบ</Text>
        )}
        <Highlight size="small" className="mt-4">
          ที่กำลังจะมาถึง
        </Highlight>
        <View className="border-t border-cocoa-900">
          {next.map((m) => (
            <View key={`${m.id}-${m.on}`} className="flex-row gap-4 border-b border-cocoa-900 py-3">
              <Text variant="small" weight="medium" className="w-16">
                {formatThaiDate(m.on).split(' ').slice(0, 2).join(' ')}
              </Text>
              <Text variant="small" className="flex-1">
                {markLabel(m, catalog)}
              </Text>
            </View>
          ))}
        </View>
      </View>
      {editing ? (
        <MarkPopup
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            if (saved?.type === 'study' && saved.time)
              void shouldAskPush().then((ask) => {
                if (ask) setAskAt(saved.time ?? null);
              });
            // Closes only this popup: if it was closed during the save and another opened, that
            // one stays with its draft. The change shows either way.
            const mine = editing;
            setEditing((cur) => (cur === mine ? null : cur));
            onChanged();
          }}
        />
      ) : null}
      {askAt !== undefined ? <NoticeAsk studyAt={askAt} onClose={() => setAskAt(undefined)} /> : null}
    </View>
  );
}

/** "เพิ่มในปฏิทิน": date; type; one field by type; time + repeat. */
function MarkPopup({ initial, onClose, onSaved }: { initial: { mark?: CalendarMark; input: Partial<MarkInput> }; onClose: () => void; onSaved: (saved?: Partial<MarkInput>) => void }) {
  const [v, setV] = useState<Partial<MarkInput>>(initial.input);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The learner this popup belongs to, fixed when it opens. Opened before the learner loaded, it
  // saves nothing (it can't tell whose calendar it is): close it and open it again.
  const [owner] = useState(() => getKruMe()?.user.id ?? null);
  const ownerNow = () => owner;
  // One id for the mark this popup adds, kept across retries of Save (a new popup, a new mark).
  const [clientId] = useState(newClientId);
  const noOwner = { form: 'ยังโหลดข้อมูลบัญชีไม่เสร็จ ปิดหน้าต่างนี้แล้วเปิดใหม่อีกครั้ง' };
  // Fixed while Save is on its way: an edit then would be lost when the save closes the popup.
  const set = (p: Partial<MarkInput>) => {
    if (!busy) setV((o) => ({ ...o, ...p }));
  };
  const { catalog } = useKruCatalog();
  const { lessons, lessonTitleById, setIds, setTitleById } = useMemo(() => {
    const readyLessons = catalog.lessons.filter((l) => l.ready);
    const lMap = new Map(readyLessons.map((l) => [l.id, l.title]));
    const sIds = catalog.sets.map((s) => s.id);
    const sMap = new Map(catalog.sets.map((s) => [s.id, s.title]));
    return { lessons: readyLessons.map((l) => l.id), lessonTitleById: lMap, setIds: sIds, setTitleById: sMap };
  }, [catalog.lessons, catalog.sets]);
  const save = async () => {
    const who = ownerNow();
    if (!who) return setErrors(noOwner);
    setBusy(true);
    try {
      const body = { ...v, repeat: (v.repeat ?? 'none') as Repeat } as MarkInput;
      if (initial.mark) await kruApi.updateMark(initial.mark.id, body, who);
      else {
        const { mark } = await kruApi.addMark(body, who, clientId);
        // A retry of an add that had committed (its answer was lost) gets the stored mark back, as
        // first sent: apply what the form says now before closing.
        const norm = (val: unknown) => (typeof val === 'string' ? val.trim() || null : (val ?? null));
        const differs = Object.keys(body).some((k) => {
          const a = (mark as unknown as Record<string, unknown>)[k];
          const b = (body as unknown as Record<string, unknown>)[k];
          return JSON.stringify(k === 'note' ? norm(a) : (a ?? null)) !== JSON.stringify(k === 'note' ? norm(b) : (b ?? null));
        });
        if (differs) await kruApi.updateMark(mark.id, body, who);
      }
      onSaved(body);
    } catch (e) {
      setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!initial.mark) return;
    const who = ownerNow();
    if (!who) return setErrors(noOwner);
    setBusy(true);
    try {
      await kruApi.deleteMark(initial.mark.id, who);
      onSaved();
    } catch (e) {
      // Already gone (another tab): the calendar just needs to reload.
      if (e instanceof ApiError && e.code === 'not_found') onSaved();
      else setErrors({ form: errorMessage(e, 'ลบไม่สำเร็จ ลองอีกครั้ง') });
    } finally {
      setBusy(false);
    }
  };
  // A repeating mark is one series: its date is the first day, and saving or deleting changes every
  // day it shows on. Said so, so a learner deleting one day knows the whole series goes.
  const series = !!initial.mark && (initial.mark.repeat ?? 'none') !== 'none';
  return (
    <Popup visible onClose={onClose} title={initial.mark ? (series ? 'แก้ไขรายการที่ทำซ้ำ (ทุกวันในชุด)' : 'แก้ไขในปฏิทิน') : 'เพิ่มในปฏิทิน'} testID="mark-popup">
      {series ? (
        <Text variant="small" tone="muted" testID="mark-series-note">
          รายการนี้ทำซ้ำ การบันทึกหรือลบจะมีผลกับทุกวันที่รายการนี้แสดง
        </Text>
      ) : null}
      <TextField label={series ? 'วันเริ่มทำซ้ำ (ปปปป-ดด-วว)' : 'วันที่ (ปปปป-ดด-วว)'} value={v.day ?? ''} onChange={(day) => set({ day })} error={errors.day} />
      <View className="gap-2">
        <Text variant="small" weight="medium">
          ประเภท
        </Text>
        <ChoiceChips groupLabel="ประเภท" options={MARK_TYPES} value={v.type} label={(t) => MARK_TYPE_TEXT[t]} swatch={(t) => <MarkSwatch kind={t} size={11} />} onChange={(type) => (type === v.type ? undefined : set({ type, lessonId: undefined, setId: undefined, note: undefined }))} />
      </View>
      {v.type === 'study' ? (
        <View className="gap-2">
          <Text variant="small" weight="medium">
            บทเรียน
          </Text>
          <ChoiceChips groupLabel="บทเรียน" options={lessons} value={v.lessonId} label={(id) => lessonTitleById.get(id) ?? id} onChange={(lessonId) => set({ lessonId })} />
          {errors.lessonId ? <Text variant="small" tone="danger">{errors.lessonId}</Text> : null}
        </View>
      ) : v.type === 'practice' ? (
        <View className="gap-2">
          <Text variant="small" weight="medium">
            ชุดฝึก
          </Text>
          <ChoiceChips groupLabel="ชุดฝึก" options={setIds} value={v.setId} label={(id) => setTitleById.get(id) ?? id} onChange={(setId) => set({ setId })} />
          {errors.setId ? <Text variant="small" tone="danger">{errors.setId}</Text> : null}
        </View>
      ) : (
        <TextField label="รายละเอียด (ไม่บังคับ)" value={v.note ?? ''} onChange={(note) => set({ note })} placeholder="เช่น ทบทวน English ชุดที่ 3" error={errors.note} />
      )}
      <View className="flex-row flex-wrap gap-4">
        <TextField label="เวลา (ไม่บังคับ)" value={v.time ?? ''} onChange={(time) => set({ time: time || undefined })} placeholder="19:00" error={errors.time} className="w-32" />
        <View className="min-w-full sm:min-w-[220px] flex-1 gap-2">
          <Text variant="small" weight="medium">
            ทำซ้ำ
          </Text>
          {/* No repeat: no end date either (one kept from before would only block the save). */}
          <ChoiceChips groupLabel="ทำซ้ำ" options={REPEATS} value={v.repeat ?? 'none'} label={(r) => REPEAT_TEXT[r]} onChange={(repeat) => set(repeat === 'none' ? { repeat, until: undefined } : { repeat })} />
        </View>
      </View>
      {(v.repeat ?? 'none') !== 'none' || v.until ? (
        <TextField
          label="ทำซ้ำถึงวันที่ (ไม่บังคับ, ปปปป-ดด-วว)"
          value={v.until ?? ''}
          onChange={(until) => set({ until: until || undefined })}
          placeholder="ปปปป-ดด-วว"
          hint={`ว่างไว้ = ทำซ้ำ ${REPEAT_HORIZON_DAYS} วันนับจากวันเริ่ม ใส่วันที่ถ้าต้องการนานกว่านั้น`}
          error={errors.until}
        />
      ) : null}
      {errors.form ? <Text variant="small" tone="danger">{errors.form}</Text> : null}
      <View className="flex-row flex-wrap justify-end gap-2">
        {initial.mark ? <Button variant="danger" label={series ? 'ลบทั้งชุด' : 'ลบ'} onPress={remove} disabled={busy} /> : null}
        <Button variant="outline" label="ยกเลิก" onPress={onClose} />
        <Button label={series ? 'บันทึกทั้งชุด' : 'บันทึก'} onPress={save} busy={busy} testID="mark-save" />
      </View>
    </Popup>
  );
}
