import type { KruSavedKind } from '@beeready/shared';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { spaceActivates } from '@/components/bee/keys';
import { toggleSaved, useIsSaved } from '@/lib/kru-saved';

/**
 * บันทึกไว้ toggle (L, 2026-12-20): a small pill with a bookmark. Saved = honey with a filled
 * bookmark. `onDark` for the cocoa lesson banner. Saved items are listed on the บันทึกไว้ page.
 */
export function SaveButton({ kind, id, subjectId, onDark, testID }: { kind: KruSavedKind; id: string; subjectId?: string; onDark?: boolean; testID?: string }) {
  const saved = useIsSaved(kind, id);
  const toggle = () => void toggleSaved({ kind, id, ...(subjectId ? { subjectId } : {}) }, !saved);
  const ink = saved ? '#2B1A10' : onDark ? '#FFFFFF' : '#2B1A10';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: saved }}
      accessibilityLabel={saved ? 'เอาออกจากที่บันทึกไว้' : kind === 'lesson' ? 'บันทึกบทเรียนนี้' : 'บันทึกข้อนี้'}
      onPress={toggle}
      {...spaceActivates(toggle)}
      hitSlop={6}
      testID={testID ?? `save-${kind}-${id}`}
      className={`h-10 flex-row items-center gap-1.5 self-start rounded-full border-[1.5px] px-3.5 active:scale-95 ${
        saved ? 'border-cocoa-900 bg-hive-500' : onDark ? 'border-white/70 bg-transparent' : 'border-cocoa-900 bg-white'
      }`}
    >
      <Icon name="bookmark" filled={saved} size={18} color={ink} />
      <View>
        <Text variant="small" weight="medium" style={{ color: ink }}>
          {saved ? 'บันทึกแล้ว' : 'บันทึก'}
        </Text>
      </View>
    </Pressable>
  );
}
