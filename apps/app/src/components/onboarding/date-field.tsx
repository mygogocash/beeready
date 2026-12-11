import { formatThaiDate, isDayKey } from '@beeready/shared';
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { Icon } from '../icons';
import { T } from '../ui';
import type { DateFieldProps } from './date-field.types';

/**
 * Native fallback (native builds are out of scope for v1; web uses date-field.web.tsx): a text
 * field for "YYYY-MM-DD", reported to the parent once it is a real calendar day.
 */
export function DateField({ value, min, onChange, error }: DateFieldProps) {
  const [text, setText] = useState(value);
  const chosen = isDayKey(value);
  return (
    <View className="gap-1.5">
      <View
        className={`min-h-16 flex-row items-center gap-3 rounded-3xl border-2 bg-white px-4 py-3 ${
          error ? 'border-bad-500' : chosen ? 'border-honey-400' : 'border-ink-100'
        }`}
      >
        <View className="h-12 w-12 items-center justify-center rounded-2xl bg-navy-50">
          <Icon name="calendar" size={24} color="#14224A" />
        </View>
        <View className="flex-1">
          <T className="text-sm text-ink-500">{chosen ? formatThaiDate(value) : 'วันสอบ (ปี ค.ศ.)'}</T>
          <TextInput
            testID="date-input"
            accessibilityLabel="วันสอบ"
            value={text}
            placeholder={min}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
            onChangeText={(t) => {
              setText(t);
              onChange(isDayKey(t) ? t : '');
            }}
            className="font-thai text-lg text-navy-900"
          />
        </View>
      </View>
      {error ? <T className="px-2 text-sm font-bold text-bad-700">{error}</T> : null}
    </View>
  );
}
