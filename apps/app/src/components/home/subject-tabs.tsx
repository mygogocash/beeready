import type { SubjectInfo } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { T } from '@/components/ui';

/** Segmented control for the exam's subjects (testIDs subject-tab-<subjectId>). */
export function SubjectTabs({
  subjects,
  value,
  onChange,
}: {
  subjects: SubjectInfo[];
  value: string;
  onChange: (subjectId: string) => void;
}) {
  return (
    <View accessibilityRole="tablist" className="flex-row gap-1 rounded-2xl border border-ink-100 bg-white p-1">
      {subjects.map((s) => {
        const active = s.id === value;
        return (
          <Pressable
            key={s.id}
            testID={`subject-tab-${s.id}`}
            accessibilityRole="tab"
            aria-selected={active}
            accessibilityLabel={s.title}
            onPress={() => onChange(s.id)}
            className={`min-h-11 flex-1 items-center justify-center rounded-xl px-2 ${
              active ? 'bg-navy-800' : 'active:bg-navy-50'
            }`}
          >
            <T className={`text-sm font-bold ${active ? 'text-white' : 'text-ink-700'}`} numberOfLines={1}>
              {s.shortTitle}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}
