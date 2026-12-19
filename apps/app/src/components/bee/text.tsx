import type { ReactNode } from 'react';
import { Text as RNText, type TextProps, View } from 'react-native';

/**
 * Text of the ครูผู้ช่วย app. Pick a `variant` (size, font, line height, responsive) and a `tone`;
 * use `className` for layout only (margins, alignment, flex). Sizes and colours are never passed in
 * className: on web NativeWind orders utilities by Tailwind, not by className order, so a second
 * size class would not reliably win.
 *
 * Headings use Space Grotesk (Thai glyphs fall back to Sarabun); body text uses Sarabun. Thai needs
 * a tall line height (about 1.6 for body), so every variant carries its own.
 */
export type TextVariant = 'display' | 'h1' | 'h2' | 'h3' | 'h4' | 'lead' | 'body' | 'small' | 'caption' | 'num';
export type TextTone = 'ink' | 'muted' | 'white' | 'white70' | 'honey' | 'cocoa' | 'sky' | 'danger' | 'success' | 'warning';
export type TextWeight = 'regular' | 'medium' | 'bold';

const VARIANT: Record<TextVariant, string> = {
  display: 'font-head text-[64px] leading-[72px] md:text-[96px] md:leading-[104px]',
  h1: 'font-head text-[34px] leading-[48px] md:text-[48px] md:leading-[64px] lg:text-[60px] lg:leading-[78px]',
  h2: 'font-head text-[28px] leading-[40px] md:text-[40px] md:leading-[54px]',
  h3: 'font-head text-[24px] leading-[36px] md:text-[30px] md:leading-[44px]',
  h4: 'font-head text-[20px] leading-[30px]',
  num: 'font-head text-[44px] leading-[52px] md:text-[56px] md:leading-[64px]',
  lead: 'font-body text-[18px] leading-[30px] md:text-[20px] md:leading-[32px]',
  body: 'font-body text-[17px] leading-[28px]',
  small: 'font-body text-[15px] leading-[24px]',
  caption: 'font-body text-[13px] leading-[20px]',
};

const DEFAULT_WEIGHT: Record<TextVariant, TextWeight> = {
  display: 'medium',
  h1: 'medium',
  h2: 'medium',
  h3: 'medium',
  h4: 'medium',
  num: 'medium',
  lead: 'regular',
  body: 'regular',
  small: 'regular',
  caption: 'regular',
};

const TONE: Record<TextTone, string> = {
  ink: 'text-cocoa-ink',
  muted: 'text-[#6B5B50]',
  white: 'text-white',
  white70: 'text-white/70',
  honey: 'text-hive-500',
  cocoa: 'text-cocoa-900',
  sky: 'text-sky-700',
  // Text needs 4.5:1 on white: darker shades than the status fills and borders use.
  danger: 'text-[#B42318]',
  success: 'text-[#2E7D32]',
  warning: 'text-[#B54708]',
};

const WEIGHT: Record<TextWeight, string> = { regular: 'font-normal', medium: 'font-medium', bold: 'font-bold' };

export function textClass(variant: TextVariant = 'body', tone: TextTone = 'ink', weight?: TextWeight): string {
  return `${VARIANT[variant]} ${TONE[tone]} ${WEIGHT[weight ?? DEFAULT_WEIGHT[variant]]}`;
}

const HEADING_LEVEL: Partial<Record<TextVariant, number>> = { h1: 1, h2: 2, h3: 3, h4: 4 };

export function Text({
  variant = 'body',
  tone = 'ink',
  weight,
  className = '',
  accessibilityRole,
  ...props
}: TextProps & { variant?: TextVariant; tone?: TextTone; weight?: TextWeight; className?: string }) {
  const level = HEADING_LEVEL[variant];
  const role = accessibilityRole ?? (level ? 'header' : undefined);
  const ariaLevel = level && role === 'header' ? ({ 'aria-level': level } as object) : undefined;
  return <RNText accessibilityRole={role} {...ariaLevel} className={`${textClass(variant, tone, weight)} ${className}`} {...props} />;
}

/**
 * The highlighted heading tag of the designs ("Parts", "Overall Lessons", "ภาพรวม ภาค ก. + ข."): a
 * honey (or white / sky) block behind the words, small radius.
 */
export function Highlight({
  children,
  size = 'small',
  tone = 'honey',
  className = '',
  testID,
}: {
  children: ReactNode;
  size?: 'caption' | 'small' | 'body' | 'h4' | 'h3' | 'h2';
  tone?: 'honey' | 'white' | 'sky' | 'cream';
  className?: string;
  testID?: string;
}) {
  const bg = { honey: 'bg-hive-500', white: 'bg-white', sky: 'bg-sky-100', cream: 'bg-hive-200' }[tone];
  const variant: TextVariant = size;
  const heading = size === 'h4' || size === 'h3' || size === 'h2';
  return (
    <View testID={testID} className={`max-w-full self-start rounded-[7px] ${heading ? 'px-2' : 'px-1.5'} ${bg} ${className}`}>
      <Text variant={variant} weight="medium" className={heading ? '' : 'font-head'}>
        {children}
      </Text>
    </View>
  );
}

/** Inline highlight inside a sentence (the greeting affirmation, a key word). Same size as the text. */
export function Marker({ children }: { children: ReactNode }) {
  return <RNText className="rounded bg-hive-500 px-1 font-bold">{children}</RNText>;
}
