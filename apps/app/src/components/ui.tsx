import { mathRuns } from '@beeready/shared';
import { Fragment, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  type PressableProps,
  ScrollView,
  type ScrollViewProps,
  Text,
  type TextProps,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { drawMath } from './math-text';

/**
 * BeeReady UI kit. Rules: Thai-first text through <T>, sentence-case labels (never ALL CAPS),
 * phone first at 360 px, tablet via Tailwind `md:` classes (CSS media queries on web).
 */

// On web NativeWind emits utilities as CSS classes in one stylesheet, ordered by Tailwind rather than
// by className order, so a default like `text-base` would beat `text-2xl` and `text-ink-900` would
// beat `text-ink-500`. Defaults are therefore added only when the caller sets none of their own.
const SIZE_TOKEN = /(^|\s)text-(xs|sm|base|lg|xl|[2-9]xl)(\s|$)/;
const COLOR_TOKEN = /(^|\s)text-(white|black|transparent|navy|honey|ink|ok|bad|line|cream)(-\d+)?(\/\d+)?(\s|$)/;

/** `fallback` unless `className` already has a class matching `token` (see the note above). */
function unless(className: string, token: RegExp, fallback: string): string {
  return token.test(className) ? '' : fallback;
}

/** Default Thai text classes merged with the caller's (size and colour only when not given). */
export function textClasses(className = ''): string {
  return `font-thai ${SIZE_TOKEN.test(className) ? '' : 'text-base '}${COLOR_TOKEN.test(className) ? '' : 'text-ink-900 '}${className}`;
}

/** Thai-first text: the Thai font, ink colour and a Thai-friendly line height (see tailwind fontSize). */
export function T({ className = '', ...props }: TextProps & { className?: string }) {
  return <Text className={textClasses(className)} {...props} />;
}

/** Text with **key term** markup: the term is shown bold on a honey highlight (same size as the text). */
export function RichText({ text, className = '', testID }: { text: string; className?: string; testID?: string }) {
  return (
    <T className={className} testID={testID}>
      {mathRuns(text).map((run, i) =>
        run.highlight ? (
          <Text key={i} className="rounded bg-honey-200 px-1 font-bold text-navy-900">
            {drawMath(run.parts, className)}
          </Text>
        ) : (
          <Fragment key={i}>{drawMath(run.parts, className)}</Fragment>
        ),
      )}
    </T>
  );
}

type ButtonVariant = 'primary' | 'honey' | 'ghost' | 'ok' | 'bad' | 'plain' | 'google';
type ButtonProps = PressableProps & {
  className?: string;
  textClassName?: string;
  label: string;
  variant?: ButtonVariant;
  size?: 'md' | 'lg';
  busy?: boolean;
  icon?: ReactNode;
};

const VARIANT: Record<ButtonVariant, { box: string; text: string; spinner: string }> = {
  primary: { box: 'bg-navy-800 active:bg-navy-900', text: 'text-white', spinner: '#fff' },
  honey: { box: 'bg-honey-400 active:bg-honey-500', text: 'text-navy-900', spinner: '#0C1633' },
  ghost: { box: 'border-2 border-ink-100 bg-white active:bg-navy-50', text: 'text-navy-800', spinner: '#14224A' },
  ok: { box: 'bg-ok-500 active:bg-ok-700', text: 'text-white', spinner: '#fff' },
  bad: { box: 'bg-bad-500 active:bg-bad-700', text: 'text-white', spinner: '#fff' },
  plain: { box: 'bg-transparent active:bg-navy-50', text: 'text-navy-700', spinner: '#14224A' },
  google: { box: 'border border-ink-300 bg-white active:bg-navy-50', text: 'text-ink-900', spinner: '#14224A' },
};

/** React 19: `ref` arrives as a normal prop (Link asChild relies on it) and is spread onto Pressable. */
export function Button({
  className = '',
  textClassName = '',
  label,
  variant = 'primary',
  size = 'md',
  busy,
  disabled,
  icon,
  ...props
}: ButtonProps) {
  const v = VARIANT[variant];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      className={`flex-row items-center justify-center gap-2 rounded-2xl ${unless(className, /(^|\s)px-/, 'px-5')} ${
        size === 'lg' ? 'min-h-14 py-3' : 'min-h-12 py-2'
      } ${off && !busy ? 'opacity-40' : ''} ${v.box} ${className}`}
      {...props}
    >
      {busy ? <ActivityIndicator color={v.spinner} /> : icon}
      <T className={`font-bold ${size === 'lg' ? 'text-lg' : 'text-base'} ${v.text} ${textClassName}`}>{label}</T>
    </Pressable>
  );
}

/** Small round icon button (close, flag, hint, grid). Always pass an accessibilityLabel. */
export function IconButton({
  children,
  className = '',
  ...props
}: PressableProps & { children: ReactNode; className?: string; accessibilityLabel: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={8}
      className={`h-11 w-11 items-center justify-center rounded-full active:bg-navy-50 ${className}`}
      {...props}
    >
      {children}
    </Pressable>
  );
}

export function Card({ className = '', children, testID }: { className?: string; children: ReactNode; testID?: string }) {
  return (
    <View
      testID={testID}
      className={`rounded-3xl border border-ink-100 ${unless(className, /(^|\s)bg-/, 'bg-white')} ${unless(className, /(^|\s)p-/, 'p-5')} ${className}`}
    >
      {children}
    </View>
  );
}

/** Thin progress bar, value 0..1. */
export function ProgressBar({
  value,
  className = '',
  barClassName = 'bg-honey-400',
  testID,
  label = 'ความคืบหน้า',
}: {
  value: number;
  className?: string;
  barClassName?: string;
  testID?: string;
  /** Accessible name (screen readers announce it with the percentage). */
  label?: string;
}) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      className={`h-2.5 flex-1 overflow-hidden rounded-full bg-ink-100 ${className}`}
    >
      <View className={`h-full rounded-full ${barClassName}`} style={{ width: `${pct}%` }} />
    </View>
  );
}

export function Chip({ label, className = '', textClassName = '' }: { label: string; className?: string; textClassName?: string }) {
  return (
    <View className={`self-start rounded-full ${unless(className, /(^|\s)bg-/, 'bg-navy-50')} px-3 py-0.5 ${className}`}>
      <T className={`text-xs font-bold ${unless(textClassName, COLOR_TOKEN, 'text-navy-700')} ${textClassName}`}>{label}</T>
    </View>
  );
}

/**
 * Page frame: safe area, warm background, a centred column.
 * width "lesson" = ~600 px column (lessons, onboarding); "wide" = up to 1100 px (home, mock exam on tablet).
 * `footer` is pinned to the bottom (the big bottom button), inside the same column.
 * `bottom` goes under the footer, full width, inside the bottom safe area (the consent banner).
 */
export function Screen({
  children,
  footer,
  bottom,
  header,
  width = 'lesson',
  scroll = true,
  className = '',
  inTabs = false,
  testID,
  scrollProps,
}: {
  children: ReactNode;
  footer?: ReactNode;
  bottom?: ReactNode;
  header?: ReactNode;
  width?: 'lesson' | 'wide';
  scroll?: boolean;
  className?: string;
  /** Inside the tab layout: the tab bar already handles the bottom safe area. */
  inTabs?: boolean;
  testID?: string;
  /** For the page's ScrollView (when `scroll`), e.g. to follow scrolling. */
  scrollProps?: Pick<ScrollViewProps, 'onScroll' | 'onLayout' | 'scrollEventThrottle'>;
}) {
  const column = width === 'lesson' ? 'max-w-[600px]' : 'max-w-[1100px]';
  return (
    <SafeAreaView testID={testID} className="flex-1 bg-cream" edges={inTabs ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}>
      {header ? <View className={`mx-auto w-full ${column} px-4`}>{header}</View> : null}
      {scroll ? (
        <ScrollView
          {...scrollProps}
          className="flex-1"
          contentContainerClassName={`mx-auto w-full ${column} grow px-4 pb-6 ${className}`}
        >
          {children}
        </ScrollView>
      ) : (
        <View className={`mx-auto w-full flex-1 ${column} px-4 ${className}`}>{children}</View>
      )}
      {footer ? (
        <View className="border-t border-ink-100 bg-cream">
          <View className={`mx-auto w-full ${column} px-4 py-3`}>{footer}</View>
        </View>
      ) : null}
      {bottom}
    </SafeAreaView>
  );
}

/**
 * Modal panel. "sheet" slides up from the bottom (phone) and is centred on tablet; "dialog" is centred.
 * Backdrop press and the Android back button call onClose.
 */
export function Sheet({
  visible,
  onClose,
  children,
  kind = 'sheet',
  testID,
  label,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  kind?: 'sheet' | 'dialog';
  testID?: string;
  label?: string;
}) {
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className={`flex-1 ${kind === 'sheet' ? 'justify-end md:justify-center' : 'justify-center'} items-center`}>
        <Pressable
          accessibilityLabel="ปิด"
          onPress={onClose}
          className="absolute inset-0 bg-navy-900/50"
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          aria-label={label}
          className={`${kind === 'sheet' ? 'w-full' : ''} max-w-[600px] bg-white p-5 ${
            kind === 'sheet' ? 'rounded-t-3xl pb-8 md:rounded-3xl md:pb-5' : 'w-[92%] rounded-3xl'
          }`}
        >
          {children}
        </View>
      </View>
    </Modal>
  );
}

/** Centered spinner with an optional caption, for pack loading. */
export function Loading({ label = 'กำลังโหลด…' }: { label?: string }) {
  return (
    <View className="flex-1 items-center justify-center gap-3 py-16">
      <ActivityIndicator color="#14224A" />
      <T className="text-sm text-ink-500">{label}</T>
    </View>
  );
}

/** Error state with retry. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View className="items-center gap-3 py-16">
      <T className="text-center text-ink-700">{message}</T>
      {onRetry ? <Button variant="ghost" label="ลองอีกครั้ง" onPress={onRetry} /> : null}
    </View>
  );
}
