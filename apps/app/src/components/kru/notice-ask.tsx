import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, SlideUp, Sticker, Text } from '@/components/bee';
import { color } from '@/components/bee/tokens';
import { kruApi } from '@/lib/kru-api';
import { enablePush, pushPermission, pushSupported } from '@/lib/push';

let askedThisRun = false;

/**
 * Whether to offer push after the learner saved a study time (L, 2026-12-21: ask then, not on first
 * open): the phone app only, while the system can still ask, once per app run.
 */
export async function shouldAskPush(): Promise<boolean> {
  if (!pushSupported || askedThisRun) return false;
  return (await pushPermission().catch(() => 'denied')) === 'undetermined';
}

/**
 * "ให้ BeeReady ช่วยเตือนไหม?" (canvas frame ⑤): our sheet before the iPhone pop-up. Yes = the system
 * pop-up, then the study reminder at the time just saved. ไว้ทีหลัง = close (settings can turn it on).
 */
export function NoticeAsk({ studyAt, onClose }: { studyAt: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  askedThisRun = true;
  const yes = async () => {
    setBusy(true);
    try {
      const ok = await enablePush();
      if (ok) await kruApi.saveNoticePrefs({ study: true, push: true, ...(studyAt ? { studyAt } : {}) });
    } catch {
      // The settings page can still turn it on.
    } finally {
      setBusy(false);
      onClose();
    }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 justify-end">
        <Pressable accessibilityLabel="ปิด" onPress={onClose} style={{ backgroundColor: color.backdrop }} className="absolute inset-0" />
        <SlideUp>
          <View
            testID="notice-ask"
            accessibilityViewIsModal
            style={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
            className="items-center gap-3 rounded-t-[28px] border-t border-cocoa-900 bg-white px-5 pt-3"
          >
            <View className="h-[5px] w-10 rounded-full bg-[#E0D3C6]" />
            <View className="mt-2 h-[150px] w-[150px] items-center justify-center rounded-full bg-hive-200">
              <Sticker name="prop-alarm-clock" size={110} />
            </View>
            <Text variant="h2" className="text-center">
              ให้ BeeReady ช่วยเตือนไหม?
            </Text>
            <Text variant="body" className="max-w-[320px] text-center text-[#5B4636]">
              เตือนเรียนตามเวลาที่ตั้งไว้ และบอกก่อนวันรับสมัครสอบ ปิดได้ทุกเมื่อในตั้งค่า
            </Text>
            <View className="mt-2 w-full gap-1">
              <Button onPress={() => void yes()} variant="dark" label="เปิดการแจ้งเตือน" disabled={busy} testID="notice-ask-yes" />
              <Button onPress={onClose} variant="light" label="ไว้ทีหลัง" testID="notice-ask-later" />
            </View>
          </View>
        </SlideUp>
      </View>
    </Modal>
  );
}
