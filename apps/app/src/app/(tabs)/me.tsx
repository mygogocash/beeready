import { formatThaiDate } from '@beeready/shared';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import type { ConsentChoice } from '@beeready/shared';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { MeAccountSection, useInAppGate } from '@/components/account/me-account-section';
import { DisplayNameCard } from '@/components/display-name-card';
import { CardsSkeleton } from '@/components/home/skeleton';
import { Icon, type IconName } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Button, Card, Screen, Sheet, T } from '@/components/ui';
import { useAccess } from '@/lib/access';
import { isConsentSaved, olderConsentStays, setConsent, useConsent } from '@/lib/consent';
import { getExam } from '@/lib/content';
import { type StoreState, resetProgress, signInWithGoogle, signOut, useStore } from '@/lib/store';

/** Me (tab ฉัน): account, the name on the weekly board, stats, exam settings, privacy, reset and the sync status. */
export default function Me() {
  const hydrated = useStore((s) => s.hydrated);
  return (
    <Screen inTabs testID="me">
      {hydrated ? <MeContent /> : <CardsSkeleton count={3} />}
    </Screen>
  );
}

const SYNC_LABEL: Record<StoreState['sync'], string> = {
  idle: 'ยังไม่ได้ซิงก์',
  syncing: 'กำลังซิงก์…',
  ok: 'ซิงก์ข้อมูลแล้ว',
  offline: 'ออฟไลน์ · บันทึกไว้ในเครื่อง จะซิงก์เมื่อเชื่อมต่อได้',
};

function MeContent() {
  const router = useRouter();
  const { signin } = useLocalSearchParams<{ signin?: string }>();
  const user = useStore((s) => s.user);
  const features = useStore((s) => s.features);
  const profile = useStore((s) => s.profile);
  const summary = useStore((s) => s.summary);
  const sync = useStore((s) => s.sync);
  const locked = useAccess()?.analysisLocked ?? false;
  const exam = getExam(profile?.examId);
  const signedIn = !!user && !user.isAnonymous;

  const [busy, setBusy] = useState<'google' | 'signout' | 'reset' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  // Inside LINE, Facebook, Instagram, ...: Google refuses sign-in there, so explain instead.
  const inApp = useInAppGate();

  const google = async () => {
    if (inApp.block()) return;
    setBusy('google');
    setError(null);
    try {
      await signInWithGoogle('/me');
    } catch {
      setError('เชื่อมต่อไม่สำเร็จ ลองใหม่อีกครั้งเมื่อออนไลน์');
      setBusy(null);
    }
  };
  const logout = async () => {
    setBusy('signout');
    setError(null);
    try {
      await signOut();
      router.replace('/welcome');
    } catch {
      // Still signed in (offline, or the server is down for maintenance): nothing was cleared.
      setError('ออกจากระบบไม่สำเร็จ ลองอีกครั้งเมื่อออนไลน์');
      setBusy(null);
    }
  };
  const reset = async () => {
    setBusy('reset');
    setResetError(null);
    try {
      await resetProgress();
      setConfirmReset(false);
      router.replace('/welcome');
    } catch {
      setResetError('ล้างข้อมูลไม่สำเร็จ ต้องเชื่อมต่ออินเทอร์เน็ตก่อน แล้วลองอีกครั้ง');
      setBusy(null);
    }
  };

  const { totals, streak } = summary;
  const accuracy = totals.questions ? Math.round((totals.correct / totals.questions) * 100) : null;

  return (
    <View className="gap-4 pt-4">
      <View className="flex-row items-center gap-3 px-1">
        <T className="flex-1 text-2xl font-bold text-navy-900">ฉัน</T>
        <Bee mood="happy" size={56} />
      </View>

      {signin === 'error' || error ? (
        <View testID="signin-error" accessibilityRole="alert" className="flex-row items-center gap-2 rounded-2xl border border-bad-100 bg-bad-50 px-4 py-3">
          <Icon name="info" size={20} color="#A12F2F" />
          <T className="flex-1 text-sm text-bad-700">{error ?? 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ ลองอีกครั้งได้เลย'}</T>
        </View>
      ) : null}

      {/* Account */}
      <Card className="gap-4" testID="account-card">
        {signedIn ? (
          <>
            <View className="flex-row items-center gap-3">
              <View className="h-14 w-14 items-center justify-center rounded-full bg-navy-800">
                <T className="text-2xl font-bold text-white">{(user.name || '?').trim().charAt(0).toUpperCase()}</T>
              </View>
              <View className="flex-1">
                <T className="text-lg font-bold text-navy-900" numberOfLines={1}>
                  {user.name || 'ผู้ใช้ Google'}
                </T>
                <View className="flex-row items-center gap-1.5">
                  <Icon name="google" size={14} />
                  <T className="text-xs text-ink-500">เชื่อมกับบัญชี Google</T>
                </View>
              </View>
            </View>
            <View className="flex-row items-center gap-2 rounded-2xl bg-ok-50 px-3 py-2">
              <Icon name="check" size={18} color="#0B5E43" />
              <T className="flex-1 text-sm text-ok-700">ความคืบหน้าบันทึกไว้กับบัญชี Google ของคุณ ใช้ต่อได้ทุกเครื่อง</T>
            </View>
            <Button testID="sign-out" variant="ghost" label="ออกจากระบบ" busy={busy === 'signout'} onPress={logout} />
          </>
        ) : (
          <>
            <View className="flex-row items-center gap-3">
              <View className="h-14 w-14 items-center justify-center rounded-full bg-honey-100">
                <Icon name="user" size={28} color="#B37F00" />
              </View>
              <View className="flex-1 items-start gap-1">
                <View testID="guest-badge" className="rounded-full bg-honey-100 px-3 py-0.5">
                  <T className="text-xs font-bold text-honey-700">ผู้เยี่ยมชม</T>
                </View>
                <T className="text-sm text-ink-500">ความคืบหน้าเก็บไว้ในเครื่องนี้</T>
              </View>
            </View>
            <T className="text-ink-900">เข้าสู่ระบบด้วย Google เพื่อเก็บความคืบหน้าไว้ ไม่หายแม้เปลี่ยนเครื่อง</T>
            {features?.google ? (
              <Button
                testID="google-signin"
                variant="google"
                label="เข้าสู่ระบบด้วย Google"
                icon={<Icon name="google" size={20} />}
                busy={busy === 'google'}
                onPress={google}
              />
            ) : (
              <Button
                variant="google"
                textClassName="text-sm"
                label="เข้าสู่ระบบด้วย Google (เร็ว ๆ นี้)"
                icon={<Icon name="google" size={18} />}
                disabled
              />
            )}
          </>
        )}
      </Card>

      <DisplayNameCard />

      {/* Stats */}
      <View className="gap-2" testID="me-stats">
        <T className="px-1 font-bold text-navy-900">สถิติของฉัน</T>
        <View className="-mx-1 flex-row flex-wrap">
          <Stat icon="star" label="XP สะสม" value={summary.xp.toLocaleString('th-TH')} />
          <Stat icon="flame" label="ฝึกต่อเนื่อง" value={`${streak.current} วัน`} sub={`สูงสุด ${streak.longest} วัน`} />
          <Stat icon="book" label="ข้อที่ทำ" value={totals.questions.toLocaleString('th-TH')} sub={`ถูก ${totals.correct.toLocaleString('th-TH')} ข้อ`} />
          <Stat icon="target" label="ความแม่นยำ" value={locked ? '🔒' : accuracy === null ? '–' : `${accuracy}%`} />
          <Stat icon="clock" label="สอบเสมือนจริง" value={`${totals.mocks} ครั้ง`} />
          <Stat icon="sparkle" label="ความพร้อม" value={locked ? '🔒' : `${summary.readiness?.pct ?? 0}%`} />
        </View>
      </View>

      {/* Exam settings */}
      <Card className="gap-3" testID="exam-settings">
        <View className="flex-row items-center justify-between gap-2">
          <T className="font-bold text-navy-900">การสอบของฉัน</T>
          <Link href="/welcome?edit=1" asChild>
            <Button testID="edit-settings" variant="plain" size="md" className="-mr-3 px-3" label="แก้ไข" />
          </Link>
        </View>
        <Row icon="book" label="การสอบ" value={exam.title} />
        <Row icon="calendar" label="วันสอบ" value={profile?.examDate ? formatThaiDate(profile.examDate) : 'ยังไม่กำหนด'} />
        <Row icon="target" label="เป้าหมายรายวัน" value={`วันละ ${profile?.dailyGoal ?? 20} ข้อ`} />
      </Card>

      <PrivacyCard />

      {/* Account and device: home-screen hint, in-app browser notice, บัญชีและข้อมูล */}
      <MeAccountSection />

      {/* Reset */}
      <Card className="gap-3">
        <T className="font-bold text-navy-900">เริ่มใหม่ทั้งหมด</T>
        <T className="text-sm text-ink-700">ล้าง XP สถิติ และความคืบหน้าทุกบท แล้วกลับไปตั้งค่าใหม่ ย้อนกลับไม่ได้</T>
        <Button
          testID="reset-progress"
          variant="ghost"
          textClassName="text-bad-700"
          label="ล้างความคืบหน้า"
          icon={<Icon name="refresh" size={18} color="#A12F2F" />}
          onPress={() => {
            setResetError(null);
            setConfirmReset(true);
          }}
        />
      </Card>

      {/* Footer */}
      <View className="items-center gap-1.5 px-2 pt-2">
        <View className="flex-row items-center gap-2" testID="sync-status">
          <View className={`h-2 w-2 rounded-full ${sync === 'ok' ? 'bg-ok-500' : sync === 'offline' ? 'bg-honey-500' : 'bg-ink-300'}`} />
          <T className="text-xs text-ink-500">{SYNC_LABEL[sync]}</T>
        </View>
        <T className="text-center text-xs text-ink-500">ข้อสอบทั้งหมดเป็นข้อสอบตัวอย่างที่เขียนขึ้นใหม่ ไม่ใช่ข้อสอบจริง</T>
        <T className="text-xs text-ink-300">BeeReady</T>
      </View>

      {inApp.sheet}

      <Sheet
        kind="dialog"
        visible={confirmReset}
        onClose={() => busy !== 'reset' && setConfirmReset(false)}
        label="ยืนยันการล้างความคืบหน้า"
        testID="reset-dialog"
      >
        <View className="items-center gap-3">
          <Bee mood="sad" size={88} />
          <T className="text-center text-xl font-bold text-navy-900">ล้างความคืบหน้าทั้งหมด?</T>
          <T className="text-center text-ink-700">
            XP สถิติต่อเนื่อง ผลสอบ และบทที่ผ่านแล้วจะหายทั้งหมด ทั้งในเครื่องนี้และในบัญชี ย้อนกลับไม่ได้
          </T>
          {resetError ? (
            <View className="w-full flex-row items-center gap-2 rounded-2xl bg-bad-50 px-3 py-2" accessibilityRole="alert">
              <Icon name="info" size={18} color="#A12F2F" />
              <T className="flex-1 text-sm text-bad-700">{resetError}</T>
            </View>
          ) : null}
          <View className="w-full gap-2 pt-1">
            <Button testID="reset-confirm" variant="bad" label="ล้างข้อมูล" busy={busy === 'reset'} onPress={reset} />
            <Button testID="reset-cancel" variant="ghost" label="ยกเลิก" disabled={busy === 'reset'} onPress={() => setConfirmReset(false)} />
          </View>
        </View>
      </Sheet>
    </View>
  );
}

const CONSENT_OPTIONS: { choice: ConsentChoice; label: string; text: string }[] = [
  { choice: 'essential', label: 'เฉพาะที่จำเป็น', text: 'ไม่ส่งข้อมูลการใช้งาน' },
  { choice: 'all', label: 'ยอมรับทั้งหมด', text: 'ช่วยเราปรับปรุงแอป' },
];

/**
 * ฉัน → ความเป็นส่วนตัว: change the PDPA choice made in the banner (PostHog on or off), and the
 * legal pages. Without a choice yet, the app behaves as "เฉพาะที่จำเป็น".
 */
function PrivacyCard() {
  const consent = useConsent();
  const current: ConsentChoice = consent?.choice ?? 'essential';
  return (
    <Card className="gap-3" testID="privacy-settings">
      <View className="flex-row items-center gap-2">
        <Icon name="lock" size={18} color="#33447A" />
        <T className="font-bold text-navy-900">ความเป็นส่วนตัว</T>
      </View>
      <T className="text-sm text-ink-700">
        ข้อมูลการใช้งาน (สถิติและบันทึกหน้าจอที่ซ่อนข้อความทั้งหมด) ช่วยให้เราปรับปรุงแอป ไม่มีชื่อ อีเมล หรือคำตอบของคุณ เปลี่ยนได้ทุกเมื่อ
      </T>
      <View className="gap-2 md:flex-row" role="radiogroup" aria-label="การใช้ข้อมูลเพื่อปรับปรุงแอป">
        {CONSENT_OPTIONS.map((o) => {
          const selected = current === o.choice;
          return (
            <Pressable
              key={o.choice}
              testID={`privacy-choice-${o.choice}`}
              role="radio"
              aria-checked={selected}
              accessibilityState={{ checked: selected }}
              onPress={() => setConsent(o.choice)}
              className={`min-h-14 flex-row items-center gap-3 rounded-2xl border-2 px-3 py-2 md:flex-1 ${
                selected ? 'border-navy-700 bg-navy-50' : 'border-ink-100 bg-white active:bg-navy-50'
              }`}
            >
              <View
                className={`h-5 w-5 items-center justify-center rounded-full border-2 ${
                  selected ? 'border-navy-700' : 'border-ink-300'
                }`}
              >
                {selected ? <View className="h-2.5 w-2.5 rounded-full bg-navy-700" /> : null}
              </View>
              <View className="flex-1">
                <T className={`font-bold ${selected ? 'text-navy-900' : 'text-ink-700'}`}>{o.label}</T>
                <T className="text-xs text-ink-500">{o.text}</T>
              </View>
            </Pressable>
          );
        })}
      </View>
      {consent === null ? (
        <T className="text-xs text-ink-500" testID="privacy-no-choice">
          ยังไม่ได้เลือก ตอนนี้ใช้เฉพาะที่จำเป็น
        </T>
      ) : null}
      {consent && !isConsentSaved() ? (
        <T className="text-xs text-bad-700" testID="privacy-not-saved" role="alert">
          {olderConsentStays()
            ? 'บันทึกการเลือกในเครื่องนี้ไม่ได้ ใช้ได้เฉพาะหน้านี้ เมื่อเปิดแอปใหม่ การเลือกเดิมอาจกลับมา โปรดตรวจสอบที่นี่อีกครั้ง'
            : 'บันทึกการเลือกในเครื่องนี้ไม่ได้ ใช้ได้เฉพาะหน้านี้ เมื่อเปิดแอปใหม่จะถามอีกครั้ง'}
        </T>
      ) : null}
      <View className="-mx-2">
        <LegalLink href="/privacy" label="นโยบายความเป็นส่วนตัว" testID="me-privacy-link" />
        <LegalLink href="/terms" label="ข้อกำหนดการใช้งาน" testID="me-terms-link" />
      </View>
    </Card>
  );
}

function LegalLink({ href, label, testID }: { href: '/privacy' | '/terms'; label: string; testID: string }) {
  return (
    <Link href={`${href}?from=me`} asChild>
      <Pressable testID={testID} role="link" className="min-h-11 flex-row items-center rounded-xl px-2 active:bg-navy-50">
        <T className="flex-1 text-navy-700">{label}</T>
        <Icon name="chevron-right" size={18} color="#687089" />
      </Pressable>
    </Link>
  );
}

function Stat({ icon, label, value, sub }: { icon: IconName; label: string; value: string; sub?: string }) {
  return (
    <View className="w-1/2 p-1 md:w-1/3">
      <View className="h-full gap-0.5 rounded-2xl border border-ink-100 bg-white px-4 py-3">
        <View className="flex-row items-center gap-1.5">
          <Icon name={icon} size={16} color={icon === 'flame' || icon === 'star' ? '#F5B400' : '#33447A'} />
          <T className="text-xs text-ink-500" numberOfLines={1}>
            {label}
          </T>
        </View>
        <T className="text-xl font-bold text-navy-900">{value}</T>
        {sub ? <T className="text-xs text-ink-500">{sub}</T> : null}
      </View>
    </View>
  );
}

function Row({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="h-9 w-9 items-center justify-center rounded-xl bg-navy-50">
        <Icon name={icon} size={18} color="#33447A" />
      </View>
      <T className="w-28 text-sm text-ink-500">{label}</T>
      <T className="flex-1 text-right font-bold text-ink-900">{value}</T>
    </View>
  );
}
