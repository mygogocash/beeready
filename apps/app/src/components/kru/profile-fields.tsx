import { AVATAR_COLORS, AVATAR_IDS, KRU_MAJORS, type Avatar, type KruMajorId, type Notebook, kruMajor } from '@beeready/shared';
import { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { Pill, Text } from '@/components/bee';
import { spaceActivates } from '@/components/bee/keys';
import { Field } from '@/components/kru/auth';
import { AvatarBadge } from '@/components/kru/page';

export function AvatarPicker({ value, onChange }: { value: Avatar; onChange: (a: Avatar) => void }) {
  return (
    <View testID="avatar-picker" className="gap-3">
      <Text variant="caption" tone="muted">
        รูปการ์ตูนชุดจริงกำลังวาด ตอนนี้เป็นรูปตัวอย่าง
      </Text>
      <View className="flex-row flex-wrap gap-3" accessibilityRole="radiogroup" accessibilityLabel="รูปโปรไฟล์">
        {AVATAR_IDS.map((id) => (
          <Pressable key={id} accessibilityRole="radio" accessibilityLabel={`รูป ${id}`} accessibilityState={{ checked: value.id === id }} aria-checked={value.id === id} onPress={() => onChange({ ...value, id })} {...spaceActivates(() => onChange({ ...value, id }))} className={`rounded-full border-[3px] p-0.5 ${value.id === id ? 'border-sky-500' : 'border-transparent'}`}>
            <AvatarBadge avatar={{ ...value, id }} size={48} />
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup" accessibilityLabel="สีพื้นหลัง">
        {AVATAR_COLORS.map((color) => (
          <Pressable
            key={color}
            accessibilityRole="radio"
            accessibilityLabel={`สีพื้นหลัง ${color}`}
            accessibilityState={{ checked: value.color === color }}
            aria-checked={value.color === color}
            onPress={() => onChange({ ...value, color })}
            {...spaceActivates(() => onChange({ ...value, color }))}
            style={{ backgroundColor: color }}
            className={`h-9 w-9 rounded-full ${value.color === color ? 'border-[3px] border-sky-500' : 'border border-cocoa-900'}`}
          />
        ))}
      </View>
    </View>
  );
}

export function NotebookFields({ value, onChange, errors = {} }: { value: Notebook; onChange: (n: Notebook) => void; errors?: Record<string, string> }) {
  return (
    <View className="gap-3">
      <Field label="เป้าหมายของฉัน" value={value.goal} onChange={(goal) => onChange({ ...value, goal })} placeholder="เช่น สอบติดครูผู้ช่วยรอบนี้" error={errors.goal} testID="nb-goal" />
      <Field label="ทำไมฉันอยากเป็นครู" value={value.why} onChange={(why) => onChange({ ...value, why })} placeholder="เช่น อยากสอนเด็ก ๆ ที่บ้านเกิด" error={errors.why} testID="nb-why" />
      <Field
        label="คำที่อยากบอกตัวเอง"
        value={value.affirmation}
        onChange={(affirmation) => onChange({ ...value, affirmation })}
        placeholder="เช่น ฉันทำได้"
        error={errors.affirmation}
        testID="nb-affirmation"
      />
    </View>
  );
}

/** Searchable picker for the 14 official teaching majors (วิชาเอก). */
export function MajorPicker({
  value,
  onChange,
  error,
  disabled,
  testID = 'major-picker',
}: {
  value: KruMajorId | null | undefined;
  onChange: (id: KruMajorId | null) => void;
  error?: string;
  disabled?: boolean;
  testID?: string;
}) {
  const [query, setQuery] = useState('');
  const selected = value ? kruMajor(value) : undefined;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return KRU_MAJORS;
    return KRU_MAJORS.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.shortTitle.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <View testID={testID} className="gap-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        {selected ? (
          <Pill tone="cream" testID={`${testID}-selected`}>
            <Text variant="caption" weight="bold">
              {`เลือกแล้ว: ${selected.shortTitle}`}
            </Text>
          </Pill>
        ) : (
          <Text variant="caption" tone="muted">
            ไม่บังคับ · เลือกเพื่อเน้นชุดฝึกภาค ข. ที่ตรงสายสอบ
          </Text>
        )}
        {selected ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="ไม่ระบุวิชาเอก"
            disabled={disabled}
            onPress={() => onChange(null)}
            testID={`${testID}-clear`}
            className="min-h-[44px] justify-center rounded-[10px] px-2 active:bg-hive-200"
          >
            <Text variant="caption" weight="medium" className="underline">
              ไม่ระบุวิชาเอก
            </Text>
          </Pressable>
        ) : null}
      </View>

      <TextInput
        testID={`${testID}-search`}
        accessibilityLabel="ค้นหาวิชาเอก"
        value={query}
        onChangeText={setQuery}
        placeholder="ค้นหาวิชาเอก..."
        placeholderTextColor="#A8998E"
        editable={!disabled}
        autoCapitalize="none"
        className="min-h-[44px] rounded-[14px] border border-cocoa-900 bg-white px-4 font-body text-[15px] text-cocoa-ink focus:border-sky-700"
      />

      <View
        className="flex-row flex-wrap gap-2"
        accessibilityRole="radiogroup"
        accessibilityLabel="วิชาเอก"
      >
        {filtered.length === 0 ? (
          <Text variant="small" tone="muted" className="py-2">
            ไม่พบวิชาเอกที่ตรงกับ “{query.trim()}”
          </Text>
        ) : (
          filtered.map((m) => {
            const active = value === m.id;
            return (
              <Pressable
                key={m.id}
                testID={`major-option-${m.id}`}
                accessibilityRole="radio"
                accessibilityLabel={m.title}
                accessibilityState={{ checked: active, disabled: !!disabled }}
                aria-checked={active}
                disabled={disabled}
                onPress={() => onChange(active ? null : m.id)}
                {...spaceActivates(() => onChange(active ? null : m.id), disabled)}
                className={`min-h-[44px] w-full flex-row items-center justify-between gap-2 rounded-[14px] border px-3.5 py-2.5 sm:w-[48%] ${
                  active
                    ? 'border-sky-700 bg-sky-100'
                    : 'border-cocoa-200 bg-white active:bg-hive-100'
                } ${disabled ? 'opacity-60' : ''}`}
              >
                <Text
                  variant="small"
                  weight={active ? 'bold' : 'regular'}
                  tone="ink"
                  className="flex-1"
                >
                  {m.title}
                </Text>
                {active ? (
                  <View className="h-3 w-3 rounded-full border border-cocoa-900 bg-sky-500" />
                ) : null}
              </Pressable>
            );
          })
        )}
      </View>

      {error ? (
        <Text variant="small" tone="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

