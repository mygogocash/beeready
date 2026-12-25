import type { ReactNode } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { Button, type ButtonVariant } from './button';
import { Sticker } from './art';
import type { StickerName } from './stickers';
import { Text } from './text';
import { color, useHardShadow } from './tokens';

/**
 * Approved popup (L, 2026-12-19): Thai users don't like reading, so a popup is a bee, a headline,
 * one short line and the button(s). White card, cocoa outline, round 32, centred on a faded page.
 */
export function NoticePopup({
  visible,
  onClose,
  sticker,
  art,
  title,
  line,
  action,
  secondary,
  children,
  testID,
}: {
  visible: boolean;
  onClose?: () => void;
  sticker?: StickerName;
  /** Any picture in place of a sticker (e.g. the slip check icons). */
  art?: ReactNode;
  title: string;
  line?: string;
  action: { label: string; onPress?: () => void; href?: string; variant?: ButtonVariant; busy?: boolean; testID?: string };
  secondary?: { label: string; onPress?: () => void; href?: string; testID?: string };
  /** An optional extra under the buttons. A popup that has one scrolls inside itself on a short screen. */
  children?: ReactNode;
  testID?: string;
}) {
  const drop = useHardShadow();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} accessibilityLabel={title}>
      <View className="flex-1 items-center justify-center p-4">
        <Pressable accessibilityLabel="ปิด" disabled={!onClose} onPress={onClose} style={{ backgroundColor: color.backdrop }} className="absolute inset-0" />
        <View
          testID={testID}
          accessibilityViewIsModal
          aria-label={title}
          style={[{ maxWidth: 520 }, drop(7), children ? ({ maxHeight: '100%', overflowY: 'auto' } as object) : null]}
          className="w-full items-center gap-2.5 rounded-[32px] border-[1.5px] border-cocoa-900 bg-white px-5 pb-5 pt-7 md:px-8 md:pb-6 md:pt-9"
        >
          {art ?? (sticker ? <Sticker name={sticker} size={128} /> : null)}
          <Text variant="h3" className="text-center">
            {title}
          </Text>
          {line ? <Text className="text-center">{line}</Text> : null}
          <View className="mt-3 w-full gap-2">
            <Button block size="lg" variant={action.variant ?? 'dark'} label={action.label} onPress={action.onPress} href={action.href as never} busy={action.busy} testID={action.testID} />
            {secondary ? <Button block size="md" variant="light" label={secondary.label} onPress={secondary.onPress} href={secondary.href as never} testID={secondary.testID} /> : null}
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

/**
 * Approved confirmation toast (L, 2026-12-19): cocoa, at the top of the screen, as wide as its text;
 * a thumbs-up bee, a bold line and a short one. On phones it sits under the header, so it never
 * covers the header's button.
 */
export function NoticeToast({ title, line, testID = 'kru-done-toast' }: { title: string; line?: string; testID?: string }) {
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ boxShadow: '0 18px 34px -12px rgba(40,22,12,.45)' } as object}
      className="max-w-full flex-row items-center gap-3 rounded-[32px] border-[1.5px] border-[#2a160b] bg-cocoa-900 px-3.5 py-3 md:gap-4 md:px-[22px] md:py-3.5"
    >
      <Sticker name="bee-thumbs-up" size={44} />
      <View className="flex-shrink">
        <Text variant="h4" tone="white">
          {title}
        </Text>
        {line ? (
          <Text variant="small" tone="white">
            {line}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
