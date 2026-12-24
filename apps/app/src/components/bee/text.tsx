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
export type TextVariant = 'display' | 'h1' | 'h2' | 'h3' | 'h4' | 'lead' | 'body' | 'small' | 'caption' | 'num' | 'question' | 'choice';
export type TextTone = 'ink' | 'muted' | 'white' | 'white70' | 'honey' | 'cocoa' | 'sky' | 'danger' | 'success' | 'warning';
export type TextWeight = 'regular' | 'medium' | 'bold';

/** Phone sizes follow L's scale: 24 title, 17 card title, 15 text, 13 small (picked 2026-12-24). The exam page keeps its own. */
const VARIANT: Record<TextVariant, string> = {
  display: 'font-head text-[40px] leading-[50px] md:text-[56px] md:leading-[66px]',
  h1: 'font-head text-[26px] leading-[38px] md:text-[32px] md:leading-[46px]',
  h2: 'font-head text-[24px] leading-[36px] md:text-[26px] md:leading-[38px]',
  h3: 'font-head text-[17px] leading-[27px] md:text-[21px] md:leading-[32px]',
  h4: 'font-head text-[17px] leading-[26px]',
  num: 'font-head text-[32px] leading-[40px] md:text-[40px] md:leading-[48px]',
  lead: 'font-body text-[15px] leading-[25px] md:text-[17px] md:leading-[28px]',
  body: 'font-body text-[15px] leading-[25px] md:text-[16px] md:leading-[26px]',
  small: 'font-body text-[13px] leading-[21px] md:text-[14px] md:leading-[22px]',
  caption: 'font-body text-[13px] leading-[20px] md:text-[12px] md:leading-[18px]',
  // The exam page (L, 2026-12-21 "text way too small"): the question and its choices are the page's main content.
  question: 'font-body text-[21px] leading-[34px] md:text-[24px] md:leading-[38px]',
  choice: 'font-body text-[19px] leading-[30px] md:text-[21px] md:leading-[32px]',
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
  question: 'medium',
  choice: 'regular',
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
