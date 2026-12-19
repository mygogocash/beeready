import { DELETE_CONFIRM_WORD } from '@beeready/shared';
import { Link, router } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { PlanCard } from '@/components/plan-card';
import { PromoCard } from '@/components/promo-card';
import { Button, Card, IconButton, Screen, Sheet, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useDevice } from '@/lib/device';
import { saveFile } from '@/lib/save-file';
import { copyText } from '@/lib/share';
import { UNSENT_SETS, deleteAccount, exportMyData, resumeSync, sync, useStore } from '@/lib/store';

/**
 * บัญชีและข้อมูล (/account, from ฉัน): the learner's PDPA rights.
 * - ดาวน์โหลดข้อมูลของฉัน: everything BeeReady keeps about them, as a JSON file (GET /api/account/export).
 * - ลบบัญชีและข้อมูล: deletes the account and all its data on the server and on this device, after
 *   the learner types "ลบ" (POST /api/account/delete). The browser is then as on a first visit.
 */
export default function AccountScreen() {
  const [deleted, setDeleted] = useState<{ progressErased: boolean } | null>(null);
  // Leaving this screen ends the sync pause of a deletion (at once, or when its request ends).
  useEffect(() => resumeSync, []);
  return (
    <Screen testID="account-screen" header={deleted ? undefined : <Header />}>
      {deleted ? <Deleted progressErased={deleted.progressErased} /> : <AccountContent onDeleted={setDeleted} />}
    </Screen>
  );
}

function Header() {
  return (
    <View className="min-h-14 flex-row items-center gap-1 pt-1">
      <IconButton testID="account-back" accessibilityLabel="กลับไปหน้าฉัน" onPress={() => router.dismissTo('/me')} className="-ml-2">
        <Icon name="chevron-left" size={26} color="#14224A" />
      </IconButton>
      <T className="flex-1 text-xl font-bold text-navy-900" accessibilityRole="header">
        บัญชีและข้อมูล
      </T>
    </View>
  );
}

function AccountContent({ onDeleted }: { onDeleted: (r: { progressErased: boolean }) => void }) {
  const user = useStore((s) => s.user);
  const signedIn = !!user && !user.isAnonymous;
  // The account the learner is confirming: fixed when the dialog opens.
  const [confirming, setConfirming] = useState<string | null>(null);
  // Another account took over this browser (another tab): close the dialog, ask again.
  useEffect(() => {
    if (confirming && user?.id !== confirming) setConfirming(null);
  }, [confirming, user?.id]);

  return (
    <View className="gap-4 pt-2">
      <T className="px-1 text-sm text-ink-500">
        {signedIn ? `บัญชี Google: ${user.name || 'ผู้ใช้ Google'}` : 'บัญชีผู้เยี่ยมชม (เก็บไว้ในเบราว์เซอร์นี้)'}
      </T>

      <PromoCard signedIn={signedIn} userId={signedIn ? user.id : null} />

      {signedIn ? <PlanCard userId={user.id} /> : null}

      <DownloadCard userId={user?.id ?? null} />

      <Card className="gap-3" testID="delete-card">
        <View className="flex-row items-center gap-2">
          <Icon name="trash" size={20} color="#A12F2F" />
          <T className="flex-1 font-bold text-navy-900">ลบบัญชีและข้อมูล</T>
        </View>
        <T className="text-sm text-ink-700">ลบบัญชีของคุณและข้อมูลทั้งหมดออกจาก BeeReady อย่างถาวร สิ่งที่จะถูกลบ:</T>
        <View className="gap-1.5">
          <Bullet icon="user">
            {signedIn ? 'บัญชีที่เชื่อมกับ Google และการเข้าสู่ระบบในทุกอุปกรณ์' : 'บัญชีผู้เยี่ยมชมและการเข้าสู่ระบบในเบราว์เซอร์นี้'}
          </Bullet>
          <Bullet icon="calendar">การตั้งค่าการสอบ วันสอบ และเป้าหมายรายวัน</Bullet>
          <Bullet icon="star">XP สถิติต่อเนื่อง ความพร้อม และความคืบหน้าทุกบท</Bullet>
          <Bullet icon="clock">ประวัติการฝึก ผลสอบเสมือนจริง และคำตอบทุกข้อ</Bullet>
          <Bullet icon="flag">รายงานปัญหาข้อสอบที่คุณส่ง</Bullet>
          <Bullet icon="phone">ข้อมูลที่บันทึกไว้ในเครื่องนี้</Bullet>
        </View>
        {signedIn ? (
          <T className="text-sm text-ink-500">บัญชี Google ของคุณไม่ถูกลบ เราลบเฉพาะข้อมูลที่ BeeReady เก็บไว้</T>
        ) : null}
        <T className="text-sm text-ink-500">
          ลบแล้วกู้คืนไม่ได้ ถ้าอยากเก็บไว้ดู ดาวน์โหลดข้อมูลของฉันก่อนได้{' '}
          <Link href="/kru/privacy" asChild>
            <T className="text-sm font-bold text-navy-700 underline" testID="privacy-link" accessibilityRole="link">
              อ่านนโยบายความเป็นส่วนตัว
            </T>
          </Link>
        </T>
        <Button
          testID="delete-account"
          variant="ghost"
          className="border-bad-100"
          textClassName="text-bad-700"
          label="ลบบัญชีและข้อมูล"
          icon={<Icon name="trash" size={18} color="#A12F2F" />}
          disabled={!user}
          onPress={() => user && setConfirming(user.id)}
        />
      </Card>

      <DeleteDialog userId={confirming} onClose={() => setConfirming(null)} onDeleted={onDeleted} />
    </View>
  );
}

function Bullet({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-2.5">
      <View className="pt-0.5">
        <Icon name={icon} size={18} color="#33447A" />
      </View>
      <T className="flex-1 text-sm text-ink-900">{children}</T>
    </View>
  );
}

/**
 * The page can only start a download; it cannot tell whether a file was saved (some in-app
 * browsers drop downloads). So after a download it also offers the same data to copy, which works
 * in every browser and keeps this account (another browser would be a different guest).
 */
function DownloadCard({ userId }: { userId: string | null }) {
  const device = useDevice();
  const [busy, setBusy] = useState(false);
  // The downloaded data stays tied to its account: another account in this tab never sees it.
  const [data, setData] = useState<{ userId: string; text: string } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // A download answers only the account it was started for, and only while that account has stayed
  // on screen: `current` catches a change at once, `generation` a change back (A, then B, then A).
  const current = useRef(userId);
  current.current = userId;
  const generation = useRef(0);
  useEffect(() => {
    setData(null);
    setMessage(null);
    return () => {
      generation.current += 1; // the account changed, or the page closed
    };
  }, [userId]);
  const download = async () => {
    if (!userId) return;
    const at = generation.current;
    const stale = () => current.current !== userId || generation.current !== at;
    setBusy(true);
    setMessage(null);
    try {
      const { blob, fileName } = await exportMyData(userId);
      const text = await blob.text();
      if (stale()) return; // the account changed meanwhile: drop it
      setData({ userId, text });
      setMessage(
        saveFile(blob, fileName)
          ? { ok: true, text: `เริ่มดาวน์โหลดแล้ว: ${fileName}` }
          : { ok: false, text: 'เบราว์เซอร์นี้ดาวน์โหลดไฟล์ไม่ได้ ใช้ "คัดลอกข้อมูล" ด้านล่างแทน' },
      );
    } catch (e) {
      if (stale()) return;
      setMessage({
        ok: false,
        text:
          e instanceof ApiError && e.code === UNSENT_SETS
            ? 'ยังมีชุดที่ทำในเครื่องนี้ที่ยังไม่ได้ส่งขึ้นระบบ ไฟล์จึงยังไม่ครบ เชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง'
            : e instanceof ApiError && e.status === 429
              ? 'ดาวน์โหลดบ่อยเกินไป รอสักครู่แล้วลองอีกครั้ง'
              : e instanceof ApiError && (e.status === 401 || e.status === 409)
                ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว โหลดหน้าใหม่แล้วตรวจสอบอีกครั้ง'
                : 'ดาวน์โหลดไม่สำเร็จ ต้องเชื่อมต่ออินเทอร์เน็ตก่อน แล้วลองอีกครั้ง',
      });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!data || data.userId !== userId) return;
    setMessage(
      (await copyText(data.text))
        ? { ok: true, text: 'คัดลอกข้อมูลแล้ว วางเก็บไว้ในโน้ตหรือแชตกับตัวเองได้' }
        : { ok: false, text: 'คัดลอกไม่สำเร็จ ลองเปิดหน้านี้ใน Safari หรือ Chrome' },
    );
  };
  return (
    <Card className="gap-3" testID="download-card">
      <View className="flex-row items-center gap-2">
        <Icon name="download" size={20} color="#33447A" />
        <T className="flex-1 font-bold text-navy-900">ดาวน์โหลดข้อมูลของฉัน</T>
      </View>
      <T className="text-sm text-ink-700">
        ไฟล์ JSON ที่มีข้อมูลทั้งหมดที่ BeeReady เก็บเกี่ยวกับคุณ: บัญชี การตั้งค่าการสอบ สถิติ ประวัติการฝึกและการสอบ และรายงานปัญหาข้อสอบที่คุณส่ง
      </T>
      {device?.inApp ? (
        <T className="text-sm text-ink-500" testID="download-inapp-note">
          ในแอปนี้ไฟล์อาจไม่ถูกบันทึก หลังกดดาวน์โหลด ใช้ "คัดลอกข้อมูล" เก็บไว้แทนได้
        </T>
      ) : null}
      <Button testID="download-data" variant="ghost" label="ดาวน์โหลดข้อมูลของฉัน" busy={busy} disabled={!userId} onPress={download} />
      {message ? (
        <View
          testID="download-message"
          accessibilityRole="alert"
          className={`flex-row items-center gap-2 rounded-2xl px-3 py-2 ${message.ok ? 'bg-ok-50' : 'bg-bad-50'}`}
        >
          <Icon name={message.ok ? 'check' : 'info'} size={18} color={message.ok ? '#0B5E43' : '#A12F2F'} />
          <T className={`flex-1 text-sm ${message.ok ? 'text-ok-700' : 'text-bad-700'}`}>{message.text}</T>
        </View>
      ) : null}
      {data && data.userId === userId ? (
        <View className="gap-1">
          <T className="text-sm text-ink-500">ไม่เห็นไฟล์? คัดลอกข้อมูลชุดเดียวกันไปเก็บไว้แทนได้</T>
          <Button
            testID="copy-data"
            variant="plain"
            size="md"
            className="self-start px-0"
            label="คัดลอกข้อมูล"
            icon={<Icon name="copy" size={18} color="#1B2852" />}
            onPress={copy}
          />
        </View>
      ) : null}
    </Card>
  );
}

/** Open while `userId` is set: the account the learner opened it for, and the only one it deletes. */
function DeleteDialog({
  userId,
  onClose,
  onDeleted,
}: {
  userId: string | null;
  onClose: () => void;
  onDeleted: (r: { progressErased: boolean }) => void;
}) {
  const visible = !!userId;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.normalize('NFC').trim() === DELETE_CONFIRM_WORD;
  // Sets finished on this device but not on the server yet: no download holds them.
  const unsent = useStore((s) => s.pending.length);

  // A new opening (or another account) starts from an empty box: the word is typed every time.
  useEffect(() => {
    setTyped('');
    setError(null);
  }, [userId]);

  const close = () => {
    if (busy) return;
    setTyped('');
    setError(null);
    onClose();
  };
  const confirm = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!userId) return;
      const result = await deleteAccount(typed.trim(), userId);
      onDeleted(result);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 401
          ? 'ไม่พบการเข้าสู่ระบบในเบราว์เซอร์นี้ โหลดหน้าใหม่แล้วลองอีกครั้ง'
          : e instanceof ApiError && e.status === 409
            ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว (อาจเข้าสู่ระบบจากแท็บอื่น) ยังไม่ได้ลบอะไร โหลดหน้าใหม่แล้วตรวจสอบอีกครั้ง'
            : e instanceof ApiError && e.status === 503
              ? 'ระบบปิดปรับปรุงอยู่ ลองอีกครั้งภายหลัง'
              : 'ลบไม่สำเร็จ ต้องเชื่อมต่ออินเทอร์เน็ตก่อน แล้วลองอีกครั้ง',
      );
      setBusy(false);
    }
  };

  return (
    <Sheet kind="dialog" visible={visible} onClose={close} label="ยืนยันการลบบัญชีและข้อมูล" testID="delete-dialog">
      <View className="items-center gap-3">
        <Bee mood="sad" size={80} />
        <T className="text-center text-xl font-bold text-navy-900">ลบบัญชีและข้อมูลถาวร?</T>
        <T className="text-center text-ink-700">
          บัญชีและข้อมูลในเครื่องนี้จะถูกลบทันที ความคืบหน้าที่เก็บไว้ในระบบจะลบพร้อมกัน ถ้าระบบขัดข้องจะลบตามให้อัตโนมัติ
          ปกติภายใน 1 ชั่วโมง กู้คืนไม่ได้
        </T>
        {unsent > 0 ? (
          <T className="text-center text-sm text-bad-700" testID="delete-unsent">
            {`ยังมี ${unsent} ชุดในเครื่องนี้ที่ยังไม่ได้ส่งขึ้นระบบ ถ้าลบตอนนี้ ชุดเหล่านี้จะหายไปด้วย และไม่อยู่ในไฟล์ที่ดาวน์โหลดไว้`}
          </T>
        ) : null}
        <View className="w-full gap-1.5">
          <T className="text-sm text-ink-700">{`พิมพ์คำว่า "${DELETE_CONFIRM_WORD}" เพื่อยืนยัน`}</T>
          <TextInput
            testID="delete-confirm-input"
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={confirm}
            placeholder={DELETE_CONFIRM_WORD}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            editable={!busy}
            accessibilityLabel={`พิมพ์คำว่า ${DELETE_CONFIRM_WORD} เพื่อยืนยัน`}
            className="min-h-12 rounded-2xl border-2 border-ink-100 bg-white px-4 py-2 font-thai text-lg text-ink-900"
          />
        </View>
        {error ? (
          <View className="w-full flex-row items-center gap-2 rounded-2xl bg-bad-50 px-3 py-2" accessibilityRole="alert" testID="delete-error">
            <Icon name="info" size={18} color="#A12F2F" />
            <T className="flex-1 text-sm text-bad-700">{error}</T>
          </View>
        ) : null}
        <View className="w-full gap-2 pt-1">
          <Button testID="delete-confirm" variant="bad" label="ลบถาวร" disabled={!ready} busy={busy} onPress={confirm} />
          <Button testID="delete-cancel" variant="ghost" label="ยกเลิก" disabled={busy} onPress={close} />
        </View>
      </View>
    </Sheet>
  );
}

function Deleted({ progressErased }: { progressErased: boolean }) {
  // Syncing stays off after the deletion until the learner starts again, or leaves this screen.
  useEffect(() => resumeSync, []);
  return (
    <View className="flex-1 items-center justify-center gap-3 py-16" testID="account-deleted" accessibilityRole="alert">
      <Bee mood="happy" size={96} />
      <T className="text-center text-2xl font-bold text-navy-900">ลบบัญชีและข้อมูลแล้ว</T>
      <T className="text-center text-ink-700">
        {progressErased
          ? 'ข้อมูลของคุณถูกลบออกจาก BeeReady และจากเครื่องนี้เรียบร้อย ขอบคุณที่ฝึกกับเรา'
          : 'บัญชีของคุณถูกลบแล้ว ข้อมูลความคืบหน้าที่เหลือระบบจะลบให้อัตโนมัติ ปกติภายใน 1 ชั่วโมง ขอบคุณที่ฝึกกับเรา'}
      </T>
      <Button
        testID="account-start-over"
        className="mt-2 self-stretch md:self-center"
        label="เริ่มต้นใหม่"
        onPress={() => {
          // As on a first visit: a new guest session, then onboarding.
          resumeSync();
          void sync();
          router.replace('/welcome');
        }}
      />
    </View>
  );
}
