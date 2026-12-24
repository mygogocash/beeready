import { type Fraction, type MathPart, mathParts, sayFraction, sayMath } from '@beeready/shared';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, Text as RNText, type TextProps, View } from 'react-native';

/** Tailwind's named sizes, in px (the kits write the others as text-[17px]). */
const NAMED: Record<string, number> = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24 };

function sizeOf(className: string): number {
  const px = /(?:^| )text-\[(\d+)px\]/.exec(className);
  if (px) return Number(px[1]);
  const named = /(?:^| )text-(xs|sm|base|lg|xl|2xl)(?= |$)/.exec(className);
  return named ? NAMED[named[1]!]! : 16;
}

/**
 * One fraction, always stacked: the top number, a line, the bottom number, centred on the text
 * around it. On the web it takes the font, weight and colour of that text. Native text does not pass
 * them into a box, so there `className` (and `style`) of the text around it is given again.
 */
function StackedFraction({ value, className, style }: { value: Fraction; className: string; style?: TextProps['style'] }) {
  if (Platform.OS === 'web') {
    const strike = className.includes('line-through') ? 'line-through' : undefined;
    return (
      <View role="img" aria-label={sayFraction(value)} style={web.box} testID="fraction">
        <RNText style={[web.part, web.top, { textDecorationLine: strike }]}>{value.top}</RNText>
        <RNText style={[web.part, { textDecorationLine: strike }]}>{value.bottom}</RNText>
      </View>
    );
  }
  const size = Math.round(sizeOf(className) * 0.82);
  const part = { fontSize: size, lineHeight: Math.round(size * 1.3) };
  const color = StyleSheet.flatten(style)?.color;
  return (
    <View style={native.box} testID="fraction">
      <RNText className={className} style={[style, part]}>
        {value.top}
      </RNText>
      <View style={[native.line, { backgroundColor: color ?? '#2B1A10' }]} />
      <RNText className={className} style={[style, part]}>
        {value.bottom}
      </RNText>
    </View>
  );
}

const web = {
  box: { display: 'inline-flex', flexDirection: 'column', alignItems: 'stretch', verticalAlign: 'middle', marginHorizontal: 2, position: 'relative', top: '-0.06em' } as object,
  part: { fontSize: '0.84em', lineHeight: '1.2em', textAlign: 'center', whiteSpace: 'nowrap', paddingLeft: 2, paddingRight: 2, textIndent: 0 } as object,
  top: { borderBottomWidth: 1.4, borderBottomColor: 'currentcolor', borderStyle: 'solid', borderTopWidth: 0, borderLeftWidth: 0, borderRightWidth: 0 } as object,
};
const native = StyleSheet.create({
  box: { alignItems: 'center', paddingHorizontal: 2, transform: [{ translateY: 9 }] },
  line: { height: 1.4, alignSelf: 'stretch' },
});

/** Words and fractions as children of a Text. `className` and `style` are those of that Text. */
export function drawMath(parts: MathPart[], className: string, style?: TextProps['style']): ReactNode {
  if (parts.every((p) => typeof p === 'string')) return parts.join('');
  return parts.map((p, i) => (typeof p === 'string' ? p : <StackedFraction key={i} value={p} className={className} style={style} />));
}

/**
 * Children (and on native the spoken text) for a Text that shows lesson or question content:
 * `<T className={cls} {...mathText(choice, cls)} />`. Without a fraction it is just the text.
 */
export function mathText(text: string, className = '', style?: TextProps['style']): { children: ReactNode; accessibilityLabel?: string } {
  const parts = mathParts(text);
  const plain = parts.every((p) => typeof p === 'string');
  return { children: drawMath(parts, className, style), ...spoken(text, !plain) };
}

/** Native reads a Text as one line and skips the boxes in it, so a text with a fraction gets its words. */
export function spoken(text: string, hasFraction: boolean): { accessibilityLabel?: string } {
  return hasFraction && Platform.OS !== 'web' ? { accessibilityLabel: sayMath(text) } : {};
}
