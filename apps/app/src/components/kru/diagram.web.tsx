import { createElement, useState } from 'react';
import { View } from 'react-native';

import { type DiagramSvg, sanitizeSafeSvg } from '@beeready/shared';

/**
 * A maths diagram (approved BR style): our own SVG drawn into the page, so it uses the app fonts.
 * The wide layout needs about 680px; any narrower box (phones, the เฉลย rows) gets the phone
 * layout at 1:1, so numbers and captions never shrink below their set size.
 */
export function Diagram({ svg, alt, testID }: { svg: DiagramSvg; alt: string; testID?: string }) {
  const [w, setW] = useState(0);
  const html = w ? sanitizeSafeSvg(w >= 680 ? svg.wide : svg.phone) : null;
  return (
    <View accessibilityLabel={alt} testID={testID} className="w-full" onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {html ? createElement('div', { style: { width: '100%' }, dangerouslySetInnerHTML: { __html: html } }) : null}
    </View>
  );
}
