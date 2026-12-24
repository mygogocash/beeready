import { mathRuns } from '@beeready/shared';
import { Link } from 'expo-router';
import { Fragment, type ReactNode, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';

import { webTransition } from '@/components/bee/motion';
import { pick } from '@/components/bee/pick';
import { Fx, Shine } from '@/components/free/motion';
import { T } from '@/components/free/text';
import { drawMath, mathText } from '@/components/math-text';

import { C } from './tokens';

/** Header: the BeeReady logo and the "free, no sign-up" pill. */
export function FreeHeader() {
  const logo = (
    <Image source={require('../../../assets/free/logo.png')} accessibilityLabel="BeeReady" style={{ width: 138, height: 38 }} resizeMode="contain" />
  );
  return (
    <View className="flex-row items-center justify-between py-5">
      {Platform.OS === 'web' ? (
        <a href="/" aria-label="BeeReady หน้าแรก" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none', cursor: 'pointer' }}>
          {logo}
        </a>
      ) : (
        <Link href="/kru" asChild>
          <Pressable accessibilityRole="link" accessibilityLabel="BeeReady หน้าแรก">
            {logo}
          </Pressable>
        </Link>
      )}
      <View style={{ backgroundColor: C.honey, borderColor: C.cocoa }} className="rounded-full border-[1.5px] px-3.5 py-1.5">
        <T className="text-sm font-bold" style={{ color: C.cocoa }}>ลองฟรี ไม่ต้องสมัคร</T>
      </View>
    </View>
  );
}

export function Bee({ size }: { size: number }) {
  return <Image source={pick(require('../../../assets/free/bee.svg'), require('../../../assets/free/bee.webp'))} style={{ width: size, height: size * 0.834 }} resizeMode="contain" accessibilityElementsHidden />;
}

export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <View style={{ backgroundColor: C.honey }} className={`self-start rounded-md px-2.5 py-0.5 ${className}`}>
      <T className="text-sm font-bold" style={{ color: C.cocoa }}>{children}</T>
    </View>
  );
}

/** Cocoa solid button (primary) or outlined (ghost); 56 px high for a thumb. */
export function FreeButton({
  label,
  onPress,
  variant = 'solid',
  disabled,
  testID,
  className = '',
  shine,
}: {
  label: string;
  onPress?: () => void;
  variant?: 'solid' | 'ghost' | 'honey';
  disabled?: boolean;
  testID?: string;
  className?: string;
  /** A sheen sweeps across it every few seconds (the one main action on a screen). */
  shine?: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  const bg = variant === 'solid' ? C.cocoa : variant === 'honey' ? C.honey : 'transparent';
  const fg = variant === 'solid' ? '#fff' : C.cocoa;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      // A plain style object: with a className, NativeWind drops a style function on the web,
      // which left these buttons with no fill (PR 75 to 76).
      style={{ backgroundColor: bg, borderColor: C.cocoa, borderWidth: variant === 'solid' ? 0 : 2, opacity: disabled ? 0.4 : 1, transform: [{ scale: pressed && !disabled ? 0.97 : 1 }], ...webTransition('transform, opacity, background-color', 160), ...(variant === 'honey' ? { boxShadow: `0 4px 0 ${C.cocoa}` } : null), ...(shine ? { overflow: 'hidden' as const } : null) }}
      className={`min-h-11 items-center justify-center rounded-xl px-5 ${className}`}
    >
      <Text className="font-body text-base font-bold" style={{ color: fg }}>{label}</Text>
      {shine && !disabled ? <Shine /> : null}
    </Pressable>
  );
}

/** Prompt with the **key term** highlighted, plus the optional passage; tables go through QuestionBody. */
export function Prompt({ passage, prompt }: { passage?: string; prompt: string }) {
  return (
    <View className="gap-3">
      {passage ? (
        <View style={{ backgroundColor: C.card }} className="rounded-2xl p-4">
          <T className="text-base" style={{ color: C.cocoa }} {...mathText(passage, 'text-base', { color: C.cocoa })} />
        </View>
      ) : null}
      <T className="text-lg font-bold" style={{ color: C.cocoa }} testID="free-prompt">
        {mathRuns(prompt).map((run, i) =>
          run.highlight ? (
            <Text key={i} style={{ backgroundColor: C.honeySoft, borderRadius: 4 }} className="px-1 font-bold">{drawMath(run.parts, 'text-lg font-bold', { color: C.cocoa })}</Text>
          ) : (
            <Fragment key={i}>{drawMath(run.parts, 'text-lg font-bold', { color: C.cocoa })}</Fragment>
          ),
        )}
      </T>
    </View>
  );
}

/** One answer row, text only: Thai letter and text; the picked one gets the sky tag. 64 px high so a thumb lands easily. */
export function ChoiceRow({ letter, text, picked, onPress, testID }: { letter: string; text: string; picked: boolean; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: picked, selected: picked }}
      aria-checked={picked}
      testID={testID}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-4 px-1.5 py-2"
    >
      <T className="w-6 text-base font-bold" style={{ color: C.muted }}>{letter}</T>
      {picked ? (
        <Fx key="picked" kind="pick" style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ position: 'relative', flexShrink: 1 }}>
            <T className="rounded-lg px-3 py-1.5 text-base font-bold" style={{ color: C.cocoa, backgroundColor: C.skyPale, ...webTransition('background-color', 200) }} {...mathText(text, 'text-base', { color: C.cocoa })} />
          </View>
        </Fx>
      ) : (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <T className="rounded-lg px-3 py-1.5 text-base" style={{ color: C.cocoa, backgroundColor: 'transparent', ...webTransition('background-color', 200) }} {...mathText(text, 'text-base', { color: C.cocoa })} />
        </View>
      )}
    </Pressable>
  );
}
