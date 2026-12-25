import { AVATAR_COLORS, AVATAR_IDS, KRU_MAJORS, type Avatar, type KruMajorId, type Notebook, kruMajor } from '@beeready/shared';
import { useMemo, useState } from 'react';
import { Modal, Pressable, TextInput, View } from 'react-native';

import { AvatarCircle, Button, Pill, Pop, ScaleIn, SlideUp, Text, color, hardShadow, webTransition } from '@/components/bee';
import { spaceActivates } from '@/components/bee/keys';
import { Field } from '@/components/kru/auth';
import { AvatarBadge } from '@/components/kru/page';

const PICK_BG = '#FFF1D0';

/**
 * The avatar editor card (L, 2026-12-21): pill รูปโปรไฟล์, a big preview, the 18 pictures (6 x 3), the
 * background colours, then ยกเลิก / บันทึก. The preview pops on every pick. Used in register step 2
 * and, as a popup, on the profile page.
 */
export function AvatarEditor({ initial, onSave, onCancel, busy, testID = 'avatar-editor' }: { initial: Avatar; onSave: (a: Avatar) => void; onCancel: () => void; busy?: boolean; testID?: string }) {
  const [draft, setDraft] = useState<Avatar>(initial);
  const set = (a: Avatar) => setDraft(a);
  return (
    <View testID={testID} style={hardShadow(3, color.ink)} className="gap-4 rounded-[24px] border-[1.5px] border-cocoa-900 bg-white p-5">
      <Pill tone="honey">รูปโปรไฟล์</Pill>
      <View className="items-center">
        <Pop trigger={`${draft.id}|${draft.color}`}>
          <AvatarBadge avatar={draft} size={96} />
        </Pop>
      </View>
      <View className="flex-row flex-wrap" style={{ rowGap: 12 }} accessibilityRole="radiogroup" accessibilityLabel="รูปโปรไฟล์">
        {AVATAR_IDS.map((id, n) => {
          const on = draft.id === id;
          return (
            <View key={id} style={{ width: `${100 / 6}%` }} className="items-center">
              <Pressable
                testID={`avatar-${id}`}
                accessibilityRole="radio"
                accessibilityLabel={`ตัวละครที่ ${n + 1}`}
                accessibilityState={{ checked: on }}
                aria-checked={on}
                onPress={() => set({ ...draft, id })}
                {...spaceActivates(() => set({ ...draft, id }))}
                style={webTransition('transform', 150)}
                className={`rounded-full border-[3px] active:scale-90 ${on ? 'border-sky-500' : 'border-transparent'}`}
              >
                <AvatarCircle id={id} bg={on ? draft.color : PICK_BG} size={44} />
              </Pressable>
            </View>
          );
        })}
      </View>
      <Text variant="caption" tone="muted">
        สีพื้นหลัง
      </Text>
      <View className="flex-row justify-between" accessibilityRole="radiogroup" accessibilityLabel="สีพื้นหลัง">
        {AVATAR_COLORS.map((c) => (
          <Pressable
            key={c}
            accessibilityRole="radio"
            accessibilityLabel={`สีพื้นหลัง ${c}`}
            accessibilityState={{ checked: draft.color === c }}
            aria-checked={draft.color === c}
            onPress={() => set({ ...draft, color: c })}
            {...spaceActivates(() => set({ ...draft, color: c }))}
            style={webTransition('transform', 150)}
            className="-my-[5px] h-[44px] min-w-0 max-w-[44px] flex-1 items-center justify-center active:scale-90"
          >
            <View style={{ backgroundColor: c }} className={`h-[34px] w-[34px] rounded-full ${draft.color === c ? 'border-[3px] border-sky-500' : 'border-[1.5px] border-cocoa-900'}`} />
          </Pressable>
        ))}
      </View>
      <View className="mt-2 flex-row gap-3">
        <View className="flex-1">
          <Button label="ยกเลิก" variant="outline" block onPress={onCancel} testID={`${testID}-cancel`} />
        </View>
        <View className="flex-1">
          <Button label="บันทึก" block busy={busy} onPress={() => onSave(draft)} testID={`${testID}-save`} />
        </View>
      </View>
    </View>
  );
}

/**
 * Register step 2's avatar section: opens in edit mode with the random pick chosen; บันทึก goes to
 * view mode (picture, pill, caption, แก้ไข); ยกเลิก goes back to the last saved pick.
 */
export function AvatarSection({ value, onChange }: { value: Avatar; onChange: (a: Avatar) => void }) {
  const [editing, setEditing] = useState(true);
  const [saved, setSaved] = useState(false);
  if (editing) {
    return (
      <SlideUp>
        <AvatarEditor
          key={`${value.id}|${value.color}`}
          initial={value}
          onCancel={() => setEditing(false)}
          onSave={(a) => {
            onChange(a);
            setSaved(true);
            setEditing(false);
          }}
        />
      </SlideUp>
    );
  }
  return (
    <SlideUp>
      <View testID="avatar-view" style={hardShadow(3, color.ink)} className="flex-row items-center gap-3.5 rounded-[24px] border-[1.5px] border-cocoa-900 bg-white p-5">
        <Pop trigger={`${value.id}|${value.color}`}>
          <AvatarBadge avatar={value} size={72} />
        </Pop>
        <View className="flex-1 gap-1.5">
          <Pill tone="honey">รูปโปรไฟล์</Pill>
          <Text variant="caption" tone="muted">
            {saved ? 'เปลี่ยนได้ทุกเมื่อ' : 'สุ่มให้แล้ว เลือกเองได้'}
          </Text>
        </View>
        <Button label="แก้ไข" variant="outline" size="sm" onPress={() => setEditing(true)} testID="avatar-edit" />
      </View>
    </SlideUp>
  );
}

/** Profile: tapping the picture opens the same editor as a popup on a faded backdrop. */
export function AvatarPopup({ visible, value, onClose, onSave, busy }: { visible: boolean; value: Avatar; onClose: () => void; onSave: (a: Avatar) => void; busy?: boolean }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 items-center justify-center p-4">
        <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ backgroundColor: color.backdrop }} className="absolute inset-0" />
        {visible ? (
          <ScaleIn style={{ width: '100%', maxWidth: 400 }}>
            <View accessibilityViewIsModal aria-label="รูปโปรไฟล์">
              <AvatarEditor testID="avatar-popup" initial={value} onCancel={onClose} onSave={onSave} busy={busy} />
            </View>
          </ScaleIn>
        ) : null}
      </View>
    </Modal>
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
  readyMajors,
  testID = 'major-picker',
}: {
  value: KruMajorId | null | undefined;
  onChange: (id: KruMajorId | null) => void;
  error?: string;
  disabled?: boolean;
  /** Majors that have practice sets. Others show as "coming soon" and can't be
   * picked (a major already saved stays selectable so it can be cleared). */
  readyMajors?: ReadonlySet<string>;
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
        className="min-h-[44px] rounded-[14px] border-[1.5px] border-cocoa-900 bg-white px-4 font-body text-[15px] text-cocoa-ink focus:border-sky-700"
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
            const soon = !!readyMajors && !readyMajors.has(m.id) && !active;
            const off = !!disabled || soon;
            return (
              <Pressable
                key={m.id}
                testID={`major-option-${m.id}`}
                accessibilityRole="radio"
                accessibilityLabel={soon ? `${m.title} (เร็ว ๆ นี้)` : m.title}
                accessibilityState={{ checked: active, disabled: off }}
                aria-checked={active}
                disabled={off}
                onPress={() => onChange(active ? null : m.id)}
                {...spaceActivates(() => onChange(active ? null : m.id), off)}
                className={`min-h-[44px] w-full flex-row items-center justify-between gap-2 rounded-[14px] border-[1.5px] px-3.5 py-2.5 sm:w-[48%] ${
                  active
                    ? 'border-sky-700 bg-sky-100'
                    : soon
                      ? 'border-dashed border-cocoa-200 bg-cream'
                      : 'border-cocoa-200 bg-white active:bg-hive-100'
                } ${off ? 'opacity-60' : ''}`}
              >
                <Text
                  variant="small"
                  weight={active ? 'bold' : 'regular'}
                  tone="ink"
                  className="flex-1"
                >
                  {m.title}
                </Text>
                {soon ? (
                  <Pill tone="cream" testID={`major-soon-${m.id}`}>
                    <Text variant="caption" weight="bold" tone="muted">
                      เร็ว ๆ นี้
                    </Text>
                  </Pill>
                ) : null}
                {active ? (
                  <View className="h-3 w-3 rounded-full border-[1.5px] border-cocoa-900 bg-sky-500" />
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

