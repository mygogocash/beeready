import type { KeyboardEvent } from 'react';
import { Platform } from 'react-native';

/**
 * Space activates a focused switch, checkbox or radio chip on the web, as on a native control.
 * react-native-web turns Space into a press only for buttons; Enter already works for these.
 * The page does not scroll on that Space, and a disabled control ignores it.
 */
// Typed as a plain object: React Native's props have no onKeyDown, react-native-web passes it on.
export function spaceActivates(activate: () => void, disabled?: boolean): object {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      if (!disabled) activate();
    },
  };
}
