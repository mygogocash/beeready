import {
  type CalendarMark,
  type DayMark,
  KRU_CATALOG,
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
import { Pressable, TextInput, View } from 'react-native';

import { Button, Sheet, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { getKruMe } from '@/lib/kru-hooks';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

/** One colour class per mark type (placeholder colours; the style pass maps them). */
const TYPE_DOT: Record<MarkType, string> = {
  apply: 'bg-ok-500',
  exam: 'bg-navy-900',
  study: 'bg-honey-400',
  practice: 'bg-ink-500',
  todo: 'border border-ink-500 bg-white',
};

function Dot({ mark }: { mark: CalendarMark }) {
  return <View className={`h-2.5 w-2.5 rounded-full ${TYPE_DOT[mark.type]} ${mark.source === 'plan' ? 'border border-dashed border-ink-900' : ''}`} />;
}

export function CalendarBlock({ data, onChanged }: { data: KruCalendarResponse; onChanged: () => void }) {
  const [y0, m0] = data.today.split('-').map(Number) as [number, number];
  const [ym, setYm] = useState({ y: y0, m: m0 });
  const [selected, setSelected] = useState(data.today);
  const [editing, setEditing] = useState<{ mark?: CalendarMark; input: Partial<MarkInput> } | null>(null);

  const weeks = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const first = weeks.flat().find(Boolean)!;
  const last = [...weeks.flat()].reverse().find(Boolean)!;
  const byDay = useMemo(() => {
    const map = new Map<string, DayMark[]>();
    for (const m of expandMarks(data.marks, first, last)) map.set(m.on, [...(map.get(m.on) ?? []), m]);
    return map;
  }, [data.marks, first, last]);
  const dayMarks = expandMarks(data.marks, selected, selected);
  const next = upcoming(data.marks, data.today, 5);
  const shift = (d: number) => setYm(({ y, m }) => (m + d < 1 ? { y: y - 1, m: 12 } : m + d > 12 ? { y: y + 1, m: 1 } : { y, m: m + d }));

  return (
    <View testID="calendar" className="flex-row flex-wrap gap-8 rounded-[40px] bg-ink-100 p-6">
      <View className="min-w-[320px] flex-[2] gap-3 rounded-3xl border border-ink-900 bg-white p-4">
        <View className="flex-row items-center justify-between">
          <T className="text-xl font-bold">
            {THAI_MONTHS[ym.m - 1]} {ym.y + 543}
          </T>
          <View className="flex-row gap-2">
            <Button variant="ghost" label="‹" accessibilityLabel="เดือนก่อน" onPress={() => shift(-1)} />
            <Button variant="ghost" label="›" accessibilityLabel="เดือนถัดไป" onPress={() => shift(1)} />
          </View>
        </View>
        <View className="flex-row">
          {DOW.map((d) => (
            <T key={d} className="flex-1 text-center text-xs text-ink-500">
              {d}
            </T>
          ))}
        </View>
        {weeks.map((w, i) => (
          <View key={i} className="flex-row gap-1">
            {w.map((day, j) => (
              <Pressable
                key={j}
                disabled={!day}
                accessibilityLabel={day ? formatThaiDate(day) : undefined}
                onPress={() => day && setSelected(day)}
                className={`h-14 flex-1 rounded-lg p-1 ${day ? 'border border-ink-100' : ''} ${day === selected ? 'border-2 border-navy-900' : ''} ${day === data.today ? 'bg-honey-100' : ''}`}
              >
                {day ? (
                  <>
                    <T className="text-xs">{Number(day.slice(8))}</T>
                    <View className="flex-row flex-wrap gap-0.5">
                      {(byDay.get(day) ?? []).slice(0, 4).map((m) => (
                        <Dot key={`${m.id}-${m.on}`} mark={m} />
                      ))}
                    </View>
                  </>
                ) : null}
              </Pressable>
            ))}
          </View>
        ))}
        <View className="flex-row flex-wrap gap-3">
          {MARK_TYPES.map((t) => (
            <View key={t} className="flex-row items-center gap-1">
              <View className={`h-2.5 w-2.5 rounded-full ${TYPE_DOT[t]}`} />
              <T className="text-xs">{MARK_TYPE_TEXT[t]}</T>
            </View>
          ))}
          <T className="text-xs text-ink-500">ขอบประ = แผนแนะนำ</T>
        </View>
        <View testID="selected-day" className="gap-1 border-t border-ink-100 pt-2">
          <T className="text-sm font-bold">{formatThaiDate(selected)}</T>
          {dayMarks.length === 0 ? <T className="text-sm text-ink-500">ยังไม่มีรายการ</T> : null}
          {dayMarks.map((m) => (
            <Pressable
              key={`${m.id}-${m.on}`}
              disabled={m.source !== 'user'}
              accessibilityRole={m.source === 'user' ? 'button' : undefined}
              onPress={() => setEditing({ mark: m, input: { ...m } })}
              className="flex-row items-center gap-2"
            >
              <Dot mark={m} />
              <T className="text-sm">
                {m.time ? `${m.time} · ` : ''}
                {markLabel(m, KRU_CATALOG)}
                {m.source === 'plan' ? ' (แผนแนะนำ)' : m.source === 'official' && !data.officialConfirmed ? ' (รอประกาศ)' : ''}
                {m.source === 'user' ? '  แก้ไข' : ''}
              </T>
            </Pressable>
          ))}
        </View>
        <View className="flex-row flex-wrap gap-2">
          {MARK_TYPES.map((t) => (
            <Button key={t} variant="ghost" label={`+ ${MARK_TYPE_TEXT[t]}`} onPress={() => setEditing({ input: { day: selected, type: t, repeat: 'none' } })} />
          ))}
        </View>
      </View>
      <View className="min-w-[240px] flex-1 gap-4">
        <T className="self-start rounded bg-honey-200 px-2 text-sm font-bold">นับถอยหลังวันสอบ</T>
        {data.countdown ? (
          <View testID="countdown">
            <T className="text-5xl font-bold">{data.countdown.days} วัน</T>
            <T className="text-sm">สอบวันที่ {formatThaiDate(data.countdown.day)}</T>
          </View>
        ) : (
          <T className="text-ink-500">ยังไม่มีวันสอบ</T>
        )}
        <T className="self-start rounded bg-honey-200 px-2 text-sm font-bold">ที่กำลังจะมาถึง</T>
        {next.map((m) => (
          <View key={`${m.id}-${m.on}`} className="flex-row gap-3 border-b border-ink-300 pb-2">
            <T className="w-16 text-sm">{formatThaiDate(m.on).split(' ').slice(0, 2).join(' ')}</T>
            <T className="flex-1 text-sm">{markLabel(m, KRU_CATALOG)}</T>
          </View>
        ))}
      </View>
      {editing ? <MarkPopup initial={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), onChanged())} /> : null}
    </View>
  );
}

function ChipRow<V extends string>({ options, value, label, onChange }: { options: readonly V[]; value?: V; label: (v: V) => string; onChange: (v: V) => void }) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {options.map((o) => (
        <Pressable
          key={o}
          accessibilityRole="radio"
          accessibilityState={{ selected: o === value }}
          onPress={() => onChange(o)}
          className={`rounded-full border px-3 py-1 ${o === value ? 'border-navy-900 bg-navy-900' : 'border-ink-300'}`}
        >
          <T className={`text-sm ${o === value ? 'text-white' : ''}`}>{label(o)}</T>
        </Pressable>
      ))}
    </View>
  );
}

/** "เพิ่มในปฏิทิน": date; type; one field by type; time + repeat. */
function MarkPopup({ initial, onClose, onSaved }: { initial: { mark?: CalendarMark; input: Partial<MarkInput> }; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<Partial<MarkInput>>(initial.input);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The learner this popup belongs to, fixed when it opens. Opened before the learner loaded, it
  // saves nothing (it can't tell whose calendar it is): close it and open it again.
  const [owner] = useState(() => getKruMe()?.user.id ?? null);
  const ownerNow = () => owner;
  const noOwner = { form: 'ยังโหลดข้อมูลบัญชีไม่เสร็จ ปิดหน้าต่างนี้แล้วเปิดใหม่อีกครั้ง' };
  const set = (p: Partial<MarkInput>) => setV((o) => ({ ...o, ...p }));
  const lessons = KRU_CATALOG.lessons.filter((l) => l.ready);
  const save = async () => {
    const who = ownerNow();
    if (!who) return setErrors(noOwner);
    setBusy(true);
    try {
      const body = { ...v, repeat: (v.repeat ?? 'none') as Repeat } as MarkInput;
      if (initial.mark) await kruApi.updateMark(initial.mark.id, body, who);
      else await kruApi.addMark(body, who);
      onSaved();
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
  return (
    <Sheet visible onClose={onClose} kind="dialog" label="เพิ่มในปฏิทิน" testID="mark-popup">
      <View className="gap-4">
        <View className="flex-row items-center justify-between">
          <T className="text-xl font-bold">{initial.mark ? 'แก้ไขในปฏิทิน' : 'เพิ่มในปฏิทิน'}</T>
          <Button variant="plain" label="✕" accessibilityLabel="ปิด" onPress={onClose} />
        </View>
        <View className="gap-1">
          <T className="text-sm text-ink-500">วันที่ (ปปปป-ดด-วว)</T>
          <TextInput value={v.day ?? ''} onChangeText={(day) => set({ day })} className="rounded-xl border border-ink-300 px-3 py-2 font-thai" />
          {errors.day ? <T className="text-sm text-bad-500">{errors.day}</T> : null}
        </View>
        <View className="gap-1">
          <T className="text-sm text-ink-500">ประเภท</T>
          <ChipRow options={MARK_TYPES} value={v.type} label={(t) => MARK_TYPE_TEXT[t]} onChange={(type) => set({ type, lessonId: undefined, setId: undefined, note: undefined })} />
        </View>
        {v.type === 'study' ? (
          <View className="gap-1">
            <T className="text-sm text-ink-500">บทเรียน</T>
            <ChipRow options={lessons.map((l) => l.id)} value={v.lessonId} label={(id) => lessons.find((l) => l.id === id)!.title} onChange={(lessonId) => set({ lessonId })} />
            {errors.lessonId ? <T className="text-sm text-bad-500">{errors.lessonId}</T> : null}
          </View>
        ) : v.type === 'practice' ? (
          <View className="gap-1">
            <T className="text-sm text-ink-500">ชุดฝึก</T>
            <ChipRow options={KRU_CATALOG.sets.map((s) => s.id)} value={v.setId} label={(id) => KRU_CATALOG.sets.find((s) => s.id === id)!.title} onChange={(setId) => set({ setId })} />
            {errors.setId ? <T className="text-sm text-bad-500">{errors.setId}</T> : null}
          </View>
        ) : (
          <View className="gap-1">
            <T className="text-sm text-ink-500">รายละเอียด (ไม่บังคับ)</T>
            <TextInput
              value={v.note ?? ''}
              onChangeText={(note) => set({ note })}
              placeholder="เช่น ทบทวน English ชุดที่ 3"
              className="rounded-xl border border-ink-300 px-3 py-2 font-thai"
            />
            {errors.note ? <T className="text-sm text-bad-500">{errors.note}</T> : null}
          </View>
        )}
        <View className="flex-row flex-wrap items-center gap-3">
          <T className="text-sm text-ink-500">เวลา (ไม่บังคับ)</T>
          <TextInput
            value={v.time ?? ''}
            onChangeText={(time) => set({ time: time || undefined })}
            placeholder="19:00"
            className="w-24 rounded-xl border border-ink-300 px-3 py-2 font-thai"
          />
          <T className="text-sm text-ink-500">ทำซ้ำ</T>
          <ChipRow options={REPEATS} value={v.repeat ?? 'none'} label={(r) => REPEAT_TEXT[r]} onChange={(repeat) => set({ repeat })} />
        </View>
        {errors.time ? <T className="text-sm text-bad-500">{errors.time}</T> : null}
        {errors.form ? <T className="text-sm text-bad-500">{errors.form}</T> : null}
        <View className="flex-row justify-end gap-2">
          {initial.mark ? <Button variant="ghost" label="ลบ" onPress={remove} disabled={busy} /> : null}
          <Button variant="ghost" label="ยกเลิก" onPress={onClose} />
          <Button label="บันทึก" onPress={save} busy={busy} testID="mark-save" />
        </View>
      </View>
    </Sheet>
  );
}
