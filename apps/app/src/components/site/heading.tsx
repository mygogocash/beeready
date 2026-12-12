import type { TextProps } from 'react-native';

import { T } from '../ui';

/**
 * A heading: <h1>…<h6> on web (react-native-web maps role="heading" + aria-level), so the page
 * outline is right for search engines and screen readers.
 */
export function H({ level, className = '', ...props }: TextProps & { level: 1 | 2 | 3; className?: string }) {
  return <T role="heading" {...({ 'aria-level': level } as object)} className={className} {...props} />;
}
