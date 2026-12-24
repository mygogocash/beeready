import { type Href, Link } from 'expo-router';
import { type ReactNode, cloneElement, isValidElement, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import { CircleButton } from './button';
import { SupportLink } from './support';
import { NumberBox } from './input';
import { spaceActivates } from './keys';
import { Sticker } from './art';
import { Text } from './text';
import { InView, Pop, webTransition } from './motion';
import { color, hardShadow, onDarkSurface, useHardShadow } from './tokens';

/** Taps answer with a quick press-in (touch screens have no hover), colour changes fade. */
const PRESS = webTransition('transform, background-color, opacity', 160);

/* ------------------------------------------------------------------ switch */

/** On/off switch (64x36): white track with a cocoa knob; on = sky track. `small` (44x24) for optional view settings inside a page. */
export function Switch({ value, onChange, accessibilityLabel, disabled, testID, small }: { small?: boolean; value: boolean; onChange: (v: boolean) => void; accessibilityLabel: string; disabled?: boolean; testID?: string }) {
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
      hitSlop={small ? 10 : 6}
      style={webTransition('background-color', 250)}
      className={`${small ? 'h-6 w-11' : 'h-9 w-16'} justify-center rounded-full border-[1.5px] border-cocoa-900 ${value ? 'bg-sky-100' : 'bg-white'} ${disabled ? 'opacity-40' : ''}`}
    >
      {/* the knob slides with a small overshoot at the end (Framer-style spring) */}
      <View style={[{ transform: [{ translateX: value ? (small ? 21 : 30) : small ? 3 : 4 }] }, webTransition('transform', 320), SPRING_EASE]} className={`${small ? 'h-4 w-4' : 'h-[26px] w-[26px]'} rounded-full bg-cocoa-900`} />
    </Pressable>
  );
}

const SPRING_EASE = { transitionTimingFunction: 'cubic-bezier(.3,1.6,.5,1)' } as object;

/* ------------------------------------------------------------------ toast */

/** The toast pill (bottom of the screen): cocoa for info, red for errors, with a close button. */
export function ToastView({ text, tone = 'info', onClose, testID = 'kru-toast' }: { text: string; tone?: 'info' | 'error'; onClose: () => void; testID?: string }) {
  const drop = useHardShadow();
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={drop(4, color.ink)}
      className={`max-w-[560px] flex-row items-center gap-3 rounded-[18px] border-[1.5px] border-cocoa-ink px-5 py-3 ${tone === 'error' ? 'bg-danger' : 'bg-cocoa-900'}`}
    >
      {/* flex-shrink, not flex-1: in a toast sized by its text, flex-1 gave the text no width on iOS (an empty box with ×). */}
      <Text weight="medium" tone="white" className="flex-shrink">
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
  const narrow = useWindowDimensions().width < 768;
  // Phones (L pick A, 2026-12-20): one row of outlined chips that scrolls sideways to the screen edge; picked = cocoa.
  if (narrow)
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        testID={testID}
        accessibilityRole="tablist"
        className="-mx-4"
        contentContainerClassName="gap-2 px-4 py-1"
      >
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
              style={PRESS}
              className={`min-h-[40px] items-center justify-center rounded-full border-[1.5px] border-cocoa-900 px-4 active:scale-95 ${on ? 'bg-cocoa-900' : 'bg-white active:bg-hive-200'}`}
            >
              <Text variant="small" weight="bold" tone={on ? 'white' : 'ink'} className="whitespace-nowrap">
                {it.label}
              </Text>
            </Pressable>
          );
        })}
        {/* iOS drops the end padding of a sideways row: keep a gap after the last chip (see EdgeRow). */}
        {Platform.OS === 'web' ? null : <View style={{ width: 8 }} />}
      </ScrollView>
    );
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
              className={`min-h-[40px] min-w-[45%] flex-1 items-center justify-center rounded-[14px] px-3 sm:min-w-0 sm:px-4 md:min-h-[44px] md:rounded-[28px] ${on ? 'bg-sky-100' : 'active:bg-white/10'}`}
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
  // Phones: the same chips as FilterBar (L pick A, 2026-12-20: one sideways row, picked = cocoa),
  // so สมุดข้อผิด and บันทึกไว้ match the ภาค page and ทำแล้ว.
  const narrow = useWindowDimensions().width < 768;
  if (narrow)
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} testID={testID} accessibilityRole="tablist" className="-mx-4" contentContainerClassName="gap-2 px-4 py-1">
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
              style={PRESS}
              className={`min-h-[40px] flex-row items-center justify-center gap-1.5 rounded-full border-[1.5px] border-cocoa-900 px-4 active:scale-95 ${on ? 'bg-cocoa-900' : 'bg-white active:bg-hive-200'}`}
            >
              <Text variant="small" weight="bold" tone={on ? 'white' : 'ink'} className="whitespace-nowrap">
                {it.count !== undefined && it.count !== '' ? `${it.label} ${it.count}` : it.label}
              </Text>
            </Pressable>
          );
        })}
        {Platform.OS === 'web' ? null : <View style={{ width: 8 }} />}
      </ScrollView>
    );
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
            className={`min-h-[44px] flex-row items-center gap-2 rounded-full border-[1.5px] border-cocoa-900 px-4 ${on ? 'bg-sky-100' : 'bg-white active:bg-hive-200'}`}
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
  art,
  title,
  meta,
  open,
  onPress,
  href,
  children,
  testID,
}: {
  n?: string;
  /** A picture in place of the number, for rows that are places to go, not steps (L, 2026-12-19). */
  art?: ReactNode;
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
  // Phones (L, 2026-12-20 "way too big"): smaller picture, title over meta, 40px arrow, 3px shadow.
  const narrow = useWindowDimensions().width < 768;
  const head = narrow ? (
    <>
      <View className="flex-1 flex-row items-center gap-3">
        {/* The picture is drawn at the box size (L, 2026-12-21 "icon too small"): a scaled-down
            72px sticker was clamped to the box first, then shrunk again, and sat off centre. */}
        {art ? <View className="h-12 w-12 items-center justify-center">{isValidElement<{ size?: number }>(art) ? cloneElement(art, { size: 48 }) : art}</View> : n ? <Text variant="h3">{n}</Text> : null}
        <View className="flex-1 gap-0.5">
          <Text variant="h4">{title}</Text>
          {meta ? <Text variant="small" tone="muted" numberOfLines={2}>{meta}</Text> : null}
        </View>
      </View>
      {/* Only a sign (the whole row is the button): 32px, its arrow drawn at a readable size. */}
      <CircleButton icon={expandable ? 'down' : 'right'} open={open} size={32} tone={open ? 'cream' : 'white'} accessibilityLabel={title} />
    </>
  ) : (
    <>
      <View className="flex-1 flex-row flex-wrap items-center gap-x-4 gap-y-1 md:gap-x-6">
        {art ?? (n ? <Text variant="num">{n}</Text> : null)}
        <Text variant="h3">{title}</Text>
        {meta ? <Text variant="lead">{meta}</Text> : null}
      </View>
      <CircleButton icon={expandable ? 'down' : 'right'} open={open} size={52} tone={open ? 'cream' : 'white'} accessibilityLabel={title} />
    </>
  );
  const box = `rounded-[22px] border-[1.5px] border-cocoa-900 px-4 py-3 md:rounded-[45px] md:px-[60px] md:py-[34px] ${open ? 'bg-sky-100' : 'bg-hive-200'}`;
  const shadow = hardShadow(narrow ? 3 : 5);
  if (href) {
    return (
      <InView>
        <Link href={href} asChild>
          <Pressable testID={testID} accessibilityRole="link" accessibilityLabel={meta ? `${title} ${meta}` : title} style={{ ...shadow, ...PRESS }} className={`${box} flex-row items-center justify-between gap-4 active:scale-[0.97] active:opacity-90`}>
            {head}
          </Pressable>
        </Link>
      </InView>
    );
  }
  return (
    <InView>
    <View testID={testID} style={shadow} className={box}>
      <Pressable accessibilityRole="button" accessibilityState={expandable ? { expanded: !!open } : undefined} aria-expanded={expandable ? !!open : undefined} onPress={onPress} className="flex-row items-center justify-between gap-3 md:gap-4">
        {head}
      </Pressable>
      {expandable && open ? <View className="mt-5 gap-4 border-t border-cocoa-ink pt-5 md:mt-7 md:pt-7">{children}</View> : null}
    </View>
    </InView>
  );
}

/** FAQ item: white outlined, cream when open, down/up arrow. */
export function FaqItem({ q, a, open, onPress }: { q: string; a: string; open: boolean; onPress: () => void }) {
  // Phones (L, 2026-12-20): a 32px arrow button and the thinner 3px shadow.
  const narrow = useWindowDimensions().width < 768;
  return (
    <InView>
    <View style={hardShadow(narrow ? 3 : 5)} className={`rounded-[30px] border-[1.5px] border-cocoa-900 px-5 md:px-10 ${open ? 'bg-hive-200' : 'bg-white'}`}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={onPress} className="flex-row items-center justify-between gap-4 py-5 md:py-7">
        <Text variant="h4" className="flex-1">
          {q}
        </Text>
        <CircleButton icon="down" open={open} size={narrow ? 32 : 48} accessibilityLabel={q} />
      </Pressable>
      {open ? (
        <View className="border-t border-cocoa-900 pb-6 pt-5">
          <Text variant="lead">{a}</Text>
        </View>
      ) : null}
    </View>
    </InView>
  );
}

/* ------------------------------------------------------------------ popup */

/**
 * Popup (calendar "เพิ่มในปฏิทิน", submit confirm): white rounded card with a cocoa outline over a
 * faded black backdrop covering the whole page. Backdrop tap and the close button call onClose.
 */
export function Popup({ visible, onClose, title, children, testID, width = 560 }: { visible: boolean; onClose: () => void; title: string; children: ReactNode; testID?: string; width?: number }) {
  const drop = useHardShadow();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} accessibilityLabel={title}>
      <View className="flex-1 items-center justify-center p-4">
        <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ backgroundColor: color.backdrop }} className="absolute inset-0" />
        <View
          testID={testID}
          accessibilityViewIsModal
          aria-label={title}
          style={[{ maxWidth: width }, drop(6)]}
          className="max-h-[92%] w-full rounded-[30px] border-[1.5px] border-cocoa-900 bg-white"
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

/**
 * The cheer-up block (L's pick D, "dopamine driven"): the bee says one cheer in a speech bubble on
 * pale sky; "ใช่เลย!" likes it (+1 pops in), "อีกอัน" shows the next one.
 */
export function QuoteSlider({ quotes, testID }: { quotes: readonly (readonly [string, string])[]; testID?: string }) {
  const drop = useHardShadow();
  const [i, setI] = useState(0);
  const [likes, setLikes] = useState(0);
  const [liked, setLiked] = useState<number | null>(null);
  const [text] = quotes[i]!;
  const pill = 'min-h-[40px] flex-row items-center justify-center rounded-full border-[1.5px] border-cocoa-900 px-6';
  return (
    <View testID={testID} style={{ backgroundColor: color.sky100 }} className="gap-6 rounded-[32px] border-[1.5px] border-cocoa-900 px-5 py-8 md:flex-row md:items-center md:gap-10 md:rounded-[45px] md:px-16 md:py-14">
      <View className="items-center md:w-[220px]" accessibilityElementsHidden importantForAccessibility="no">
        <View pointerEvents="none" style={{ position: 'absolute', right: 6, top: -14 }}>
          <Sticker name="prop-hearts" size={72} tilt={-8} />
        </View>
        <Sticker name="bee-thumbs-up" size={200} float />
      </View>
      <View className="flex-1 gap-5">
        <View style={drop(6, color.ink)} className="gap-2 rounded-[32px] border-[1.5px] border-cocoa-900 bg-white px-6 py-7 md:px-11 md:py-9">
          <Text variant="small" weight="bold">
            น้องผึ้งบอกว่า…
          </Text>
          <Text variant="h3" testID={testID ? `${testID}-text` : undefined} accessibilityLiveRegion="polite">
            “{text}”
          </Text>
          <View pointerEvents="none" style={{ position: 'absolute', right: -18, top: -24 }}>
            <Sticker name="reward-sparkles" size={64} />
          </View>
        </View>
        <View className="flex-row flex-wrap items-center gap-3">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: liked === i }}
            onPress={() => {
              if (liked === i) return;
              setLiked(i);
              setLikes((n) => n + 1);
            }}
            testID={testID ? `${testID}-like` : undefined}
            style={{ backgroundColor: color.honey }}
            className={pill}
          >
            <Text variant="body" weight="bold">
              💛 ใช่เลย!
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setI((x) => (x + 1) % quotes.length)}
            testID={testID ? `${testID}-next` : undefined}
            className={`${pill} bg-white`}
          >
            <Text variant="body" weight="bold">
              ✨ อีกอัน
            </Text>
          </Pressable>
          {likes > 0 ? (
            <Pop trigger={likes}>
              <Text variant="body" weight="bold" testID={testID ? `${testID}-likes` : undefined}>
                +1 กำลังใจ · วันนี้คุณกดใจแล้ว {likes} ครั้ง
              </Text>
            </Pop>
          ) : null}
        </View>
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
export function ErrorState({ message, onRetry, backTo }: { message: string; onRetry?: () => void; backTo?: Href }) {
  return (
    <View className="items-center gap-4 py-16">
      <Sticker name="state-error-cloud" size={96} />
      {/* Announced when it appears (a load failed after the page was shown); the retry stays outside it. */}
      <Text className="text-center" accessibilityRole="alert" accessibilityLiveRegion="assertive">
        {message}
      </Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} className="min-h-[44px] justify-center rounded-[12px] border-[1.5px] border-cocoa-900 bg-white px-6 active:bg-hive-200">
          <Text weight="medium">ลองอีกครั้ง</Text>
        </Pressable>
      ) : null}
      {backTo ? (
        <Link href={backTo} asChild>
          <Pressable accessibilityRole="link" className="min-h-[44px] justify-center rounded-[12px] border-[1.5px] border-cocoa-900 bg-white px-6 active:bg-hive-200">
            <Text weight="medium">กลับหน้าหลัก</Text>
          </Pressable>
        </Link>
      ) : null}
      <SupportLink lead="ยังไม่หาย?" />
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
