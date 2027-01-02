import { IN_APP_NAMES, type InAppBrowser, externalBrowserUrl, shareablePageUrl } from '@beeready/shared';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Button, Sheet, T } from '@/components/ui';
import { withRef } from '@/lib/ref';
import { copyText } from '@/lib/share';

/** The browser to name: Safari on iPhone and iPad, Chrome on Android. */
export function browserName(os: InAppBrowser['os']): string {
  return os === 'ios' ? 'Safari' : os === 'android' ? 'Chrome' : 'Safari/Chrome';
}

/** Where each app hides "open in browser" (iOS, where the page cannot leave the app by itself). */
const MENU_STEP: Record<InAppBrowser['app'], string> = {
  line: 'แตะ ⋮ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์อื่น"',
  facebook: 'แตะ ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์ภายนอก"',
  messenger: 'แตะ ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์ภายนอก"',
  instagram: 'แตะ ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์ภายนอก"',
  tiktok: 'แตะ ⋯ มุมขวาบน แล้วเลือก "เปิดในเบราว์เซอร์"',
  webview: 'เปิดเมนูของแอปนี้ แล้วเลือกเปิดในเบราว์เซอร์',
};

/**
 * Shown inside LINE, Facebook, Messenger, Instagram or TikTok: Google does not allow sign-in in
 * these in-app browsers (error 403 disallowed_useragent), so the learner opens the page in Safari or
 * Chrome first. LINE opens a link outside when it carries openExternalBrowser=1; on Android an
 * intent: link opens Chrome; elsewhere the learner copies the link.
 *
 * `reason`: "google" when the learner tapped the Google button, "info" from the notice in ฉัน.
 */
export function InAppSheet({
  browser,
  reason,
  visible,
  onClose,
}: {
  browser: InAppBrowser;
  reason: 'google' | 'info';
  visible: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const app = IN_APP_NAMES[browser.app];
  const target = browserName(browser.os);
  const here = typeof window !== 'undefined' && window.location?.href ? withRef(window.location.href) : '';
  const openUrl = here ? externalBrowserUrl(browser, here) : null;

  const copy = async () => {
    const ok = await copyText(shareablePageUrl(here));
    setCopied(ok ? 'ok' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 4000);
  };

  return (
    <Sheet visible={visible} onClose={onClose} testID="in-app-sheet" label={`เปิดใน ${target}`}>
      <View className="gap-3">
        <View className="flex-row items-center gap-3">
          <Bee mood="think" size={64} />
          <T className="flex-1 text-xl font-bold text-navy-900">
            {reason === 'google' ? `เข้าสู่ระบบด้วย Google ใน ${app} ไม่ได้` : `เปิดใน ${target} จะใช้ได้ครบกว่า`}
          </T>
        </View>
        <T className="text-ink-700">
          {`Google ไม่อนุญาตให้เข้าสู่ระบบในเบราว์เซอร์ที่อยู่ในแอป ${app} (จะขึ้นข้อผิดพลาด disallowed_useragent) เปิดหน้านี้ใน ${target} แล้วเข้าสู่ระบบด้วย Google ที่นั่นได้เลย`}
        </T>
        <View className="flex-row items-start gap-2 rounded-2xl bg-honey-50 px-3 py-2">
          <Icon name="info" size={18} color="#7A5600" />
          <T className="flex-1 text-sm text-honey-700">
            {`ความคืบหน้าที่ทำไว้ใน ${app} ในฐานะผู้เยี่ยมชมจะไม่ย้ายไปที่ ${target} ด้วย ฝึกในแอปนี้ต่อได้ตามปกติ`}
          </T>
        </View>
        {openUrl ? null : (
          <View className="gap-1 rounded-2xl border border-ink-100 px-3 py-2" testID="in-app-steps">
            <T className="text-sm font-bold text-navy-900">{`วิธีเปิดใน ${target}`}</T>
            <T className="text-sm text-ink-700">{`1. ${MENU_STEP[browser.app]}`}</T>
            <T className="text-sm text-ink-700">{`2. หรือแตะ "คัดลอกลิงก์" แล้ววางในช่องที่อยู่ของ ${target}`}</T>
          </View>
        )}
        <View className="gap-2 pt-1">
          {openUrl ? (
            <Button
              testID="in-app-open"
              label={`เปิดใน ${target}`}
              icon={<Icon name="external" size={20} color="#fff" />}
              onPress={() => {
                if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) window.location.href = openUrl;
              }}
            />
          ) : null}
          <Button
            testID="in-app-copy"
            variant={openUrl ? 'ghost' : 'primary'}
            label={copied === 'ok' ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์'}
            icon={<Icon name={copied === 'ok' ? 'check' : 'copy'} size={20} color={openUrl ? '#14224A' : '#fff'} />}
            onPress={copy}
          />
          {copied === 'failed' ? (
            <T className="text-center text-sm text-bad-700" accessibilityRole="alert">
              {`คัดลอกไม่ได้ กดค้างที่ลิงก์นี้แล้วเลือกคัดลอก: ${shareablePageUrl(here)}`}
            </T>
          ) : null}
          <Button testID="in-app-close" variant="plain" label="ไว้ทีหลัง" onPress={onClose} />
        </View>
      </View>
    </Sheet>
  );
}
