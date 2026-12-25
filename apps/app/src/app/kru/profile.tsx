import { DELETE_CONFIRM_WORD, type Avatar, type KruMajorId, type KruProfile, type KruSessionItem, type Notebook, type PaymentRow, bangkokDay, birthdayFromThai, formatThaiDate, isNotebookEmpty, kruMajor, normalizeUsername } from '@beeready/shared';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { Button, Card, Divider, Download, ErrorState, Highlight, LineAskBar, Loading, Pencil, NotebookPaper, NumberBox, Pill, Popup, ProgressLine, Text, TextField, TextLink, webTransition } from '@/components/bee';

import { Field } from '@/components/kru/auth';
import { AvatarBadge, BackLink, KruPage } from '@/components/kru/page';
import { UsernameField, useUsernameCheck } from '@/components/kru/username-field';
import { AvatarPopup, MajorPicker, NotebookFields } from '@/components/kru/profile-fields';
import { ApiError, api } from '@/lib/api';
import { errorMessage, fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { showDone, showToast, toastError } from '@/lib/kru-toast';
import { isNativeCompanionMode } from '@/lib/native-checkout';
import { saveFile } from '@/lib/save-file';
import { signOutKru } from '@/lib/sign-out';
import { deleteAccount, exportMyData } from '@/lib/store';
import { getKruMe, refreshKruMe, setKruMe, useKruCatalog, useKruData, useKruMe } from '@/lib/kru-hooks';

const PROVIDER_TEXT = { email: 'อีเมล', line: 'LINE', google: 'Google', phone: 'เบอร์โทรศัพท์', apple: 'Apple' } as const;

/** Profile: the notebook (cream when written, white form when empty), my info, the avatar and the plan. */
export default function Profile() {
  const me = useKruMe();
  const [editInfo, setEditInfo] = useState(false);
  // Phones (L, 2026-12-20): ข้อมูลของฉัน, แผนของฉัน, then devices, then account data.
  const narrow = useWindowDimensions().width < 768;
  const [editNotebook, setEditNotebook] = useState(false);
  const [editAvatar, setEditAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  // A sign-in as someone else (another tab) closes open editors, so one account's draft is never
  // shown to, or saved onto, the other.
  const userId = me?.user.id;
  useEffect(() => {
    setEditInfo(false);
    setEditNotebook(false);
    setEditAvatar(false);
  }, [userId]);
  if (!me?.profile) return <KruPage><Loading /></KruPage>;
  const p = me.profile;
  // Each editor saves only its own fields, on top of the newest profile, one save at a time (both
  // Save buttons wait), so saving the notebook never puts back an old nickname or the other way.
  // draftUserId is the account the editor was opened for; the server rejects it too (account_changed).
  const save = async (draftUserId: string, patch: Partial<KruProfile>) => {
    const latest = getKruMe() ?? me;
    if (latest.user.id !== draftUserId) throw new ApiError(409, 'account_changed');
    setSaving(true);
    try {
      const { profile } = await kruApi.patchProfile(draftUserId, patch);
      // The saved profile goes into the learner right away (still the same one), so the next editor
      // opens on it even if the reload below fails, and can't send the old fields back.
      const cur = getKruMe();
      if (cur && cur.user.id === draftUserId && profile) setKruMe({ ...cur, profile });
      // Saved: a failed reload afterwards is not a failed save (the edit is not sent again).
      const fresh = await refreshKruMe().then(
        () => true,
        () => false,
      );
      if (fresh) showDone('บันทึกแล้ว');
      else showToast('บันทึกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ โหลดหน้านี้ใหม่เพื่อดูข้อมูลล่าสุด');
    } finally {
      setSaving(false);
    }
  };
  const empty = isNotebookEmpty(p.notebook);
  // Keyed by learner: another account signing in drops a confirmation typed for this one.
  const devicesAndData = (
    <>
      <DevicesCard key={`dev-${me.user.id}`} userId={me.user.id} />
      <MyDataCard key={me.user.id} userId={me.user.id} provider={me.user.provider} />
    </>
  );
  const providers = me.user.providers?.length ? me.user.providers : me.user.provider ? [me.user.provider] : [];
  const providerLabels = providers.length ? providers.map((pr) => PROVIDER_TEXT[pr]).join(', ') : null;
  const passUntil = me.passUntil ?? me.trial.passUntil ?? null;
  const planSource = me.planSource ?? me.trial.planSource ?? (me.trial.state === 'paid' ? 'pass' : me.trial.state);
  const hasActivePass = planSource === 'pass' && typeof passUntil === 'number' && passUntil > Date.now();
  return (
    <KruPage testID="kru-profile">
      <BackLink href="/kru" label="กลับหน้าแรก" />
      <Card tone="cream" size="panel" outline={false} padded={false} className="flex-row flex-wrap items-center gap-6 p-6 md:px-[60px] md:py-11">
        {/* Tap the picture (L, 2026-12-21): the avatar editor opens as a popup. */}
        <Pressable testID="profile-avatar" accessibilityRole="button" accessibilityLabel="เปลี่ยนรูปโปรไฟล์" onPress={() => setEditAvatar(true)} style={webTransition('transform', 150)} className="rounded-full active:scale-95">
          <AvatarBadge avatar={p.avatar} size={108} />
        </Pressable>
        <AvatarPopup
          key={`${me.user.id}|${p.avatar.id}|${p.avatar.color}`}
          visible={editAvatar}
          value={p.avatar}
          busy={saving}
          onClose={() => setEditAvatar(false)}
          onSave={async (a) => {
            // บันทึก closes the popup at once (L, 2026-12-21); a failed save shows the error toast on the page.
            setEditAvatar(false);
            try {
              if (JSON.stringify(a) !== JSON.stringify(p.avatar)) await save(me.user.id, { avatar: a });
            } catch (e) {
              showToast(formError(e) ?? 'บันทึกไม่สำเร็จ ลองอีกครั้ง', 'error');
            }
          }}
        />
        <View className="min-w-[160px] flex-1">
          <Text variant="h1">{p.username || p.nickname}</Text>
          <Text variant="small" tone="muted">
            {providerLabels ? `เข้าสู่ระบบด้วย ${providerLabels} · ` : ''}สมาชิกตั้งแต่ {formatThaiDate(bangkokDay(me.user.createdAt))}
          </Text>
        </View>
        {hasActivePass ? (
          <PassLeft until={passUntil!} plan={me.passPlan ?? null} />
        ) : me.trial.state === 'paid' ? null : (
          <View testID="trial-countdown" className="w-full gap-2 md:w-auto md:min-w-[280px] md:max-w-[600px] md:flex-1">
            <View>
              <Text variant="small" tone="muted">
                {me.trial.state === 'trial' ? 'ทดลองฟรี เหลืออีก' : 'ทดลองฟรีหมดแล้ว'}
              </Text>
              <View className="flex-row flex-wrap items-baseline gap-x-2">
                <Text variant="num">{me.trial.daysLeft}</Text>
                <Text variant="h4">{`วัน จาก ${me.trial.totalDays} วัน`}</Text>
                <Text variant="small" tone="muted" className="ml-auto">
                  หมดวันที่ {formatThaiDate(me.trial.lastDay)}
                </Text>
              </View>
            </View>
            <View className="rounded-full border-[1.5px] border-cocoa-900 bg-white p-1">
              <ProgressLine pct={Math.round(((me.trial.totalDays - me.trial.daysLeft) / Math.max(1, me.trial.totalDays)) * 100)} />
            </View>
          </View>
        )}
      </Card>

      <PaymentHistory key={`pay-${me.user.id}`} />

      <View className="flex-row flex-wrap items-start gap-8 md:gap-10">
        <View className="min-w-full gap-8 sm:min-w-[300px] flex-[1.15]">
          <NotebookPaper filled={!(empty || editNotebook)} testID="notebook">
            <Text variant="h3" weight="bold" className="mb-2">
              สมุดกำลังใจ
            </Text>
            {empty || editNotebook ? (
              <NotebookEditor key={me.user.id} initial={p.notebook} disabled={saving} onSave={async (notebook, base) => {
                const changed: Partial<Notebook> = {};
                for (const k of ['goal', 'why', 'affirmation'] as const) if (notebook[k] !== base[k]) changed[k] = notebook[k];
                if (Object.keys(changed).length) await save(me.user.id, { notebook: changed as Notebook });
                setEditNotebook(false);
              }} onCancel={editNotebook ? () => setEditNotebook(false) : undefined} />
            ) : (
              <View className="gap-3">
                {(
                  [
                    ['เป้าหมายของฉัน', p.notebook.goal],
                    ['ทำไมฉันอยากเป็นครู', p.notebook.why],
                    ['คำที่อยากบอกตัวเอง', p.notebook.affirmation],
                  ] as const
                ).map(([label, text]) =>
                  text ? (
                    <View key={label}>
                      <Text variant="small" tone="muted">
                        {label}
                      </Text>
                      <Text variant="h4">{text}</Text>
                    </View>
                  ) : null,
                )}
                <Button variant="outline" size="sm" icon={<Pencil size={16} />} label="แก้ไข" onPress={() => setEditNotebook(true)} />
              </View>
            )}
          </NotebookPaper>
          {narrow ? null : devicesAndData}
        </View>

        <View className="min-w-full sm:min-w-[280px] flex-1 gap-8">
          <Card testID="my-info" tone="white" size="card" className="gap-3">
            <Highlight size="small">ข้อมูลของฉัน</Highlight>
            {editInfo ? (
              <InfoEditor key={me.user.id} profile={p} disabled={saving} onSave={async (n, b) => {
                // Only what this editor changed: another tab's newer value of a field left alone
                // is never sent back (birthday: null stays "cleared").
                const patch: Partial<KruProfile> = {};
                // The username is the name shown in the app too (nickname follows it).
                if (n.username && n.username !== (b.username ?? '')) Object.assign(patch, { username: n.username, nickname: n.username });
                if (n.fullName !== b.fullName) patch.fullName = n.fullName;
                if (n.birthday !== b.birthday) patch.birthday = n.birthday;
                if ((n.majorId ?? null) !== (b.majorId ?? null)) patch.majorId = n.majorId ?? null;
                if (Object.keys(patch).length) await save(me.user.id, patch);
                setEditInfo(false);
              }} onCancel={() => setEditInfo(false)} />
            ) : (
              <>
                {(
                  [
                    p.username ? ['ชื่อผู้ใช้', `@${p.username}`] : ['ชื่อเล่น', p.nickname],
                    ['วันเกิด', p.birthday ? formatThaiDate(p.birthday) : '–'],
                    ['วิชาเอก', p.majorId ? (kruMajor(p.majorId)?.title ?? p.majorId) : 'ยังไม่ระบุ'],
                    ['อีเมล', me.user.email ?? '–'],
                    ['เข้าสู่ระบบด้วย', providerLabels ?? '–'],
                  ] as const
                ).map(([k, v]) => (
                  <View key={k} className="flex-row gap-3">
                    <Text variant="body" tone="muted" className="w-24 sm:w-36">
                      {k}
                    </Text>
                    {/* A long email breaks anywhere instead of pushing past a narrow screen. */}
                    <Text
                      variant="body"
                      weight="medium"
                      className="flex-1"
                      testID={k === 'วิชาเอก' ? 'profile-major-value' : undefined}
                      style={k === 'อีเมล' ? ({ wordBreak: 'break-all' } as object) : undefined}
                    >
                      {v}
                    </Text>
                  </View>
                ))}
                <View className="flex-row items-center gap-3">
                  <Text variant="body" tone="muted" className="w-24 sm:w-36">
                    รูปโปรไฟล์
                  </Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="เปลี่ยนรูปโปรไฟล์" onPress={() => setEditAvatar(true)} className="rounded-full active:scale-95">
                    <AvatarBadge avatar={p.avatar} />
                  </Pressable>
                </View>
                <Button variant="outline" size="sm" label="แก้ไขข้อมูล" onPress={() => setEditInfo(true)} testID="edit-info" />
              </>
            )}
          </Card>

          <Card testID="my-plan" tone="honey" size="card" className="gap-3">
            <Highlight size="small" tone="white">
              แผนของฉัน
            </Highlight>
            {hasActivePass || me.trial.state === 'paid' ? (
              <View className="gap-1">
                <Text variant="h2">สมาชิก</Text>
                {passUntil && passUntil > Date.now() ? (
                  <Text variant="small" testID="plan-pass-until">
                    {`ใช้งานเต็มรูปแบบได้ถึง ${formatThaiDate(bangkokDay(passUntil))}`}
                  </Text>
                ) : null}
              </View>
            ) : planSource === 'promo' ? (
              <View className="gap-1">
                <Text variant="h2">สิทธิ์โปรโมชัน</Text>
                <Text variant="small">
                  {`ใช้งานได้ถึง ${formatThaiDate(me.trial.lastDay)}`}
                </Text>
              </View>
            ) : (
              <Text variant="h2">{me.trial.state === 'trial' ? 'ทดลองฟรี' : 'ทดลองฟรีหมดแล้ว'}</Text>
            )}
            <Button href="/kru/plans" label={isNativeCompanionMode() ? 'ตรวจสอบสิทธิ์การใช้งาน' : 'ดูแพ็กเกจ'} testID="profile-plans-link" />
          </Card>
          {narrow ? devicesAndData : null}

        </View>
      </View>
      <View className="gap-2">
        <Text className="text-center">มีปัญหาเรื่องบัญชีหรือการชำระเงิน?</Text>
        <LineAskBar testID="profile-support" />
      </View>
    </KruPage>
  );
}

function NotebookEditor({ initial, onSave, onCancel, disabled }: { initial: Notebook; onSave: (n: Notebook, base: Notebook) => Promise<void>; onCancel?: () => void; disabled: boolean }) {
  const [n, setN] = useState(initial);
  // What the editor opened with: only fields changed from it are sent (another tab's newer values stay).
  const base = useRef(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Fixed while its save is on its way: an edit then would be lost when the save closes the editor.
  const locked = busy || disabled;
  return (
    <View className="gap-3">
      <Text variant="small" tone="muted">
        ไม่บังคับ · เขียนสั้น ๆ บรรทัดเดียวก็พอ แล้วเราจะนำคำของคุณไปแสดงก่อนเริ่มฝึกทุกครั้ง
      </Text>
      <NotebookFields value={n} onChange={(v) => (locked ? undefined : setN(v))} errors={errors} />
      {errors.form ? (
        <Text variant="small" tone="danger" testID="notebook-form-error">
          {errors.form}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        {onCancel ? <Button variant="outline" label="ยกเลิก" onPress={onCancel} disabled={busy} /> : null}
        <Button
          label="บันทึก"
          busy={busy}
          disabled={disabled}
          testID="notebook-save"
          onPress={async () => {
            setBusy(true);
            try {
              await onSave(n, base.current);
            } catch (e) {
              setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </View>
  );
}

function InfoEditor({ profile, onSave, onCancel, disabled }: { profile: KruProfile; onSave: (p: KruProfile, base: KruProfile) => Promise<void>; onCancel: () => void; disabled: boolean }) {
  // What the editor opened with: only fields changed from it are sent.
  const base = useRef(profile);
  const [username, setUsername] = useState(profile.username ?? '');
  const uname = useUsernameCheck(username, profile.username ?? '');
  const [majorId, setMajorId] = useState<KruMajorId | null>(profile.majorId ?? null);
  // A major with no ภาค ข set yet shows as "coming soon", only once the live catalog is in and at least
  // one major has sets (a catalog with no major sets at all, e.g. a fresh dev setup, locks nothing).
  const { catalog, loaded: catalogLoaded } = useKruCatalog();
  const readyMajors = useMemo(() => {
    if (!catalogLoaded) return undefined;
    const ready = new Set(catalog.sets.filter((x) => x.partId === 'b' && x.majorId).map((x) => x.majorId as string));
    return ready.size > 0 ? ready : undefined;
  }, [catalog, catalogLoaded]);
  const [bd, setBd] = useState(() => {
    if (!profile.birthday) return { d: '', m: '', y: '' };
    const [y, m, d] = profile.birthday.split('-').map(Number) as [number, number, number];
    return { d: String(d), m: String(m), y: String(y + 543) };
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Fixed while its save is on its way: an edit then would be lost when the save closes the editor.
  const when = <T,>(f: (v: T) => void) => (v: T) => {
    if (!busy) f(v);
  };
  const submit = async () => {
    const any = bd.d || bd.m || bd.y;
    const birthday = any ? birthdayFromThai(Number(bd.d), Number(bd.m), Number(bd.y)) : null;
    if (any && !birthday) return setErrors({ birthday: 'วันเกิดไม่ถูกต้อง' });
    setBusy(true);
    try {
      await onSave({ ...profile, username: normalizeUsername(username), birthday, majorId }, base.current);
    } catch (e) {
      setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-3">
      <UsernameField
        value={username}
        onChange={when((v: string) => {
          setUsername(v);
          if (errors.username || errors.nickname) setErrors(({ username: _u, nickname: _n, ...rest }) => rest);
        })}
        check={uname}
        error={errors.username ?? errors.nickname}
        testID="info-username"
      />
      <View className="gap-1.5">
        <Text variant="small" weight="medium">
          วันเกิด (วัน เดือน ปี พ.ศ.)
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {(['d', 'm', 'y'] as const).map((k) => (
            <NumberBox key={k} value={bd[k]} onChange={when((v: string) => setBd((o) => ({ ...o, [k]: v })))} width={k === 'y' ? 110 : 80} accessibilityLabel={{ d: 'วัน', m: 'เดือน', y: 'ปี พ.ศ.' }[k]} />
          ))}
        </View>
        {errors.birthday ? (
          <Text variant="small" tone="danger">
            {errors.birthday}
          </Text>
        ) : null}
      </View>
      <View className="gap-1.5">
        <Text variant="small" weight="medium">
          วิชาเอกเป้าหมาย
        </Text>
        <MajorPicker value={majorId} onChange={when(setMajorId)} error={errors.majorId} disabled={busy || disabled} readyMajors={readyMajors} />
      </View>
      {errors.form ? (
        <Text variant="small" tone="danger" testID="info-form-error">
          {errors.form}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button variant="outline" label="ยกเลิก" onPress={onCancel} disabled={busy} />
        <Button label="บันทึก" busy={busy} disabled={disabled} onPress={submit} testID="info-save" />
      </View>
    </View>
  );
}

function describeUserAgent(ua: string | null): string {
  if (!ua) return 'เบราว์เซอร์ไม่ทราบชนิด';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua) && !/Chromium\//.test(ua)
      ? 'Chrome'
      : /Safari\//.test(ua) && !/Chrome\//.test(ua)
        ? 'Safari'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Line\//i.test(ua)
            ? 'LINE Browser'
            : 'เบราว์เซอร์';
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} บน ${os}` : browser;
}

/** Active devices card (#50): lists current sessions with limit and per-device sign-out. */
function DevicesCard({ userId }: { userId: string }) {
  const sessions = useKruData(() => kruApi.sessions(userId), [userId], { toast: false });
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const revoke = async (s: KruSessionItem) => {
    if (revokingId) return;
    setRevokingId(s.id);
    try {
      await kruApi.revokeSession(s.id, userId);
      if (s.current) {
        signOutKru();
        router.replace('/login');
        return;
      }
      showToast('ออกจากระบบอุปกรณ์นั้นแล้ว');
      sessions.reload();
    } catch (e) {
      toastError(e, 'ออกจากระบบอุปกรณ์ไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setRevokingId(null);
    }
  };
  const list = sessions.data?.sessions ?? [];
  const max = sessions.data?.maxDevices ?? 2;
  return (
    <Card testID="active-devices-card" tone="white" size="card" className="gap-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Highlight size="small">อุปกรณ์ที่เข้าสู่ระบบอยู่</Highlight>
        <Pill testID="devices-limit-pill">
          <Text variant="caption" weight="bold">{`${list.length} / ${max} เครื่อง`}</Text>
        </Pill>
      </View>
      <Text variant="small" tone="muted">
        {`เข้าสู่ระบบพร้อมกันได้สูงสุด ${max} อุปกรณ์ หากเกินจำนวนระบบจะออกจากระบบเครื่องเก่าให้อัตโนมัติ`}
      </Text>
      {sessions.loading && !sessions.data ? <Loading /> : null}
      {sessions.error && !sessions.data ? (
        <ErrorState message={errorMessage(sessions.error, 'โหลดรายการอุปกรณ์ไม่สำเร็จ')} onRetry={sessions.reload} />
      ) : null}
      {sessions.data ? (
        <View className="gap-3" testID="devices-list">
          {list.length === 0 ? (
            <Text variant="small" tone="muted">ไม่พบอุปกรณ์อื่นที่เข้าสู่ระบบอยู่</Text>
          ) : (
            list.map((s) => (
              <View
                key={s.id}
                testID={`device-row-${s.id}`}
                className="flex-row flex-wrap items-center justify-between gap-3 rounded-[16px] border border-cocoa-200 bg-hive-100 p-4"
              >
                <View className="min-w-[180px] flex-1 gap-1">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Text weight="bold">{describeUserAgent(s.userAgent)}</Text>
                    {s.current ? (
                      <Pill>
                        <Text variant="caption" weight="bold">เครื่องนี้</Text>
                      </Pill>
                    ) : null}
                  </View>
                  <Text variant="caption" tone="muted">
                    {`เข้าสู่ระบบเมื่อ ${formatThaiDate(bangkokDay(s.createdAt))}`}
                  </Text>
                </View>
                <Button
                  variant="outline"
                  size="sm"
                  label="ออกจากระบบ"
                  busy={revokingId === s.id}
                  disabled={!!revokingId && revokingId !== s.id}
                  onPress={() => void revoke(s)}
                  testID={`device-revoke-${s.id}`}
                />
              </View>
            ))
          )}
        </View>
      ) : null}
    </Card>
  );
}

/**
 * ข้อมูลของฉันและบัญชี: the learner's PDPA rights in one place. Download my data (sections 30-31)
 * and delete the account with all its data (section 33, POST /api/account/delete), after a popup
 * that says what goes and asks them to type "ลบ".
 */
function MyDataCard({ userId, provider }: { userId: string; provider: keyof typeof PROVIDER_TEXT | null }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // A download answers only while this card (and so this learner, see its key) is on screen: one
  // that finishes after a sign-out or another learner's sign-in is dropped, never saved.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { blob, fileName } = await exportMyData(userId, { kru: true });
      if (!alive.current || getKruMe()?.user.id !== userId) return;
      if (!saveFile(blob, fileName)) showToast('อุปกรณ์นี้บันทึกไฟล์ไม่ได้ ลองจากคอมพิวเตอร์หรือเบราว์เซอร์อื่น', 'error');
      else showToast('ดาวน์โหลดข้อมูลของฉันแล้ว');
    } catch (e) {
      if (alive.current) toastError(e, 'ดาวน์โหลดไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Card testID="my-data" tone="white" size="card" className="gap-4">
      <Highlight size="small">ข้อมูลของฉันและบัญชี</Highlight>
      <Text variant="small" tone="muted">
        ตามพ.ร.บ.คุ้มครองข้อมูลส่วนบุคคล คุณขอสำเนาข้อมูลหรือลบบัญชีได้เองทุกเมื่อ
      </Text>
      <Button variant="outline" icon={<Download size={18} />} label="ดาวน์โหลดข้อมูลของฉัน" onPress={download} busy={busy} testID="download-data" />
      <Divider />
      <Button variant="danger" label="ลบบัญชีและข้อมูล" onPress={() => setConfirming(true)} testID="delete-account" />
      <TextLink href="/kru/privacy" label="อ่านนโยบายความเป็นส่วนตัว" />
      <DeletePopup visible={confirming} userId={userId} provider={provider} onClose={() => setConfirming(false)} />
    </Card>
  );
}

function DeletePopup({ visible, userId, provider, onClose }: { visible: boolean; userId: string; provider: keyof typeof PROVIDER_TEXT | null; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.normalize('NFC').trim() === DELETE_CONFIRM_WORD;
  // Every opening starts from an empty box: the word is typed each time.
  useEffect(() => {
    if (visible) {
      setTyped('');
      setError(null);
    }
  }, [visible]);
  // An answer that comes after the learner left this page, or after another account signed in here,
  // changes nothing on screen: the request deleted `userId`, not whoever is shown now.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const stillHere = () => {
    const shown = getKruMe();
    return alive.current && (!shown || shown.user.id === userId);
  };
  const close = () => {
    if (!busy) onClose();
  };
  const confirm = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(typed.trim(), userId, { kru: true });
      if (!stillHere()) return;
      signOutKru();
      router.replace('/login?deleted=1');
    } catch (e) {
      if (!stillHere()) return;
      setError(
        e instanceof ApiError && e.status === 409
          ? 'บัญชีในเบราว์เซอร์นี้เปลี่ยนไปแล้ว (อาจเข้าสู่ระบบจากแท็บอื่น) ยังไม่ได้ลบอะไร โหลดหน้าใหม่แล้วลองอีกครั้ง'
          : e instanceof ApiError && e.status === 401
            ? 'ไม่พบการเข้าสู่ระบบในเบราว์เซอร์นี้ เข้าสู่ระบบใหม่แล้วลองอีกครั้ง'
            : e instanceof ApiError && e.status < 500
              ? 'ลบไม่สำเร็จ ลองอีกครั้ง ยังไม่ได้ลบอะไร'
              : // No answer (or a server error): the deletion may have gone through. The retry sends
                // the same request, so its receipt tells the outcome and nothing is deleted twice.
                'ยังไม่ทราบผลการลบ เพราะไม่ได้รับคำตอบจากระบบ ตรวจอินเทอร์เน็ตแล้วกด "ลบถาวร" อีกครั้งเพื่อตรวจสอบ ระบบจะไม่ลบซ้ำ',
      );
      setBusy(false);
    }
  };
  return (
    <Popup visible={visible} onClose={close} title="ลบบัญชีและข้อมูลถาวร?" testID="delete-popup">
      <Text>ระบบจะลบทันทีและกู้คืนไม่ได้ สิ่งที่จะถูกลบ:</Text>
      <View className="gap-1.5">
        {[
          provider === 'line' || provider === 'google'
            ? `บัญชี BeeReady และการเชื่อมกับ ${PROVIDER_TEXT[provider]} (บัญชี ${PROVIDER_TEXT[provider]} ของคุณไม่ถูกลบ)`
            : 'บัญชี อีเมล และรหัสผ่าน',
          'โปรไฟล์ วันเกิด รูปโปรไฟล์ และสมุดกำลังใจ',
          'ความคืบหน้าบทเรียน ชุดฝึก คำตอบ คะแนน และเฉลยที่เคยดู',
          'ปฏิทินและสิ่งที่บันทึกไว้',
          'การเข้าสู่ระบบในทุกอุปกรณ์ และข้อมูลในเครื่องนี้ (รวมลายมือบนบทเรียน)',
        ].map((t) => (
          <View key={t} className="flex-row gap-2">
            <Text tone="muted">•</Text>
            <Text variant="small" className="flex-1">
              {t}
            </Text>
          </View>
        ))}
      </View>
      <Text variant="small" tone="muted">
        ถ้าระบบขัดข้องระหว่างลบ ระบบจะลองลบส่วนที่ค้างซ้ำทุกชั่วโมงจนกว่าจะลบเสร็จ สำเนาสำรองของระบบหมดอายุภายใน 30 วัน อยากเก็บไว้ดู ดาวน์โหลดข้อมูลของฉันก่อนได้
      </Text>
      <TextField
        label={`พิมพ์คำว่า "${DELETE_CONFIRM_WORD}" เพื่อยืนยัน`}
        value={typed}
        onChange={setTyped}
        placeholder={DELETE_CONFIRM_WORD}
        editable={!busy}
        onSubmitEditing={confirm}
        testID="delete-confirm-input"
      />
      {error ? (
        <Text variant="small" tone="danger" testID="delete-error">
          {error}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button variant="outline" label="ยกเลิก" onPress={close} disabled={busy} />
        <Button variant="danger" label="ลบถาวร" onPress={confirm} busy={busy} disabled={!ready} testID="delete-confirm" />
      </View>
    </Popup>
  );
}

const DAY_MS = 86_400_000;

/** Paid banner side (approved): days left of the pass, green bar, end date. */
function PassLeft({ until, plan }: { until: number; plan: 'month' | 'year' | null }) {
  const left = Math.max(0, Math.ceil((until - Date.now()) / DAY_MS));
  const total = plan === 'month' ? 30 : 365;
  return (
    <View testID="pass-left" className="w-full gap-2 md:w-auto md:min-w-[280px] md:max-w-[482px] md:flex-1">
      <View className="flex-row items-center justify-between">
        <Text variant="small" tone="muted">ใช้งานได้อีก</Text>
        {plan ? (
          <View className="rounded-full bg-cocoa-900 px-3 py-0.5">
            <Text variant="caption" weight="bold" tone="honey">{plan === 'year' ? 'แพ็กเกจรายปี' : 'แพ็กเกจรายเดือน'}</Text>
          </View>
        ) : null}
      </View>
      <View className="flex-row items-baseline gap-2">
        <Text variant="num" weight="bold">{left}</Text>
        <Text variant="h4">วัน</Text>
      </View>
      <View className="h-4 rounded-full border-[1.5px] border-cocoa-900 bg-white p-0.5">
        <View className="h-full rounded-full bg-[#2E9E5B]" style={{ width: `${Math.min(100, Math.round((left / total) * 100))}%` }} />
      </View>
      <Text variant="small" tone="muted" className="text-right">{`หมดวันที่ ${formatThaiDate(bangkokDay(until))} · ไม่ตัดเงินอัตโนมัติ`}</Text>
    </View>
  );
}

/** Approved payment history: date, plan · method, amount ✓ ชำระแล้ว, receipt link. */
function PaymentHistory() {
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  useEffect(() => {
    let alive = true;
    api.billingHistory().then((r) => alive && setRows(r.rows)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!rows || rows.length === 0) return null;
  return (
    <View testID="payment-history" className="rounded-[24px] border-[1.5px] border-cocoa-900 bg-white px-4 py-5 md:rounded-[28px] md:px-8 md:py-7">
      <View className="flex-row flex-wrap items-center justify-between gap-3">
        <Text variant="h4" weight="bold" className="md:text-[19px]">ประวัติการชำระเงิน</Text>
        {isNativeCompanionMode() ? null : <TextLink href="/kru/plans" label="ซื้อเพิ่ม/ต่ออายุ" size="body" testID="history-buy" />}
      </View>
      <View className="mt-3.5">
        {rows.map((r, i) => (
          // The last row ends at the card's own padding (L, 2026-12-20: no extra space at the bottom).
          <View key={r.id} className={`flex-row flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#EADBBE] pt-4 ${i === rows.length - 1 ? 'pb-0' : 'pb-4'}`}>
            <Text variant="small" tone="muted" className="w-full md:w-[200px] md:text-[17px] md:text-cocoa-ink">
              {`${formatThaiDate(bangkokDay(r.paidAt))} · ${new Date(r.paidAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}`}
            </Text>
            <Text className="min-w-[140px] flex-1">{`แพ็กเกจ${r.plan === 'year' ? 'รายปี' : 'รายเดือน'} · ${r.method === 'promptpay' ? 'พร้อมเพย์' : 'บัตร'}`}</Text>
            <Text weight="bold" tone={r.refunded ? 'muted' : 'success'} className="md:w-[140px]">
              {`฿${r.amount.toLocaleString('th-TH')} ${r.refunded ? 'คืนเงินแล้ว' : '✓ ชำระแล้ว'}`}
            </Text>
            <View className="w-full md:w-[160px] md:items-end">
              <TextLink href={`/kru/receipt?id=${encodeURIComponent(r.id)}` as never} label="ดูใบเสร็จ" size="body" testID="history-receipt" />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
