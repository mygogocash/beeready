import type { KeyboardEvent } from 'react';
import { Platform } from 'react-native';

/**
 * Space activates a focused switch, checkbox or radio chip on the web, as on a native control.
 * react-native-web turns Space into a press only for buttons; Enter already works for these.
 * The page does not scroll on that Space, a disabled control ignores it, and a held Space acts once.
 */
// Typed as a plain object: React Native's props have no onKeyDown, react-native-web passes it on.
export function spaceActivates(activate: () => void, disabled?: boolean): object {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      // Held Space repeats keydown: only the first press toggles.
      if (!disabled && !e.repeat) activate();
    },
  };
}
