import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { Dimensions, Platform, Pressable, View, type ViewProps } from 'react-native';

import { webTransition } from './motion';
import { hardShadow, onDarkSurface } from './tokens';

const PHONE_QUERY = '(max-width: 767px)';
let isPhoneCache = false;
let phoneSubscribed = false;
let phoneCleanup: (() => void) | null = null;
const phoneListeners = new Set<() => void>();

function notifyPhone() {
  for (const fn of phoneListeners) fn();
}

function readPhoneSnapshot(): boolean {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(PHONE_QUERY).matches;
  }
  return Dimensions.get('window').width < 768;
}

function subscribePhone(listener: () => void): () => void {
  phoneListeners.add(listener);
  if (!phoneSubscribed) {
    phoneSubscribed = true;
    isPhoneCache = readPhoneSnapshot();
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia(PHONE_QUERY);
      const onChange = (e: MediaQueryListEvent) => {
        if (isPhoneCache !== e.matches) {
          isPhoneCache = e.matches;
          notifyPhone();
        }
      };
      mql.addEventListener('change', onChange);
      phoneCleanup = () => mql.removeEventListener('change', onChange);
    } else if (typeof Dimensions.addEventListener === 'function') {
      const sub = Dimensions.addEventListener('change', ({ window: w }: { window: { width: number } }) => {
        const next = w.width < 768;
        if (isPhoneCache !== next) {
          isPhoneCache = next;
          notifyPhone();
        }
      });
      phoneCleanup = () => sub.remove?.();
    }
  }
  return () => {
    phoneListeners.delete(listener);
    if (phoneListeners.size === 0 && phoneSubscribed) {
      phoneCleanup?.();
      phoneCleanup = null;
      phoneSubscribed = false;
    }
  };
}

function useSharedIsPhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => (phoneSubscribed ? isPhoneCache : readPhoneSnapshot()),
    () => false,
  );
}

/**
 * Cards and panels. "Same card type = same design everywhere": pick the tone by what the card IS,
 * not by the page it sits on.
 * - white:  lesson cards, info cards, forms (outlined, hard shadow)
 * - cream:  practice rows, banners, notebook filled, calendar panel (hive 200)
 * - honey:  the one highlighted card in a group (plan card, ภาค ข card)
 * - cocoa:  dark blocks (analysis, cheer slider, footer, ภาค ค card)
 * - sky:    the open / current row only (selection colour)
 */
export type CardTone = 'white' | 'cream' | 'honey' | 'cocoa' | 'sky';
export type CardSize = 'panel' | 'card' | 'box';

const TONE: Record<CardTone, string> = {
  white: 'bg-white',
  cream: 'bg-hive-200',
  honey: 'bg-hive-500',
  cocoa: 'bg-cocoa-900',
  sky: 'bg-sky-100',
};
const RADIUS: Record<CardSize, string> = { panel: 'rounded-[32px] md:rounded-[45px]', card: 'rounded-[30px]', box: 'rounded-[24px]' };
const PAD: Record<CardSize, string> = { panel: 'p-6 md:p-10 lg:p-[60px]', card: 'p-5 md:p-8', box: 'p-5' };

export function Card({
  tone = 'white',
  size = 'card',
  outline = tone !== 'cocoa',
  shadow = outline,
  padded = true,
  className = '',
  children,
  ...rest
}: ViewProps & {
  tone?: CardTone;
  size?: CardSize;
  /** 1.5px cocoa outline (default on, except cocoa blocks). */
  outline?: boolean;
  /** Hard offset shadow under the card, 3 on a phone (default: with the outline). */
  shadow?: boolean;
  padded?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const phone = useSharedIsPhone();
  const y = size === 'box' ? 4 : 5;
  return (
    <View
      {...(tone === 'cocoa' ? onDarkSurface : null)}
      {...rest}
      style={[shadow ? hardShadow(phone ? Math.min(y, 3) : y) : null, rest.style]}
      className={`${TONE[tone]} ${RADIUS[size]} ${padded ? PAD[size] : ''} ${outline ? 'border-[1.5px] border-cocoa-900' : ''} ${className}`}
    >
      {children}
    </View>
  );
}

/** A whole card that is one link (Parts cards, lesson cards). */
export function LinkCard({
  href,
  testID,
  accessibilityLabel,
  children,
  ...card
}: Omit<Parameters<typeof Card>[0], 'children'> & { href: Href; testID?: string; accessibilityLabel?: string; children: ReactNode }) {
  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel={accessibilityLabel} testID={testID} className={card.className}>
        {/* Hover lifts the card and lengthens its shadow; press settles it back (CSS, web only). */}
        {({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => (
          <Card
            {...card}
            className="flex-1"
            style={[
              webTransition('transform, box-shadow', 220),
              hovered && !pressed ? [hardShadow((card.size ?? 'card') === 'box' ? 8 : 9), { transform: [{ translateY: -4 }] }] : null,
              // Touch: the card presses in under the finger.
              pressed ? { transform: [{ scale: 0.97 }] } : null,
              card.style,
            ]}
          >
            {children}
          </Card>
        )}
      </Pressable>
    </Link>
  );
}

/** A thin cocoa divider line (inside cards and lists). */
export function Divider({ tone = 'cocoa', className = '' }: { tone?: 'cocoa' | 'light' | 'white'; className?: string }) {
  const c = { cocoa: 'border-cocoa-900', light: 'border-cocoa-200', white: 'border-white/40' }[tone];
  return <View className={`border-t ${c} ${className}`} />;
}
