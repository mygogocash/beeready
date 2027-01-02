import { createElement, useMemo, useState } from 'react';
import { View } from 'react-native';

import { type DiagramSvg, sanitizeSafeSvg } from '@beeready/shared';

const VIEWBOX_RE =
  /^<svg\b[^>]*\bviewBox\s*=\s*["']\s*[-+]?(?:\d+\.?\d*|\.\d+)[\s,]+[-+]?(?:\d+\.?\d*|\.\d+)[\s,]+(\d+\.?\d*)[\s,]+(\d+\.?\d*)\s*["']/i;

/**
 * A maths diagram (approved BR style): sanitized SVG rendered as an isolated `<img>` data URI so
 * untrusted markup can never execute in the app origin. The wide layout needs about 680px; any
 * narrower box (phones, the เฉลย rows) gets the phone layout at 1:1.
 */
export function Diagram({ svg, alt, testID }: { svg: DiagramSvg; alt: string; testID?: string }) {
  const [w, setW] = useState(0);
  const raw = w ? (w >= 680 ? svg.wide : svg.phone) : null;
  const diagram = useMemo(() => {
    if (!raw) return null;
    const safe = sanitizeSafeSvg(raw);
    if (!safe) return null;
    const vb = VIEWBOX_RE.exec(safe);
    const vbW = vb ? Number(vb[1]) : 0;
    const vbH = vb ? Number(vb[2]) : 0;
    const hasDims = vbW > 0 && vbH > 0;
    return {
      src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safe)}`,
      style: {
        width: '100%',
        height: 'auto',
        display: 'block',
        ...(hasDims ? { maxWidth: `${vbW}px`, aspectRatio: `${vbW} / ${vbH}` } : {}),
      },
    };
  }, [raw]);
  return (
    <View accessibilityLabel={alt} testID={testID} className="w-full" onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {diagram ? createElement('img', { src: diagram.src, alt, draggable: false, style: diagram.style }) : null}
    </View>
  );
}
