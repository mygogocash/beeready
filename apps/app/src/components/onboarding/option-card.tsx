import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '../icons';
import { T } from '../ui';

/** Round radio dot (or square checkbox) at the end of an option card. */
export function Mark({ on, kind = 'radio' }: { on: boolean; kind?: 'radio' | 'checkbox' }) {
  const shape = kind === 'radio' ? 'rounded-full' : 'rounded-lg';
  return (
    <View
      className={`h-7 w-7 items-center justify-center border-2 ${shape} ${
        on ? 'border-navy-800 bg-navy-800' : 'border-ink-300 bg-white'
      }`}
    >
      {on ? <Icon name="check" size={16} color="#FFFFFF" /> : null}
    </View>
  );
}

/**
 * A large selectable card for onboarding answers: optional icon tile, title, subtitle, extra
 * content (e.g. a "เร็ว ๆ นี้" pill) and a radio mark (or checkbox). `compact` is the smaller,
 * flat look used for options that are not available yet.
 */
export function OptionCard({
  title,
  subtitle,
  icon,
  selected,
  disabled,
  onPress,
  testID,
  children,
  kind = 'radio',
  compact = false,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onPress?: () => void;
  testID?: string;
  children?: ReactNode;
  kind?: 'radio' | 'checkbox';
  compact?: boolean;
}) {
  const box = selected
    ? 'border-2 border-honey-400 bg-honey-50'
    : compact
      ? 'border border-ink-100 bg-cream'
      : 'border-2 border-ink-100 bg-white active:bg-navy-50';
  return (
    <Pressable
      testID={testID}
      accessibilityRole={kind}
      accessibilityLabel={subtitle ? `${title} ${subtitle}` : title}
      aria-checked={selected}
      aria-disabled={!!disabled}
      disabled={disabled}
      onPress={onPress}
      className={`flex-row items-center gap-3 rounded-3xl ${compact ? 'min-h-14 px-4 py-3' : 'min-h-16 px-4 py-4'} ${box}`}
    >
      {icon ? (
        <View
          className={`items-center justify-center rounded-2xl ${compact ? 'h-10 w-10' : 'h-12 w-12'} ${
            selected ? 'bg-honey-200' : 'bg-navy-50'
          }`}
        >
          {icon}
        </View>
      ) : null}
      <View className="flex-1 gap-0.5">
        <T className={`font-bold ${compact ? 'text-base text-ink-700' : 'text-lg text-navy-900'}`}>{title}</T>
        {subtitle ? <T className="text-sm text-ink-500">{subtitle}</T> : null}
        {children}
      </View>
      {disabled ? null : <Mark on={selected} kind={kind} />}
    </Pressable>
  );
}
