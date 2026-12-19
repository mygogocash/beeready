import type { TextProps } from 'react-native';
import { Text } from 'react-native';

import { textClasses } from '@/components/ui';

/** Big sizes are headings: Space Grotesk (Thai falls back to Sarabun), as in the kru app. */
const HEADING = /(^|\s)(md:)?text-([2-9]xl|\[(2[4-9]|[3-9]\d)px\])(\s|$)/;
/** An exact size (text-[17px]) counts as a size: no default text-base next to it. */
const EXACT_SIZE = /(^|\s)text-\[\d+px\](\s|$)/;

/**
 * Text of the free round in the kru app's fonts (Sarabun body, Space Grotesk headings) instead of
 * the old ก.พ. Noto Sans Thai, so /free reads like the rest of BeeReady.
 */
export function T({ className = '', ...props }: TextProps & { className?: string }) {
  const font = HEADING.test(className) ? 'font-head' : 'font-body';
  let cls = textClasses(className).replace('font-thai', font);
  if (EXACT_SIZE.test(className)) cls = cls.replace(/(^|\s)text-base(?=\s)/, '$1');
  return <Text className={cls} {...props} />;
}
