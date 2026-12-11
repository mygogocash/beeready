import { formatThaiDate, isDayKey } from '@beeready/shared';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '../icons';
import { T } from '../ui';
import type { DateFieldProps } from './date-field.types';

/**
 * Exam-date field on web: a native <input type="date"> (the phone's own picker, keyboard entry on
 * desktop) laid transparently over a styled face. The face shows the day in Buddhist Era
 * ("20 มี.ค. 2570"), which the browser's own rendering of the input would not.
 */
export function DateField({ value, min, onChange, error }: DateFieldProps) {
  const [focused, setFocused] = useState(false);
  const chosen = isDayKey(value);
  const border = error ? 'border-bad-500' : focused ? 'border-navy-700' : chosen ? 'border-honey-400' : 'border-ink-100';
  return (
    <View className="gap-1.5">
      <View
        className={`relative min-h-16 flex-row items-center gap-3 rounded-3xl border-2 px-4 py-3 ${border} ${
          focused ? 'bg-navy-50' : 'bg-white'
        }`}
      >
        <View className={`h-12 w-12 items-center justify-center rounded-2xl ${chosen ? 'bg-honey-200' : 'bg-navy-50'}`}>
          <Icon name="calendar" size={24} color="#14224A" />
        </View>
        <View className="flex-1">
          <T className="text-sm text-ink-500">วันสอบ</T>
          <T className={`text-lg font-bold ${chosen ? 'text-navy-900' : 'text-ink-500'}`}>
            {chosen ? formatThaiDate(value) : 'แตะเพื่อเลือกวัน'}
          </T>
        </View>
        <Icon name="chevron-right" size={22} color="#687089" />
        <input
          type="date"
          data-testid="date-input"
          aria-label="วันสอบ"
          aria-invalid={error ? true : undefined}
          min={min}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          onClick={(e) => {
            // Desktop browsers only open the calendar from their small icon; open it from anywhere.
            try {
              e.currentTarget.showPicker?.();
            } catch {
              // not allowed here (e.g. inside a cross-origin frame): typing still works
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            opacity: 0,
            cursor: 'pointer',
            // 16 px keeps iOS Safari from zooming in on focus.
            fontSize: 16,
            border: 0,
            margin: 0,
            padding: 0,
            boxSizing: 'border-box',
          }}
        />
      </View>
      {error ? <T className="px-2 text-sm font-bold text-bad-700">{error}</T> : null}
    </View>
  );
}
