import { useEffect } from 'react';
import { Platform, Pressable } from 'react-native';

import { Text } from '@/components/bee';
import { ArrowUpRight } from '@/components/bee/icons';
import { color } from '@/components/bee/tokens';
import { isLikelyLiffClient, loadLiff } from '@/lib/liff-state';
import { useLiffStatus } from '@/lib/use-liff';

export interface LiffBrowserFallbackProps {
  /** Relative path (e.g. "/kru/checkout?plan=month") or absolute http(s) URL. Defaults to the current URL. */
  path?: string;
  /** Button text rendered inside LINE's in-app browser. */
  label?: string;
}

/**
 * Subtle "เปิดในเบราว์เซอร์" button shown ONLY when running inside LINE's in-app browser
 * (`status.state === 'ready' && status.inClient`). Ready to drop into checkout flows where
 * the external browser handles card 3DS and file saves more reliably.
 */
export function LiffBrowserFallback({ path, label = 'เปิดในเบราว์เซอร์' }: LiffBrowserFallbackProps) {
  useEffect(() => {
    if (Platform.OS !== 'web' || !isLikelyLiffClient()) return;
    void loadLiff().then((m) => m.startLiff());
  }, []);
  const status = useLiffStatus();
  if (status.state !== 'ready' || !status.inClient) return null;

  const handlePress = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location) return;
    const target = path ?? `${window.location.pathname}${window.location.search}${window.location.hash}`;
    void loadLiff().then((m) => m.openExternalUrl(target));
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={handlePress}
      hitSlop={6}
      testID="liff-open-external"
      className="flex-row items-center justify-center gap-1.5 self-center rounded-[10px] px-3 py-2 active:bg-hive-100"
    >
      <Text variant="small" tone="muted" className="underline decoration-sky-500" style={{ textDecorationColor: color.sky }}>
        {label}
      </Text>
      <ArrowUpRight size={14} color={color.muted} />
    </Pressable>
  );
}
