import { IN_APP_NAMES } from '@beeready/shared';
import { Link } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Button, Card, IconButton, T } from '@/components/ui';
import { type DeviceInfo, useDevice } from '@/lib/device';
import { useInstallPrompt } from '@/lib/install';
import { useStore } from '@/lib/store';

import { InAppSheet, browserName } from './in-app-sheet';

/**
 * The account-and-device part of ฉัน, kept in one component so ฉัน itself changes in one place:
 * - a one-time notice inside LINE, Facebook, Messenger, Instagram or TikTok (open in Safari/Chrome);
 * - the "เพิ่มไว้หน้าจอหลัก" hint (Chrome's install prompt, or the Safari/Android menu steps);
 * - the link to บัญชีและข้อมูล (/account): download my data, delete my account.
 */
export function MeAccountSection() {
  const device = useDevice();
  return (
    <View className="gap-4" testID="me-account-section">
      {device?.inApp ? <InAppNotice device={device} /> : null}
      {device ? <InstallHint device={device} /> : null}
      <Link href="/account" asChild>
        <Pressable
          testID="account-link"
          accessibilityRole="link"
          className="flex-row items-center gap-3 rounded-3xl border border-ink-100 bg-white p-5 active:bg-navy-50"
        >
          <View className="h-10 w-10 items-center justify-center rounded-xl bg-navy-50">
            <Icon name="user" size={20} color="#33447A" />
          </View>
          <View className="flex-1">
            <T className="font-bold text-navy-900">บัญชีและข้อมูล</T>
            <T className="text-sm text-ink-500">ดาวน์โหลดข้อมูลของฉัน · ลบบัญชีและข้อมูล</T>
          </View>
          <Icon name="chevron-right" size={20} color="#687089" />
        </Pressable>
      </Link>
    </View>
  );
}

/**
 * For the Google button in ฉัน: inside an in-app browser, tapping it opens the "open in Safari/Chrome"
 * sheet instead of starting a sign-in Google would refuse. `block()` is true when it did.
 */
export function useInAppGate(): { block: () => boolean; sheet: ReactNode } {
  const device = useDevice();
  const [open, setOpen] = useState(false);
  return {
    block: () => {
      if (!device?.inApp) return false;
      setOpen(true);
      return true;
    },
    sheet: device?.inApp ? <InAppSheet browser={device.inApp} reason="google" visible={open} onClose={() => setOpen(false)} /> : null,
  };
}

// ---- local, per-device flags ------------------------------------------------------------------------

const INSTALL_DISMISSED_KEY = 'bee.install.dismissed';
const IN_APP_NOTICE_KEY = 'bee.inapp.noticeShown';

function readFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string) {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage?.setItem === 'function') window.localStorage.setItem(key, '1');
  } catch {
    // storage blocked: the hint may show again next time
  }
}

// ---- in-app browser notice --------------------------------------------------------------------------

/** Shown once per device (the first time ฉัน opens in an in-app browser), until closed. */
function InAppNotice({ device }: { device: DeviceInfo }) {
  const googleOn = useStore((s) => !!s.features?.google);
  const [show, setShow] = useState(false);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (readFlag(IN_APP_NOTICE_KEY)) return;
    writeFlag(IN_APP_NOTICE_KEY);
    setShow(true);
  }, []);
  if (!device.inApp || (!show && !sheet)) return null;
  const app = IN_APP_NAMES[device.inApp.app];
  const target = browserName(device.os);
  return (
    <>
      {show ? (
        <Card className="gap-2 border-honey-200 bg-honey-50 p-4" testID="in-app-notice">
          <View className="flex-row items-start gap-2">
            <View className="pt-0.5">
              <Icon name="info" size={20} color="#7A5600" />
            </View>
            <T className="flex-1 font-bold text-navy-900">{`คุณกำลังเปิด BeeReady ใน ${app}`}</T>
            <IconButton accessibilityLabel="ปิด" className="-mr-2 -mt-2 h-9 w-9" onPress={() => setShow(false)} testID="in-app-notice-close">
              <Icon name="close" size={18} color="#687089" />
            </IconButton>
          </View>
          <T className="text-sm text-ink-700">
            {googleOn
              ? `ฝึกต่อได้ตามปกติ แต่ถ้าจะเข้าสู่ระบบด้วย Google หรือเพิ่มไว้หน้าจอหลัก ต้องเปิดใน ${target}`
              : `ฝึกต่อได้ตามปกติ ถ้าจะเพิ่ม BeeReady ไว้หน้าจอหลัก ต้องเปิดใน ${target}`}
          </T>
          <Button
            variant="plain"
            size="md"
            className="self-start px-0"
            label={`วิธีเปิดใน ${target}`}
            icon={<Icon name="external" size={18} color="#1B2852" />}
            onPress={() => setSheet(true)}
            testID="in-app-notice-how"
          />
        </Card>
      ) : null}
      <InAppSheet browser={device.inApp} reason="info" visible={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

// ---- add to home screen -----------------------------------------------------------------------------

/**
 * "เพิ่มไว้หน้าจอหลัก". Chrome/Edge (Android and desktop): the browser's own install dialog. iPhone
 * and iPad: the Share-menu steps (Safari has no install event). Other Android browsers: the menu
 * steps. Hidden once installed (opened from the home screen), inside in-app browsers (they cannot
 * install; the notice above covers them), on desktops without the install event, and after ×.
 */
function InstallHint({ device }: { device: DeviceInfo }) {
  const install = useInstallPrompt();
  const [dismissed, setDismissed] = useState(true);
  const [installed, setInstalled] = useState(false);
  useEffect(() => setDismissed(readFlag(INSTALL_DISMISSED_KEY)), []);
  if (device.standalone || device.inApp || dismissed || installed) return null;
  const mode = install.available ? 'prompt' : device.os === 'ios' ? 'ios' : device.os === 'android' ? 'android' : null;
  if (!mode) return null;

  const close = () => {
    writeFlag(INSTALL_DISMISSED_KEY);
    setDismissed(true);
  };
  return (
    <Card className="gap-3" testID="install-hint">
      <View className="flex-row items-start gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-xl bg-honey-100">
          <Icon name="phone" size={22} color="#B37F00" />
        </View>
        <View className="flex-1">
          <T className="font-bold text-navy-900">เพิ่มไว้หน้าจอหลัก</T>
          <T className="text-sm text-ink-700">เปิด BeeReady ได้ในแตะเดียวเหมือนแอป ไม่ต้องติดตั้งจากสโตร์</T>
        </View>
        <IconButton accessibilityLabel="ไม่ต้องแสดงอีก" className="-mr-2 -mt-2 h-9 w-9" onPress={close} testID="install-hint-close">
          <Icon name="close" size={18} color="#687089" />
        </IconButton>
      </View>
      {mode === 'prompt' ? (
        <Button
          testID="install-button"
          variant="honey"
          label="เพิ่มไว้หน้าจอหลัก"
          icon={<Icon name="download" size={20} color="#0C1633" />}
          onPress={async () => {
            if ((await install.prompt()) === 'accepted') setInstalled(true);
          }}
        />
      ) : (
        <View className="gap-1.5 rounded-2xl bg-cream px-3 py-2.5" testID={`install-steps-${mode}`}>
          {mode === 'ios' ? (
            <>
              <Step n={1}>
                <T className="text-sm text-ink-700">แตะปุ่มแชร์</T>
                <Icon name="share" size={18} color="#14224A" />
                <T className="flex-1 text-sm text-ink-700">ของ Safari</T>
              </Step>
              <Step n={2}>
                <T className="flex-1 text-sm text-ink-700">เลื่อนลงแล้วเลือก "เพิ่มไปยังหน้าจอโฮม"</T>
              </Step>
              <Step n={3}>
                <T className="flex-1 text-sm text-ink-700">แตะ "เพิ่ม" มุมขวาบน</T>
              </Step>
            </>
          ) : (
            <>
              <Step n={1}>
                <T className="flex-1 text-sm text-ink-700">แตะเมนู ⋮ ของเบราว์เซอร์ (มุมขวาบน)</T>
              </Step>
              <Step n={2}>
                <T className="flex-1 text-sm text-ink-700">เลือก "ติดตั้งแอป" หรือ "เพิ่มลงในหน้าจอหลัก"</T>
              </Step>
            </>
          )}
        </View>
      )}
    </Card>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <View className="flex-row items-center gap-2">
      <View className="h-6 w-6 items-center justify-center rounded-full bg-navy-800">
        <T className="text-xs font-bold text-white">{String(n)}</T>
      </View>
      {children}
    </View>
  );
}
