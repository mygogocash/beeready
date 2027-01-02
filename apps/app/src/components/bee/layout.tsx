import { SITE_CONFIG } from '@beeready/shared';
import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { useCopyrightLine } from '@/lib/copyright';
import { openLineOa } from '@/lib/support';

import { Art, type ArtName, BrandMark } from './art';
import { ChevronDown } from './icons';
import { spaceActivates } from './keys';
import { Text } from './text';
import { color, onDarkSurface, useHardShadow } from './tokens';

/**
 * Page-level pieces: header bar, avatar menu, footer, section heading, the ภาค banner, the lesson
 * banner, the info-page hero and the dark panel. All responsive: one column on phones, the
 * designed 1440 layout from `lg`.
 */

/** Width of every page's content column (1120 at desktop, L 2026-12-19: narrower, standard size) with side padding. */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[1184px] px-4 md:px-8';

function LogoLink({ homeHref, fullReload, children }: { homeHref: Href; fullReload?: boolean; children: ReactNode }) {
  if (Platform.OS === 'web' && fullReload) {
    return (
      <a
        href={String(homeHref)}
        aria-label="BeeReady หน้าแรก"
        style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none', cursor: 'pointer' }}
      >
        {children}
      </a>
    );
  }
  return (
    <Link href={homeHref} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel="BeeReady หน้าแรก">
        {children}
      </Pressable>
    </Link>
  );
}

export function HeaderBar({ homeHref, fullReload = false, right, logoSize }: { homeHref: Href; fullReload?: boolean; right?: ReactNode; logoSize?: number }) {
  return (
    <View testID="kru-header" className="z-30 flex-row items-center justify-between gap-3 py-4 md:py-8">
      <LogoLink homeHref={homeHref} fullReload={fullReload}>
        <BrandMark size={logoSize} />
      </LogoLink>
      <View className="flex-row items-center gap-2 md:gap-3">{right}</View>
    </View>
  );
}

/** The avatar button of the header ("มายด์ ▾"). */
export function AvatarButton({ avatar, name, open, onPress }: { avatar: ReactNode; name: string; open: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="เมนูบัญชี"
      accessibilityState={{ expanded: open }}
      aria-expanded={open}
      onPress={onPress}
      className="min-h-[44px] flex-row items-center gap-2 rounded-full border-[1.5px] border-cocoa-900 bg-white py-1 pl-1 pr-3 active:bg-hive-200"
    >
      {avatar}
      <Text variant="small" weight="medium" numberOfLines={1} className="hidden max-w-[120px] md:flex">
        {name}
      </Text>
      <ChevronDown size={16} />
    </Pressable>
  );
}

/** The avatar menu panel (opens under the avatar button). */
export function MenuPanel({
  title,
  subtitle,
  note,
  items,
  footer,
}: {
  title: string;
  subtitle?: string;
  /** Phone-only line under the name (e.g. the trial days, which the header hides on phones). */
  note?: string;
  items: { label: string; onPress: () => void; danger?: boolean }[];
  footer?: ReactNode;
}) {
  const drop = useHardShadow();
  return (
    <View testID="account-menu" style={drop(5)} className="absolute right-0 top-14 z-50 w-64 rounded-[24px] border-[1.5px] border-cocoa-900 bg-white p-2">
      <View className="border-b border-cocoa-200 px-3 pb-2 pt-1">
        <Text weight="bold">{title}</Text>
        {subtitle ? (
          <Text variant="caption" tone="muted">
            {subtitle}
          </Text>
        ) : null}
        {note ? (
          <View className="mt-1 self-start rounded-full bg-hive-500 px-2 md:hidden">
            <Text variant="caption" weight="medium">
              {note}
            </Text>
          </View>
        ) : null}
      </View>
      {items.map((it) => (
        <Pressable key={it.label} accessibilityRole="menuitem" onPress={it.onPress} {...spaceActivates(it.onPress)} className="min-h-[44px] justify-center rounded-[14px] px-3 active:bg-sky-100">
          <Text tone={it.danger ? 'danger' : 'ink'}>{it.label}</Text>
        </Pressable>
      ))}
      {footer}
    </View>
  );
}

export function FooterBar({
  links,
  homeHref,
  fullReload = false,
  lineLabel = 'สอบถามเพิ่มเติม',
  tagline,
  onCookies,
}: {
  links: { label: string; href: Href }[];
  homeHref?: Href;
  fullReload?: boolean;
  lineLabel?: string;
  tagline: string;
  /** Web: opens the cookie settings. */
  onCookies?: () => void;
}) {
  const copyright = useCopyrightLine();
  return (
    <View testID="kru-footer" {...onDarkSurface} className="mt-20 gap-8 rounded-t-[32px] bg-cocoa-900 px-6 pb-10 pt-10 md:mt-[140px] md:rounded-t-[45px] md:px-[60px] md:pt-[55px]">
      <View className="flex-row flex-wrap items-center justify-between gap-6">
        <View className="min-w-0 flex-shrink flex-row flex-wrap items-center gap-x-8 gap-y-0">
          {homeHref ? (
            <LogoLink homeHref={homeHref} fullReload={fullReload}>
              <BrandMark onDark />
            </LogoLink>
          ) : (
            <BrandMark onDark />
          )}
          {links.map((l) => (
            <Link key={l.label} href={l.href} asChild>
              <Pressable accessibilityRole="link" className="min-h-[44px] justify-center">
                <Text tone="white" className="underline">
                  {l.label}
                </Text>
              </Pressable>
            </Link>
          ))}
        </View>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${lineLabel} ทาง LINE ${SITE_CONFIG.lineOaHandle}`}
          onPress={() => openLineOa()}
          testID="footer-line"
          style={{ backgroundColor: '#06C755' }}
          className="min-h-[44px] flex-row items-center gap-1.5 rounded-full py-2 pl-3 pr-5 active:opacity-80"
        >
          <Icon name="line" size={26} />
          <Text tone="white" weight="bold">
            {lineLabel}
          </Text>
        </Pressable>
      </View>
      <Text variant="lead" tone="white" className="max-w-[420px]">
        {tagline}
      </Text>
      <View className="flex-row flex-wrap items-center gap-x-6 border-t border-white/40 pt-4">
        <Text variant="caption" style={{ color: '#D3C5BA' }} testID="byline">
          {copyright}
        </Text>
        {onCookies ? (
          <Pressable accessibilityRole="button" onPress={onCookies} testID="footer-cookies" className="min-h-[44px] justify-center">
            <Text variant="small" tone="white" className="underline">
              ตั้งค่าคุกกี้
            </Text>
          </Pressable>
        ) : null}
      </View>
      {/* Pulling past the end of the page (iOS bounce) shows more cocoa, not a white band under the footer
          (L, 2026-12-21). Native only: on the web the page turns the bounce off instead (KruPage). */}
      {Platform.OS === 'web' ? null : <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: '100%', height: 1200, backgroundColor: color.cocoa }} />}
    </View>
  );
}

/**
 * The maker's line, small and gray, at the end of pages without the footer (the phone app, the LINE
 * mini app, the free round). A page with the footer has the line there: never both.
 */
export function Byline({ className = '' }: { className?: string }) {
  return (
    <Text variant="caption" tone="muted" className={`text-center ${className}`} testID="byline">
      {SITE_CONFIG.byline}
    </Text>
  );
}

/** Section heading: highlighted title tag + a short line beside it ("Parts", "Overall Lessons"). */
export function SectionHeading({ title, sub, right, testID, tight }: { title: string; sub?: string; right?: ReactNode; testID?: string; tight?: boolean }) {
  return (
    <View testID={testID} className={`${tight ? 'mt-2 md:mt-10' : 'mt-10 md:mt-[70px]'} flex-row flex-wrap items-center justify-between gap-4`}>
      <View className="min-w-full flex-1 flex-row flex-wrap items-center gap-x-10 gap-y-3 sm:min-w-0">
        <View className="rounded-[7px] bg-hive-500 px-2">
          <Text variant="h2">{title}</Text>
        </View>
        {sub ? (
          <Text variant="body" className="max-w-[580px] flex-grow basis-[260px]">
            {sub}
          </Text>
        ) : null}
      </View>
      {right ? <View className="flex-shrink-0">{right}</View> : null}
    </View>
  );
}

/** The ภาค banner (grey storybook card in the designs, cream here): kicker, title, line, extras, art. */
export function PartBannerCard({ kicker, title, subtitle, children, art = 'part-a', testID }: { kicker: string; title: string; subtitle: string; children?: ReactNode; art?: ArtName; testID?: string }) {
  const drop = useHardShadow();
  return (
    <View testID={testID} style={drop(5)} className="flex-row flex-wrap items-center justify-between gap-4 overflow-hidden rounded-[32px] border-[1.5px] border-cocoa-900 bg-hive-200 px-6 py-6 md:rounded-[45px] md:px-[60px] md:py-8">
      <View className="min-w-full sm:min-w-[260px] flex-1 gap-2">
        <Text variant="small" tone="muted">
          {kicker}
        </Text>
        <Text variant="h1">{title}</Text>
        <Text variant="body">{subtitle}</Text>
        {children ? <View className="mt-2 gap-3">{children}</View> : null}
      </View>
      <View className="hidden md:flex">
        <Art name={art} width={300} />
      </View>
    </View>
  );
}

/** The lesson study-page banner (dark, no time): kicker, headline, sub-title, small art. */
export function LessonBanner({ kicker, title, subtitle, action }: { kicker: string; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <View testID="lesson-banner" {...onDarkSurface} className="flex-row flex-wrap items-center justify-between gap-4 overflow-hidden rounded-[32px] bg-cocoa-900 px-6 py-8 md:rounded-[45px] md:px-[60px] md:py-12">
      <View className="min-w-full sm:min-w-[260px] max-w-[680px] flex-1 gap-3">
        <Text variant="small" tone="honey">
          {kicker}
        </Text>
        <Text variant="h1" tone="white">
          {title}
        </Text>
        {subtitle ? <Text tone="white">{subtitle}</Text> : null}
        {action ? <View className="pt-1">{action}</View> : null}
      </View>
      <View className="hidden lg:flex">
        <Art name="lesson" width={300} />
      </View>
    </View>
  );
}

/** Hero of About / FAQ / Contact: cream panel, big title, line, art on the right. */
export function InfoHero({ title, subtitle, art }: { title: string; subtitle: string; art: ArtName }) {
  return (
    <View className="mt-4 flex-row flex-wrap items-center justify-between gap-6 rounded-[32px] bg-hive-200 px-6 py-8 md:mt-10 md:rounded-[45px] md:px-[60px] md:py-10">
      <View className="min-w-full sm:min-w-[260px] max-w-[620px] flex-1 gap-3">
        <Text variant="h1">{title}</Text>
        <Text variant="lead" tone="muted">
          {subtitle}
        </Text>
      </View>
      <Art name={art} width={320} className="self-center" />
    </View>
  );
}

/** The cocoa call-to-action strip ("พร้อมเริ่มเตรียมสอบแล้วหรือยัง"). */
export function DarkStrip({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View {...onDarkSurface} className="items-start gap-5 rounded-[32px] bg-cocoa-900 px-6 py-8 md:flex-row md:items-center md:justify-between md:rounded-[45px] md:px-[60px] md:py-11">
      {/* Phones stack the line over the button: side by side squeezed the line to one word per row. */}
      <Text variant="h3" tone="white" className="md:flex-1">
        {title}
      </Text>
      {action}
    </View>
  );
}

