import { type Avatar, type KruProfile, type Notebook, bangkokDay, birthdayFromThai, formatThaiDate, isNotebookEmpty } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { TextInput, View } from 'react-native';

import { Field } from '@/components/kru/auth';
import { AvatarBadge, BackLink, KruPage } from '@/components/kru/page';
import { AvatarPicker, NotebookFields } from '@/components/kru/profile-fields';
import { Button, Loading, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { getKruMe, refreshKruMe, useKruMe } from '@/lib/kru-hooks';

const PROVIDER_TEXT = { email: 'อีเมล', line: 'LINE', google: 'Google' } as const;

/** Profile: the notebook (cream when written, white form when empty), my info, the avatar and the plan. */
export default function Profile() {
  const me = useKruMe();
  const [editInfo, setEditInfo] = useState(false);
  const [editNotebook, setEditNotebook] = useState(false);
  const [saving, setSaving] = useState(false);
  // A sign-in as someone else (another tab) closes open editors, so one account's draft is never
  // shown to, or saved onto, the other.
  const userId = me?.user.id;
  useEffect(() => {
    setEditInfo(false);
    setEditNotebook(false);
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
      await kruApi.saveProfile(draftUserId, { ...(latest.profile ?? p), ...patch });
      await refreshKruMe();
    } finally {
      setSaving(false);
    }
  };
  const empty = isNotebookEmpty(p.notebook);
  return (
    <KruPage testID="kru-profile">
      <BackLink href="/kru" label="กลับหน้าแรก" />
      <View className="flex-row items-center gap-4">
        <AvatarBadge avatar={p.avatar} size={72} />
        <View>
          <T className="text-3xl font-bold">{p.fullName || p.nickname}</T>
          <T className="text-sm text-ink-500">
            {me.user.provider ? `เข้าสู่ระบบด้วย ${PROVIDER_TEXT[me.user.provider]} · ` : ''}สมาชิกตั้งแต่ {formatThaiDate(bangkokDay(me.user.createdAt))}
          </T>
        </View>
      </View>

      <View testID="notebook" className={`gap-3 rounded-3xl border border-ink-900 p-6 ${empty || editNotebook ? 'bg-white' : 'bg-honey-50'}`}>
        <T className="text-xl font-bold">สมุดกำลังใจ</T>
        {empty || editNotebook ? (
          <NotebookEditor key={me.user.id} initial={p.notebook} disabled={saving} onSave={async (notebook) => (await save(me.user.id, { notebook }), setEditNotebook(false))} onCancel={editNotebook ? () => setEditNotebook(false) : undefined} />
        ) : (
          <>
            {(
              [
                ['เป้าหมายของฉัน', p.notebook.goal],
                ['ทำไมฉันอยากเป็นครู', p.notebook.why],
                ['คำที่อยากบอกตัวเอง', p.notebook.affirmation],
              ] as const
            ).map(([label, text]) =>
              text ? (
                <View key={label}>
                  <T className="text-sm text-ink-500">{label}</T>
                  <T className="text-lg">{text}</T>
                </View>
              ) : null,
            )}
            <Button variant="ghost" label="แก้ไข" onPress={() => setEditNotebook(true)} className="self-start" />
          </>
        )}
      </View>

      <View testID="my-info" className="gap-3 rounded-3xl border border-ink-900 p-6">
        <T className="text-xl font-bold">ข้อมูลของฉัน</T>
        {editInfo ? (
          <InfoEditor key={me.user.id} profile={p} disabled={saving} onSave={async ({ nickname, fullName, birthday, avatar }) => (await save(me.user.id, { nickname, fullName, birthday, avatar }), setEditInfo(false))} onCancel={() => setEditInfo(false)} />
        ) : (
          <>
            <T>ชื่อ {p.fullName || '–'}</T>
            <T>ชื่อเล่น {p.nickname}</T>
            <T>วันเกิด {p.birthday ? formatThaiDate(p.birthday) : '–'}</T>
            <T>อีเมล {me.user.email ?? '–'}</T>
            <View className="flex-row items-center gap-2">
              <T>รูปโปรไฟล์</T>
              <AvatarBadge avatar={p.avatar} />
            </View>
            <Button variant="ghost" label="แก้ไขข้อมูล" onPress={() => setEditInfo(true)} className="self-start" testID="edit-info" />
          </>
        )}
      </View>

      <View testID="my-plan" className="gap-2 rounded-3xl border border-ink-900 p-6">
        <T className="text-xl font-bold">แผนของฉัน</T>
        {me.trial.state === 'paid' ? (
          <T>สมาชิก</T>
        ) : (
          <>
            <T className="text-lg font-bold">{me.trial.state === 'trial' ? 'ทดลองฟรี' : 'ทดลองฟรีหมดแล้ว'}</T>
            <T>
              เหลือ {me.trial.daysLeft} จาก {me.trial.totalDays} วัน · หมดวันที่ {formatThaiDate(me.trial.lastDay)}
            </T>
          </>
        )}
        <Button variant="ghost" label="ดูแพ็กเกจ (เร็ว ๆ นี้)" disabled className="self-start" />
      </View>
    </KruPage>
  );
}

function NotebookEditor({ initial, onSave, onCancel, disabled }: { initial: Notebook; onSave: (n: Notebook) => Promise<void>; onCancel?: () => void; disabled: boolean }) {
  const [n, setN] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-3">
      <T className="text-sm text-ink-500">ไม่บังคับ · เขียนสั้น ๆ บรรทัดเดียวก็พอ แล้วเราจะนำคำของคุณไปแสดงก่อนเริ่มฝึกทุกครั้ง</T>
      <NotebookFields value={n} onChange={setN} errors={errors} />
      {errors.form ? <T className="text-sm text-bad-500" testID="notebook-form-error">{errors.form}</T> : null}
      <View className="flex-row gap-2">
        {onCancel ? <Button variant="ghost" label="ยกเลิก" onPress={onCancel} /> : null}
        <Button
          label="บันทึก"
          busy={busy}
          disabled={disabled}
          testID="notebook-save"
          onPress={async () => {
            setBusy(true);
            try {
              await onSave(n);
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

function InfoEditor({ profile, onSave, onCancel, disabled }: { profile: KruProfile; onSave: (p: KruProfile) => Promise<void>; onCancel: () => void; disabled: boolean }) {
  const [nickname, setNickname] = useState(profile.nickname);
  const [fullName, setFullName] = useState(profile.fullName);
  const [avatar, setAvatar] = useState<Avatar>(profile.avatar);
  const [bd, setBd] = useState({ d: '', m: '', y: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (profile.birthday) {
      const [y, m, d] = profile.birthday.split('-').map(Number) as [number, number, number];
      setBd({ d: String(d), m: String(m), y: String(y + 543) });
    }
  }, [profile.birthday]);
  const submit = async () => {
    const any = bd.d || bd.m || bd.y;
    const birthday = any ? birthdayFromThai(Number(bd.d), Number(bd.m), Number(bd.y)) : null;
    if (any && !birthday) return setErrors({ birthday: 'วันเกิดไม่ถูกต้อง' });
    setBusy(true);
    try {
      await onSave({ ...profile, nickname, fullName, birthday, avatar });
    } catch (e) {
      setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-3">
      <Field label="ชื่อ" value={fullName} onChange={setFullName} error={errors.fullName} />
      <Field label="ชื่อเล่น" value={nickname} onChange={setNickname} error={errors.nickname} />
      <View className="gap-1">
        <T className="text-sm text-ink-700">วันเกิด (วัน เดือน ปี พ.ศ.)</T>
        <View className="flex-row gap-2">
          {(['d', 'm', 'y'] as const).map((k) => (
            <TextInput key={k} value={bd[k]} onChangeText={(v) => setBd((o) => ({ ...o, [k]: v }))} keyboardType="number-pad" className="w-24 rounded-xl border border-ink-300 px-3 py-2 font-thai" />
          ))}
        </View>
        {errors.birthday ? <T className="text-sm text-bad-500">{errors.birthday}</T> : null}
      </View>
      <T className="text-sm text-ink-700">รูปโปรไฟล์</T>
      <AvatarPicker value={avatar} onChange={setAvatar} />
      {errors.form ? <T className="text-sm text-bad-500" testID="info-form-error">{errors.form}</T> : null}
      <View className="flex-row gap-2">
        <Button variant="ghost" label="ยกเลิก" onPress={onCancel} />
        <Button label="บันทึก" busy={busy} disabled={disabled} onPress={submit} testID="info-save" />
      </View>
    </View>
  );
}
