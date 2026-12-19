import { type Href, Link } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from 'react-native';

import { CircleButton } from './button';
import { NumberBox } from './input';
import { spaceActivates } from './keys';
import { Sticker } from './art';
import { Text } from './text';
import { webTransition } from './motion';
import { color, hardShadow, onDarkSurface } from './tokens';

/* ------------------------------------------------------------------ switch */

/** On/off switch (64x36): white track with a cocoa knob; on = sky track. */
export function Switch({ value, onChange, accessibilityLabel, disabled, testID }: { value: boolean; onChange: (v: boolean) => void; accessibilityLabel: string; disabled?: boolean; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      disabled={disabled}
      onPress={() => onChange(!value)}
      {...spaceActivates(() => onChange(!value), disabled)}
      testID={testID}
      hitSlop={6}
      style={webTransition('background-color', 250)}
      className={`h-9 w-16 justify-center rounded-full border border-cocoa-900 ${value ? 'bg-sky-500' : 'bg-white'} ${disabled ? 'opacity-40' : ''}`}
    >
      {/* the knob slides with a small overshoot at the end (Framer-style spring) */}
      <View style={[{ transform: [{ translateX: value ? 30 : 4 }] }, webTransition('transform', 320), SPRING_EASE]} className="h-[26px] w-[26px] rounded-full bg-cocoa-900" />
    </Pressable>
  );
}

const SPRING_EASE = { transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)' } as object;

/* ------------------------------------------------------------------ toast */

/** The toast pill (bottom of the screen): cocoa for info, red for errors, with a close button. */
export function ToastView({ text, tone = 'info', onClose, testID = 'kru-toast' }: { text: string; tone?: 'info' | 'error'; onClose: () => void; testID?: string }) {
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={hardShadow(4, color.ink)}
      className={`max-w-[560px] flex-row items-center gap-3 rounded-[18px] border border-cocoa-ink px-5 py-3 ${tone === 'error' ? 'bg-danger' : 'bg-cocoa-900'}`}
    >
      <Text weight="medium" tone="white" className="flex-1">
        {text}
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="ปิดข้อความ" onPress={onClose} hitSlop={12} className="h-8 w-8 items-center justify-center rounded-full bg-white/20">
        <Text tone="white" weight="bold">
          ×
        </Text>
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ filter bar + tabs */

/**
 * The dark filter bar (ภาค page: Overall / English / Analysis / Good teacher). Cocoa bar, the
 * picked item is a sky block. Phones get two rows of two, so no item hides past the edge.
 */
export function FilterBar<V extends string>({ items, value, onChange, testID }: { items: { id: V; label: string }[]; value: V; onChange: (v: V) => void; testID?: string }) {
  return (
    <View testID={testID} accessibilityRole="tablist" {...onDarkSurface} className="rounded-[24px] bg-cocoa-900 p-2 md:rounded-[34px]">
      <View className="flex-row flex-wrap gap-1">
        {items.map((it) => {
          const on = it.id === value;
          return (
            <Pressable
              key={it.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              aria-selected={on}
              onPress={() => onChange(it.id)}
              {...spaceActivates(() => onChange(it.id))}
              className={`min-h-[48px] min-w-[45%] flex-1 items-center justify-center rounded-[18px] px-3 sm:min-w-0 sm:px-5 md:min-h-[60px] md:rounded-[28px] ${on ? 'bg-sky-500' : 'active:bg-white/10'}`}
            >
              <Text variant="h4" tone={on ? 'ink' : 'white'} className="whitespace-nowrap">
                {it.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Light tabs with counts (All lessons "All 12", history "ผ่านแล้ว 8"). Picked = sky. */
export function Tabs<V extends string>({ items, value, onChange, testID }: { items: { id: V; label: string; count?: number | string }[]; value: V; onChange: (v: V) => void; testID?: string }) {
  return (
    <View testID={testID} accessibilityRole="tablist" className="flex-row flex-wrap gap-2">
      {items.map((it) => {
        const on = it.id === value;
        return (
          <Pressable
            key={it.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            aria-selected={on}
            onPress={() => onChange(it.id)}
            {...spaceActivates(() => onChange(it.id))}
            className={`min-h-[44px] flex-row items-center gap-2 rounded-full border border-cocoa-900 px-4 ${on ? 'bg-sky-500' : 'bg-white active:bg-hive-200'}`}
          >
            <Text variant="small" weight="medium">
              {it.label}
            </Text>
            {it.count !== undefined && it.count !== '' ? (
              <Text variant="caption" tone="muted">
                {it.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ accordion */

/**
 * Numbered accordion row (practice groups "01 ชุดใหม่", FAQ). Closed rows are cream; the open row
 * is sky (selection colour). With `href`-style rows pass `onPress` and no children: the toggle
 * shows a right arrow.
 */
export function NumberedRow({
  n,
  title,
  meta,
  open,
  onPress,
  href,
  children,
  testID,
}: {
  n?: string;
  title: string;
  meta?: string;
  open?: boolean;
  onPress?: () => void;
  /** A row that goes to another page (right arrow) instead of opening. */
  href?: Href;
  children?: ReactNode;
  testID?: string;
}) {
  const expandable = children !== undefined;
  const head = (
    <>
      <View className="flex-1 flex-row flex-wrap items-center gap-x-4 gap-y-1 md:gap-x-6">
        {n ? <Text variant="num">{n}</Text> : null}
        <Text variant="h3">{title}</Text>
        {meta ? <Text variant="lead">{meta}</Text> : null}
      </View>
      <CircleButton icon={expandable ? 'down' : 'right'} open={open} size={52} tone={open ? 'cream' : 'white'} accessibilityLabel={title} />
    </>
  );
  const box = `rounded-[30px] border border-cocoa-900 px-5 py-5 md:rounded-[45px] md:px-[60px] md:py-[34px] ${open ? 'bg-sky-500' : 'bg-hive-200'}`;
  if (href) {
    return (
      <Link href={href} asChild>
        <Pressable testID={testID} accessibilityRole="link" accessibilityLabel={meta ? `${title} ${meta}` : title} style={hardShadow(5)} className={`${box} flex-row items-center justify-between gap-4 active:opacity-90`}>
          {head}
        </Pressable>
      </Link>
    );
  }
  return (
    <View testID={testID} style={hardShadow(5)} className={box}>
      <Pressable accessibilityRole="button" accessibilityState={expandable ? { expanded: !!open } : undefined} aria-expanded={expandable ? !!open : undefined} onPress={onPress} className="flex-row items-center justify-between gap-4">
        {head}
      </Pressable>
      {expandable && open ? <View className="mt-5 gap-4 border-t border-cocoa-ink pt-5 md:mt-7 md:pt-7">{children}</View> : null}
    </View>
  );
}

/** FAQ item: white outlined, cream when open, down/up arrow. */
export function FaqItem({ q, a, open, onPress }: { q: string; a: string; open: boolean; onPress: () => void }) {
  return (
    <View style={hardShadow(5)} className={`rounded-[30px] border border-cocoa-900 px-5 md:px-10 ${open ? 'bg-hive-200' : 'bg-white'}`}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={onPress} className="flex-row items-center justify-between gap-4 py-5 md:py-7">
        <Text variant="h4" className="flex-1">
          {q}
        </Text>
        <CircleButton icon="down" open={open} size={48} accessibilityLabel={q} />
      </Pressable>
      {open ? (
        <View className="border-t border-cocoa-900 pb-6 pt-5">
          <Text variant="lead">{a}</Text>
        </View>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ popup */

/**
 * Popup (calendar "เพิ่มในปฏิทิน", submit confirm): white rounded card with a cocoa outline over a
 * faded black backdrop covering the whole page. Backdrop tap and the close button call onClose.
 */
export function Popup({ visible, onClose, title, children, testID, width = 560 }: { visible: boolean; onClose: () => void; title: string; children: ReactNode; testID?: string; width?: number }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} accessibilityLabel={title}>
      <View className="flex-1 items-center justify-center p-4">
        <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ backgroundColor: color.backdrop }} className="absolute inset-0" />
        <View
          testID={testID}
          accessibilityViewIsModal
          aria-label={title}
          style={[{ maxWidth: width }, hardShadow(6)]}
          className="max-h-[92%] w-full rounded-[30px] border border-cocoa-900 bg-white"
        >
          <ScrollView contentContainerClassName="gap-5 p-6 md:p-8">
            <View className="flex-row items-center justify-between gap-4">
              <Text variant="h3" className="flex-1">
                {title}
              </Text>
              <CircleButton icon="close" onPress={onClose} size={44} accessibilityLabel="ปิด" />
            </View>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/* ------------------------------------------------------------------ timer row (T3) */

/**
 * Practice timer, design T3: one row - switch, "จับเวลา", a typed minutes box (no -/+), "นาที", the
 * suggestion, and the start action on the right. A full set shows its fixed time, locked.
 */
export function TimerRow({
  mode,
  on,
  onToggle,
  minutes,
  onMinutes,
  invalid,
  hint,
  lockedNote,
  action,
}: {
  mode: 'adjustable' | 'locked';
  on: boolean;
  onToggle: (v: boolean) => void;
  minutes: string;
  onMinutes: (v: string) => void;
  invalid?: boolean;
  hint?: ReactNode;
  lockedNote?: string;
  action?: ReactNode;
}) {
  return (
    <View testID="timer-row" className="flex-row flex-wrap items-center justify-between gap-4 rounded-[30px] bg-hive-200 px-5 py-5 md:px-6">
      <View className="min-w-[200px] flex-1 flex-row flex-wrap items-center gap-3">
        {mode === 'locked' ? (
          <>
            <Text variant="h4">เวลาทำข้อสอบ</Text>
            <Text variant="h3">{minutes} นาที</Text>
            {lockedNote ? (
              <Text variant="caption" tone="muted">
                {lockedNote}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            {/* Kept in pairs, so a narrow screen wraps between them, never inside one. */}
            <View className="flex-row items-center gap-3">
              <Switch value={on} onChange={onToggle} accessibilityLabel="จับเวลา" testID="timer-switch" />
              <Text variant="h4">จับเวลา</Text>
            </View>
            <View className="flex-row items-center gap-3">
              <NumberBox value={minutes} onChange={onMinutes} disabled={!on} invalid={invalid && on} accessibilityLabel="จำนวนนาที" testID="timer-minutes" />
              <Text variant="body">นาที</Text>
            </View>
            {hint}
          </>
        )}
      </View>
      {action}
    </View>
  );
}

/* ------------------------------------------------------------------ slider (cheer quotes) */

/** The dark cheer-up slider: one quote bubble at a time with arrows and dots. */
export function QuoteSlider({ quotes, testID }: { quotes: readonly (readonly [string, string])[]; testID?: string }) {
  const [i, setI] = useState(0);
  const go = (d: number) => setI((x) => (x + d + quotes.length) % quotes.length);
  const [text, who] = quotes[i]!;
  return (
    <View testID={testID} {...onDarkSurface} className="gap-8 rounded-[32px] bg-cocoa-900 px-5 py-10 md:rounded-[45px] md:px-16 md:py-[70px]">
      <View className="gap-4">
        <View className="rounded-[30px] border border-hive-500 px-6 py-8 md:rounded-[45px] md:px-12 md:py-10">
          <Text variant="lead" tone="white" className="md:text-[26px] md:leading-[40px]">
            “{text}”
          </Text>
        </View>
        <View className="pl-6 md:pl-12">
          <Text variant="h4" tone="honey">
            {who}
          </Text>
          <Text variant="small" tone="white">
            กำลังใจจาก BeeReady
          </Text>
        </View>
      </View>
      <View className="flex-row items-center justify-between self-center" style={{ width: '100%', maxWidth: 560 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="กำลังใจก่อนหน้า" onPress={() => go(-1)} hitSlop={10} className="h-11 w-11 items-center justify-center">
          <Text variant="h3" tone="white">
            ←
          </Text>
        </Pressable>
        <View className="flex-row gap-3" accessibilityLabel={`${i + 1} จาก ${quotes.length}`}>
          {quotes.map((_, j) => (
            <Pressable key={j} accessibilityRole="button" accessibilityLabel={`กำลังใจที่ ${j + 1}`} onPress={() => setI(j)} hitSlop={6}>
              <Text variant="h4" tone={j === i ? 'white' : 'white70'} style={j === i ? { color: color.sky } : undefined}>
                ✦
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="กำลังใจถัดไป" onPress={() => go(1)} hitSlop={10} className="h-11 w-11 items-center justify-center">
          <Text variant="h3" tone="white">
            →
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ loading + error */

/** Centred spinner with a caption. */
export function Loading({ label = 'กำลังโหลด…' }: { label?: string }) {
  return (
    <View className="items-center justify-center gap-3 py-16">
      <ActivityIndicator color={color.cocoa} />
      <Text variant="small" tone="muted">
        {label}
      </Text>
    </View>
  );
}

/** What went wrong, with a retry button. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View className="items-center gap-4 py-16">
      <Sticker name="state-error-cloud" size={96} />
      {/* Announced when it appears (a load failed after the page was shown); the retry stays outside it. */}
      <Text className="text-center" accessibilityRole="alert" accessibilityLiveRegion="assertive">
        {message}
      </Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} className="min-h-[48px] justify-center rounded-[14px] border border-cocoa-900 bg-white px-6 active:bg-hive-200">
          <Text weight="medium">ลองอีกครั้ง</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * An empty list: a small picture, a heading that names what's missing, a line on what goes here,
 * and the next step. `kind="no-results"` is for a filter that matched nothing (no picture, and the
 * action usually clears the filter); a load failure uses ErrorState instead.
 */
export function EmptyState({
  title,
  description,
  action,
  art,
  kind = 'empty',
  testID,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  art?: ReactNode;
  kind?: 'empty' | 'no-results';
  testID?: string;
}) {
  return (
    <View testID={testID} className="items-center gap-3 rounded-[24px] border border-dashed border-cocoa-200 bg-white px-6 py-10">
      {kind === 'empty' && art ? <View className="mb-1">{art}</View> : null}
      <Text variant="h4" className="text-center">
        {title}
      </Text>
      {description ? (
        <Text tone="muted" className="max-w-[460px] text-center">
          {description}
        </Text>
      ) : null}
      {action ? <View className="mt-2">{action}</View> : null}
    </View>
  );
}
