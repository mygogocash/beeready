import { type ReactNode, useId, useState } from 'react';
import { Pressable, TextInput, type TextInputProps, View } from 'react-native';

import { Check } from './icons';
import { Text } from './text';
import { spaceActivates } from './keys';

/**
 * Form controls: TextField (label, hint, error), NumberBox (the timer minutes box), Checkbox and
 * ChoiceChips (one-of-many chips, e.g. calendar mark type). Focus ring and picked state use sky.
 */
const FIELD = 'min-h-[44px] rounded-[12px] border-[1.5px] bg-white px-3.5 font-body text-[16px] text-cocoa-ink';

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  error,
  secure,
  testID,
  className = '',
  inputClassName = '',
  labelRight,
  inside,
  ...input
}: Omit<TextInputProps, 'onChange' | 'value'> & {
  label?: string;
  /** Something on the label's line, at its right end (e.g. log-in's "ลืมรหัสผ่าน?"). */
  labelRight?: ReactNode;
  /** A short state at the right end inside the box (e.g. a free username); the text keeps clear of it. Not with `secure`. */
  inside?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  error?: string;
  secure?: boolean;
  className?: string;
  inputClassName?: string;
}) {
  // A password field gets a show/hide switch, so a typo can be checked before submitting.
  const [shown, setShown] = useState(false);
  // The error or hint under the field describes it (aria-describedby), after any the caller gives.
  const descId = `${useId().replace(/:/g, '')}-desc`;
  const own = error || hint ? descId : undefined;
  const given = (input as { 'aria-describedby'?: string })['aria-describedby'];
  const describedBy = [given, own].filter(Boolean).join(' ') || undefined;
  return (
    <View className={`gap-1.5 ${className}`}>
      {label ? (
        <View className="flex-row items-center justify-between gap-3">
          <Text variant="small" weight="medium">
            {label}
          </Text>
          {labelRight}
        </View>
      ) : null}
      <View className="relative">
        <TextInput
          // The visible label is the field's accessible name, unless the caller gives its own.
          accessibilityLabel={label}
          {...input}
          testID={testID}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor="#A8998E"
          secureTextEntry={secure && !shown}
          autoCapitalize="none"
          aria-invalid={!!error}
          aria-describedby={describedBy}
          className={`${FIELD} ${error ? 'border-danger' : 'border-cocoa-900'} focus:border-sky-700 ${secure || inside !== undefined ? 'pr-20' : ''} ${inputClassName}`}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
            accessibilityState={{ checked: shown }}
            onPress={() => setShown((v) => !v)}
            testID={testID ? `${testID}-reveal` : undefined}
            className="absolute right-1 h-11 justify-center rounded-[10px] px-3"
            style={{ top: 0 }}
          >
            <Text variant="small" weight="medium" tone="cocoa">
              {shown ? 'ซ่อน' : 'แสดง'}
            </Text>
          </Pressable>
        ) : inside ? (
          <View pointerEvents="none" className="absolute bottom-0 right-3.5 top-0 justify-center">
            {inside}
          </View>
        ) : null}
      </View>
      {error ? (
        <Text variant="small" tone="danger" nativeID={descId}>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" tone="muted" nativeID={descId}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** Small boxed number field (the T3 timer row's minutes, birthday parts). */
export function NumberBox({
  value,
  onChange,
  width = 80,
  invalid,
  disabled,
  placeholder,
  accessibilityLabel,
  testID,
}: {
  value: string;
  onChange: (v: string) => void;
  width?: number;
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={onChange}
      editable={!disabled}
      keyboardType="number-pad"
      placeholder={placeholder}
      placeholderTextColor="#A8998E"
      accessibilityLabel={accessibilityLabel}
      aria-invalid={!!invalid}
      // `width` is the size it wants; in a row on a narrow phone it shrinks rather than overflow.
      style={{ width, flexShrink: 1, minWidth: 0 }}
      className={`h-[44px] rounded-[12px] border-[1.5px] bg-white text-center font-head text-[18px] text-cocoa-ink ${invalid ? 'border-danger' : 'border-cocoa-900'} ${
        disabled ? 'opacity-40' : ''
      }`}
    />
  );
}

export function Checkbox({ checked, onChange, label, testID }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; testID?: string }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked} onPress={() => onChange(!checked)} {...spaceActivates(() => onChange(!checked))} className="flex-row items-start gap-2.5" testID={testID} hitSlop={6}>
      <View className={`h-[22px] w-[22px] items-center justify-center rounded-[6px] border-[1.5px] border-cocoa-900 ${checked ? 'bg-cocoa-900' : 'bg-white'}`}>
        {checked ? <Check size={15} color="#fff" /> : null}
      </View>
      {typeof label === 'string' ? <Text variant="small" className="flex-1 pt-px">{label}</Text> : <View className="flex-1">{label}</View>}
    </Pressable>
  );
}

/** One-of-many chips. The picked chip is cocoa with white text; an optional swatch shows a mark colour. */
export function ChoiceChips<V extends string>({
  options,
  value,
  label,
  onChange,
  swatch,
  testIDPrefix,
  groupLabel,
}: {
  options: readonly V[];
  value?: V;
  label: (v: V) => string;
  onChange: (v: V) => void;
  swatch?: (v: V) => ReactNode;
  testIDPrefix?: string;
  /** The group's accessible name (its visible heading), so each radio says which choice it changes. */
  groupLabel: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={groupLabel} aria-label={groupLabel} className="flex-row flex-wrap gap-2">
      {options.map((o) => {
        const on = o === value;
        return (
          <Pressable
            key={o}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            aria-checked={on}
            onPress={() => onChange(o)}
            {...spaceActivates(() => onChange(o))}
            testID={testIDPrefix ? `${testIDPrefix}-${o}` : undefined}
            className={`min-h-[40px] flex-row items-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 px-3.5 ${on ? 'bg-cocoa-900' : 'bg-white active:bg-hive-200'}`}
          >
            {swatch?.(o)}
            <Text variant="small" tone={on ? 'white' : 'ink'}>
              {label(o)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

