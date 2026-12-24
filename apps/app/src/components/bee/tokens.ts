import { useWindowDimensions } from 'react-native';

/**
 * Design tokens of the ครูผู้ช่วย app, final style "Honey & Cocoa + Sky" (locked by L, 2026-12-13).
 * The same values are Tailwind colours (tailwind.config.js: hive, cocoa, sky, success, danger,
 * warning); use these constants only where a style prop needs a raw value (shadows, SVG-like fills,
 * dynamic colours).
 *
 * Rules from the approved designs:
 * - Honey = brand (highlight tags, primary fills). Cocoa = dark blocks, outlines, hard shadows, text.
 *   Cream (hive 200) = light cards.
 * - Sky is the ONE cool colour and means "where you are / what you picked": selected tab, switch on,
 *   picked answer, current day, open row, the 60% pass line, flags, section numbers. Never status.
 * - Status colours are separate: green right, red wrong, orange warning.
 * - Same card type = same design everywhere.
 */
export const color = {
  honey: '#FFC93C',
  honey50: '#FFF7E0',
  honey100: '#FFEDB8',
  cream: '#FFF1D0',
  honey300: '#FFD866',
  honey700: '#E0A11A',
  honey900: '#9A6A0B',
  cocoa: '#4A2C1C',
  cocoa50: '#F6EEE9',
  cocoa200: '#DCC5B6',
  cocoa500: '#8A5A3B',
  cocoa700: '#5E3B26',
  ink: '#2B1A10',
  sky: '#7CCBF5',
  sky50: '#EEF8FE',
  sky100: '#D6EFFC',
  sky300: '#A8DCF8',
  sky700: '#3E9BD0',
  sky900: '#1F5F86',
  success: '#2E9E5B',
  danger: '#E5484D',
  warning: '#F2711C',
  white: '#FFFFFF',
  muted: '#6B5B50',
  /** The popup backdrop: faded black over the whole page. */
  backdrop: 'rgba(0,0,0,0.55)',
} as const;

/** Corner radii from the designs (px). */
export const radius = { panel: 45, card: 30, box: 24, control: 14, tag: 7, pill: 999 } as const;

/** The hard offset shadow under outlined cards (no blur), e.g. hardShadow(5). */
export function hardShadow(y = 5, c: string = color.cocoa): { boxShadow: string } {
  return { boxShadow: `0px ${y}px 0px 0px ${c}` };
}

/** hardShadow on a phone is 3 at most: the deep ones are for iPad and desktop. */
export function useHardShadow(): typeof hardShadow {
  const phone = useWindowDimensions().width < 768;
  return (y = 5, c) => hardShadow(phone ? Math.min(y, 3) : y, c);
}

/** Pass line used by every score in the app (ภาค pass mark). */
export const PASS_PCT_DEFAULT = 60;

/**
 * Spread on a cocoa block that holds focusable things: on web it marks the block (data-surface),
 * and global.css then draws the keyboard focus ring in honey, which stands out on cocoa (the navy
 * ring used on light surfaces does not).
 */
export const onDarkSurface = { dataSet: { surface: 'dark' } } as object;
