import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, type PressableProps, View } from 'react-native';

import { ArrowLeft, ArrowUpRight, ChevronDown, Close } from './icons';
import { Text } from './text';
import { webTransition } from './motion';
import { color } from './tokens';

/**
 * Buttons. Variants from the designs: dark (cocoa, the main action), honey (sign-up / LINE CTA),
 * outline (cocoa line on white, the second action), light (white on dark panels), danger (delete).
 * Pass `href` to make it a link (expo-router), or `onPress`.
 */
export type ButtonVariant = 'dark' | 'honey' | 'outline' | 'light' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const BOX: Record<ButtonVariant, string> = {
  dark: 'bg-cocoa-900 border-[1.5px] border-cocoa-900 active:bg-cocoa-700',
  honey: 'bg-hive-500 border-[1.5px] border-hive-500 active:bg-hive-700',
  outline: 'bg-white border-[1.5px] border-cocoa-900 active:bg-hive-200',
  light: 'bg-white border-[1.5px] border-white active:bg-hive-200',
  danger: 'bg-white border-[1.5px] border-danger active:bg-[#FDECEC]',
};
const LABEL: Record<ButtonVariant, 'white' | 'ink' | 'danger'> = { dark: 'white', honey: 'ink', outline: 'ink', light: 'ink', danger: 'danger' };
// A quick press-in answers the tap on touch screens (no hover there).
const PRESS_T = webTransition('transform, background-color', 150);
const SIZE: Record<ButtonSize, string> = {
  // Small and optional (print, PDF): looks 30px high, the tap area around it stays 44px.
  xs: 'min-h-[30px] px-3 rounded-[9px]',
  sm: 'min-h-[44px] px-3.5 py-1.5 rounded-[10px]',
  md: 'min-h-[44px] px-5 py-2 rounded-[12px]',
  lg: 'min-h-[48px] px-6 py-2.5 rounded-[12px]',
};

type Common = {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  disabled?: boolean;
  /** Full width of its column (forms, phones). */
  block?: boolean;
  icon?: ReactNode;
  className?: string;
  testID?: string;
  accessibilityLabel?: string;
};

export function Button({ href, onPress, ...p }: Common & { href?: Href; onPress?: PressableProps['onPress'] }) {
  const variant = p.variant ?? 'dark';
  const off = p.disabled || p.busy;
  const small = p.size === 'xs';
  const box = `max-w-full flex-row items-center justify-center gap-2 ${SIZE[p.size ?? 'md']} ${BOX[variant]}`;
  const label = (
    <>
      {p.busy ? <ActivityIndicator size={small ? 14 : undefined} color={variant === 'dark' ? '#fff' : color.cocoa} /> : p.icon}
      <Text variant={p.size === 'lg' ? 'lead' : p.size === 'sm' ? 'small' : small ? 'caption' : 'body'} weight="medium" tone={LABEL[variant]} className="flex-shrink text-center">
        {p.label}
      </Text>
    </>
  );
  const body = (
    <Pressable
      accessibilityRole={href ? 'link' : 'button'}
      accessibilityState={{ disabled: !!off, busy: !!p.busy }}
      aria-busy={!!p.busy}
      accessibilityLabel={p.accessibilityLabel}
      disabled={off}
      onPress={href ? undefined : onPress}
      testID={p.testID}
      style={PRESS_T}
      className={`active:scale-[0.97] ${small ? '-my-[7px] min-h-[44px] justify-center' : box} ${off && !p.busy ? 'opacity-40' : ''} ${
        p.block ? 'self-stretch' : 'self-start'
      } ${p.className ?? ''}`}
    >
      {small ? <View className={box}>{label}</View> : label}
    </Pressable>
  );
  return href && !off ? (
    <Link href={href} asChild>
      {body}
    </Link>
  ) : (
    body
  );
}

/** "Learn more" style link: a round cocoa icon with an arrow, then the words. */
export function ArrowLink({ label, href, onDark, testID }: { label: string; href: Href; onDark?: boolean; testID?: string }) {
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" testID={testID} className="flex-row items-center gap-3 self-start py-1">
        <View className={`h-[41px] w-[41px] items-center justify-center rounded-full ${onDark ? 'bg-white' : 'bg-cocoa-900'}`}>
          <ArrowUpRight size={20} color={color.sky} />
        </View>
        <Text variant="lead" tone={onDark ? 'white' : 'ink'}>
          {label}
        </Text>
      </Pressable>
    </Link>
  );
}

/** The outlined "← Back" button at the top of inner pages. */
export function BackButton({ href, label = 'กลับ' }: { href: Href; label?: string }) {
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" className="min-h-[44px] flex-row items-center gap-3 self-start rounded-[12px] border-[1.5px] border-cocoa-900 bg-white px-6 active:bg-hive-200">
        <ArrowLeft size={18} color={color.ink} />
        <Text variant="body">{label}</Text>
      </Pressable>
    </Link>
  );
}

/** Round outlined icon button (accordion toggle, slider arrows, popup close). */
export function CircleButton({
  icon = 'down',
  open,
  onPress,
  size = 52,
  tone = 'white',
  accessibilityLabel,
  testID,
}: {
  icon?: 'down' | 'right' | 'left' | 'close';
  open?: boolean;
  onPress?: () => void;
  size?: number;
  tone?: 'white' | 'cream' | 'sky' | 'dark';
  accessibilityLabel: string;
  testID?: string;
}) {
  const bg = { white: 'bg-white', cream: 'bg-hive-200', sky: 'bg-sky-100', dark: 'bg-cocoa-900' }[tone];
  const ink = tone === 'dark' ? color.white : color.ink;
  const rot = icon === 'right' ? -90 : icon === 'left' ? 90 : open ? 180 : 0;
  const glyph =
    icon === 'close' ? (
      <Close size={size * 0.36} color={ink} />
    ) : (
      <View style={{ transform: [{ rotate: `${rot}deg` }] }}>
        <ChevronDown size={size * 0.5} color={ink} />
      </View>
    );
  const box = `items-center justify-center rounded-full border border-cocoa-900 ${bg}`;
  // Without onPress it is only a picture inside a bigger button or link (no nested buttons).
  if (!onPress) {
    return (
      <View accessibilityElementsHidden importantForAccessibility="no" style={{ width: size, height: size }} className={box}>
        {glyph}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={open === undefined ? undefined : { expanded: open }}
      aria-expanded={open}
      onPress={onPress}
      testID={testID}
      hitSlop={6}
      style={{ width: size, height: size }}
      className={box}
    >
      {glyph}
    </Pressable>
  );
}

/** Underlined text link (inline actions such as "แก้ไข", "ใช้เวลาแนะนำ"). Sky underline. */
export function TextLink({ label, href, onPress, tone = 'ink', size = 'small', testID }: { label: string; href?: Href; onPress?: () => void; tone?: 'ink' | 'white' | 'muted'; size?: 'caption' | 'small' | 'body'; testID?: string }) {
  const t = (
    <Text variant={size} tone={tone} className="underline decoration-sky-500" style={{ textDecorationColor: color.sky }}>
      {label}
    </Text>
  );
  return href ? (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" testID={testID} hitSlop={6} className="-my-[11px] min-h-[44px] justify-center">
        {t}
      </Pressable>
    </Link>
  ) : (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} hitSlop={6} className="-my-[11px] min-h-[44px] justify-center">
      {t}
    </Pressable>
  );
}
