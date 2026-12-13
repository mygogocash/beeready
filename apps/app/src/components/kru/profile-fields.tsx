import { AVATAR_COLORS, AVATAR_IDS, type Avatar, type Notebook } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { Field } from '@/components/kru/auth';
import { AvatarBadge } from '@/components/kru/page';

export function AvatarPicker({ value, onChange }: { value: Avatar; onChange: (a: Avatar) => void }) {
  return (
    <View testID="avatar-picker" className="gap-3">
      <View className="flex-row flex-wrap gap-3">
        {AVATAR_IDS.map((id) => (
          <Pressable key={id} accessibilityRole="radio" accessibilityState={{ selected: value.id === id }} onPress={() => onChange({ ...value, id })} className={`rounded-full p-1 ${value.id === id ? 'border-2 border-navy-900' : ''}`}>
            <AvatarBadge avatar={{ ...value, id }} size={48} />
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {AVATAR_COLORS.map((color) => (
          <Pressable
            key={color}
            accessibilityRole="radio"
            accessibilityLabel={`สีพื้นหลัง ${color}`}
            accessibilityState={{ selected: value.color === color }}
            onPress={() => onChange({ ...value, color })}
            style={{ backgroundColor: color }}
            className={`h-8 w-8 rounded-full ${value.color === color ? 'border-2 border-navy-900' : ''}`}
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

