import { useState } from 'react';
import { Pressable, View } from 'react-native';

import type { AccordionItemProps } from './accordion.types';
import { Icon } from './icons';
import { T } from './ui';

export type { AccordionItemProps } from './accordion.types';

/** Native fallback (web uses <details>, see accordion.web.tsx): a row that shows and hides its body. */
export function AccordionItem({ title, children, testID, defaultOpen = false }: AccordionItemProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View testID={testID} className={`rounded-2xl border bg-white ${open ? 'border-honey-300' : 'border-ink-100'}`}>
      <Pressable
        testID={testID ? `${testID}-toggle` : undefined}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        className="min-h-14 flex-row items-center gap-3 px-4 py-3"
      >
        <T className="flex-1 font-bold text-navy-900">{title}</T>
        <Icon name="chevron-right" size={20} color="#33447A" />
      </Pressable>
      {open ? (
        <View testID={testID ? `${testID}-body` : undefined} className="px-4 pb-4">
          {children}
        </View>
      ) : null}
    </View>
  );
}
