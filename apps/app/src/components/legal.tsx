import { Link, router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon } from './icons';
import { IconButton, Screen, T } from './ui';

/**
 * Building blocks for the legal pages (/privacy, /terms): a draft notice, numbered sections,
 * paragraphs and bullet lists. Text in [square brackets] is a placeholder the owner must fill in;
 * it is shown on a honey highlight so it cannot be missed.
 */

const PLACEHOLDER = /(\[[^\]]+\])/;

/** Text with [placeholders] highlighted. */
function Filled({ text }: { text: string }) {
  return (
    <>
      {text.split(PLACEHOLDER).map((part, i) =>
        PLACEHOLDER.test(part) ? (
          <Text key={i} className="rounded bg-honey-100 px-0.5 font-bold text-honey-700">
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function LegalPage({
  title,
  effective,
  testID,
  children,
  other,
}: {
  title: string;
  /** Effective date (a placeholder until the owner sets one). */
  effective: string;
  testID: string;
  children: ReactNode;
  /** The other legal page, linked at the end. */
  other: { href: '/privacy' | '/terms'; label: string };
}) {
  // From ฉัน (?from=me): back to that tab; the tab bar's pages do not keep their place in history.
  const { from } = useLocalSearchParams<{ from?: string }>();
  const close = () => {
    if (from === 'me') router.dismissTo('/me');
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  return (
    <Screen
      testID={testID}
      header={
        <View className="flex-row items-center gap-1 py-2">
          <IconButton testID="legal-back" accessibilityLabel="กลับ" onPress={close} className="-ml-2">
            <Icon name="close" size={24} color="#3C4460" />
          </IconButton>
          <T className="flex-1 text-lg font-bold text-navy-900" numberOfLines={1} role="heading" aria-level={1}>
            {title}
          </T>
        </View>
      }
      className="gap-5 pt-2 md:pt-6"
    >
      <View testID="legal-draft" className="gap-1 rounded-2xl border border-honey-200 bg-honey-50 px-4 py-3">
        <View className="flex-row items-center gap-2">
          <Icon name="info" size={18} color="#7A5600" />
          <T className="font-bold text-honey-700">ฉบับร่าง · รอการตรวจทานทางกฎหมาย</T>
        </View>
        <T className="text-sm text-ink-700">
          เอกสารนี้ยังไม่ผ่านการตรวจทานโดยนักกฎหมาย ข้อความที่อยู่ใน
          <Text className="font-bold text-honey-700"> [วงเล็บเหลี่ยม] </Text>
          คือข้อมูลที่ผู้ให้บริการต้องกรอกก่อนใช้จริง
        </T>
      </View>
      <T className="text-sm text-ink-500">
        <Filled text={`มีผลตั้งแต่: ${effective}`} />
      </T>
      {children}
      <View className="flex-row flex-wrap items-center justify-center gap-x-2 border-t border-ink-100 pt-4">
        <Link href={other.href} testID="legal-other-link" className="font-thai text-sm font-bold text-navy-700 underline">
          {other.label}
        </Link>
      </View>
    </Screen>
  );
}

export function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <T className="text-lg font-bold text-navy-900" role="heading" aria-level={2}>
        {`${n}. ${title}`}
      </T>
      {children}
    </View>
  );
}

export function P({ children }: { children: string }) {
  return (
    <T className="text-ink-700">
      <Filled text={children} />
    </T>
  );
}

/** A bullet list; an item may start with a bold label ("label: text"). */
export function Bullets({ items }: { items: readonly (string | { label: string; text: string })[] }) {
  return (
    <View className="gap-1.5" role="list">
      {items.map((item, i) => (
        <View key={i} className="flex-row gap-2 pl-1" role="listitem">
          <T className="text-ink-500">•</T>
          <T className="flex-1 text-ink-700">
            {typeof item === 'string' ? (
              <Filled text={item} />
            ) : (
              <>
                <Text className="font-bold text-ink-900">{`${item.label}: `}</Text>
                <Filled text={item.text} />
              </>
            )}
          </T>
        </View>
      ))}
    </View>
  );
}
