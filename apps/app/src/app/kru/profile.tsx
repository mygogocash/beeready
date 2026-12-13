import { type Avatar, type KruProfile, type Notebook, bangkokDay, birthdayFromThai, formatThaiDate, isNotebookEmpty } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Highlight, Loading, Pencil, NotebookPaper, NumberBox, ProgressLine, Text } from '@/components/bee';

import { Field } from '@/components/kru/auth';
import { AvatarBadge, BackLink, KruPage } from '@/components/kru/page';
import { AvatarPicker, NotebookFields } from '@/components/kru/profile-fields';
import { ApiError } from '@/lib/api';
import { fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { showToast } from '@/lib/kru-toast';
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
      await kruApi.patchProfile(draftUserId, patch);
      await refreshKruMe();
      showToast('บันทึกแล้ว');
    } finally {
      setSaving(false);
    }
  };
  const empty = isNotebookEmpty(p.notebook);
  return (
    <KruPage testID="kru-profile">
      <BackLink href="/kru" label="กลับหน้าแรก" />
      <Card tone="cream" size="panel" outline={false} className="flex-row flex-wrap items-center gap-5">
        <AvatarBadge avatar={p.avatar} size={84} />
        <View className="flex-1">
          <Text variant="h2">{p.fullName || p.nickname}</Text>
          <Text variant="small" tone="muted">
            {me.user.provider ? `เข้าสู่ระบบด้วย ${PROVIDER_TEXT[me.user.provider]} · ` : ''}สมาชิกตั้งแต่ {formatThaiDate(bangkokDay(me.user.createdAt))}
          </Text>
        </View>
      </Card>

      <View className="flex-row flex-wrap items-start gap-8 md:gap-10">
        <View className="min-w-full sm:min-w-[300px] flex-[1.15]">
          <NotebookPaper filled={!(empty || editNotebook)} testID="notebook">
            <Text variant="h3" weight="bold" className="mb-2">
              สมุดกำลังใจ
            </Text>
            {empty || editNotebook ? (
              <NotebookEditor key={me.user.id} initial={p.notebook} disabled={saving} onSave={async (notebook) => (await save(me.user.id, { notebook }), setEditNotebook(false))} onCancel={editNotebook ? () => setEditNotebook(false) : undefined} />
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
                      <Text variant="caption" tone="muted">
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
        </View>

        <View className="min-w-full sm:min-w-[280px] flex-1 gap-8">
          <Card testID="my-info" tone="white" size="card" className="gap-3">
            <Highlight size="small">ข้อมูลของฉัน</Highlight>
            {editInfo ? (
              <InfoEditor key={me.user.id} profile={p} disabled={saving} onSave={async ({ nickname, fullName, birthday, avatar }) => (await save(me.user.id, { nickname, fullName, birthday, avatar }), setEditInfo(false))} onCancel={() => setEditInfo(false)} />
            ) : (
              <>
                {(
                  [
                    ['ชื่อ', p.fullName || '–'],
                    ['ชื่อเล่น', p.nickname],
                    ['วันเกิด', p.birthday ? formatThaiDate(p.birthday) : '–'],
                    ['อีเมล', me.user.email ?? '–'],
                    ['เข้าสู่ระบบด้วย', me.user.provider ? PROVIDER_TEXT[me.user.provider] : '–'],
                  ] as const
                ).map(([k, v]) => (
                  <View key={k} className="flex-row gap-3">
                    <Text variant="small" tone="muted" className="w-32">
                      {k}
                    </Text>
                    {/* A long email breaks anywhere instead of pushing past a narrow screen. */}
                    <Text variant="small" weight="medium" className="flex-1" style={k === 'อีเมล' ? ({ wordBreak: 'break-all' } as object) : undefined}>
                      {v}
                    </Text>
                  </View>
                ))}
                <View className="flex-row items-center gap-3">
                  <Text variant="small" tone="muted" className="w-32">
                    รูปโปรไฟล์
                  </Text>
                  <AvatarBadge avatar={p.avatar} />
                </View>
                <Button variant="outline" size="sm" label="แก้ไขข้อมูล" onPress={() => setEditInfo(true)} testID="edit-info" />
              </>
            )}
          </Card>

          <Card testID="my-plan" tone="honey" size="card" className="gap-3">
            <Highlight size="small" tone="white">
              แผนของฉัน
            </Highlight>
            {me.trial.state === 'paid' ? (
              <Text variant="h2">สมาชิก</Text>
            ) : (
              <>
                <Text variant="h2">{me.trial.state === 'trial' ? 'ทดลองฟรี' : 'ทดลองฟรีหมดแล้ว'}</Text>
                <Text variant="small">
                  เหลือ {me.trial.daysLeft} จาก {me.trial.totalDays} วัน · หมดวันที่ {formatThaiDate(me.trial.lastDay)}
                </Text>
                <View className="rounded-full border border-cocoa-900 bg-white p-0.5">
                  <ProgressLine pct={Math.round(((me.trial.totalDays - me.trial.daysLeft) / Math.max(1, me.trial.totalDays)) * 100)} />
                </View>
              </>
            )}
            <Button label="ดูแพ็กเกจ (เร็ว ๆ นี้)" disabled />
          </Card>
        </View>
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
      <Text variant="small" tone="muted">
        ไม่บังคับ · เขียนสั้น ๆ บรรทัดเดียวก็พอ แล้วเราจะนำคำของคุณไปแสดงก่อนเริ่มฝึกทุกครั้ง
      </Text>
      <NotebookFields value={n} onChange={setN} errors={errors} />
      {errors.form ? (
        <Text variant="small" tone="danger" testID="notebook-form-error">
          {errors.form}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        {onCancel ? <Button variant="outline" label="ยกเลิก" onPress={onCancel} /> : null}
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
      <View className="gap-1.5">
        <Text variant="small" weight="medium">
          วันเกิด (วัน เดือน ปี พ.ศ.)
        </Text>
        <View className="flex-row gap-2">
          {(['d', 'm', 'y'] as const).map((k) => (
            <NumberBox key={k} value={bd[k]} onChange={(v) => setBd((o) => ({ ...o, [k]: v }))} width={k === 'y' ? 110 : 80} accessibilityLabel={{ d: 'วัน', m: 'เดือน', y: 'ปี พ.ศ.' }[k]} />
          ))}
        </View>
        {errors.birthday ? (
          <Text variant="small" tone="danger">
            {errors.birthday}
          </Text>
        ) : null}
      </View>
      <Text variant="small" weight="medium">
        รูปโปรไฟล์
      </Text>
      <AvatarPicker value={avatar} onChange={setAvatar} />
      {errors.form ? (
        <Text variant="small" tone="danger" testID="info-form-error">
          {errors.form}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button variant="outline" label="ยกเลิก" onPress={onCancel} />
        <Button label="บันทึก" busy={busy} disabled={disabled} onPress={submit} testID="info-save" />
      </View>
    </View>
  );
}
