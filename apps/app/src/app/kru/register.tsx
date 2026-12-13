import {
  type Avatar,
  DEFAULT_AVATAR,
  EMPTY_NOTEBOOK,
  type KruProfile,
  type Notebook,
  birthdayFromThai,
} from '@beeready/shared';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { AuthIntro, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { AvatarPicker, NotebookFields } from '@/components/kru/profile-fields';
import { Button, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { refreshKruMe, useKruMe } from '@/lib/kru-hooks';

/**
 * Register, 2 steps:
 * 1. account: LINE / Google, or nickname + birthday (พ.ศ.) + email + password + consent. A LINE or
 *    Google sign-up comes back here signed in and fills in the nickname and birthday only.
 * 2. สมุดกำลังใจ (optional) and the preset avatar with its background colour.
 */
export default function Register() {
  const { step } = useLocalSearchParams<{ step?: string }>();
  const me = useKruMe({ redirect: false, requireProfile: false });
  // Someone who already joined never sees step 1 again: it would replace their saved profile.
  const done = !!me?.profile && step !== '2';
  useEffect(() => {
    if (done) router.replace('/kru');
  }, [done]);
  // Signed in without a profile (social sign-up), or the email sign-up just done: step 1 or 2.
  return (
    <KruPage auth="register" testID="kru-register">
      {done ? null : step === '2' && me?.profile ? (
        <StepTwo userId={me.user.id} profile={me.profile} />
      ) : (
        <StepOne signedInAs={me?.user.id ?? null} defaultName={me?.user.name ?? ''} />
      )}
    </KruPage>
  );
}

function StepOne({ signedInAs, defaultName }: { signedInAs: string | null; defaultName: string }) {
  const signedIn = signedInAs !== null;
  const [nickname, setNickname] = useState(defaultName);
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (defaultName && !nickname) setNickname(defaultName);
  }, [defaultName, nickname]);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!nickname.trim()) e.nickname = 'กรอกชื่อเล่น';
    const birthday = day || month || year ? birthdayFromThai(Number(day), Number(month), Number(year)) : null;
    if ((day || month || year) && !birthday) e.birthday = 'วันเกิดไม่ถูกต้อง';
    if (!signedIn) {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = 'อีเมลไม่ถูกต้อง';
      if (password.length < 8) e.password = 'รหัสผ่านอย่างน้อย 8 ตัว';
    }
    if (!consent) e.consent = 'กรุณายอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัว';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      // The profile goes to the account this form made or was opened for, never another one.
      let userId = signedInAs;
      if (userId === null) {
        try {
          userId = (await kruApi.signUpEmail({ name: nickname.trim(), email: email.trim(), password })).user.id;
        } catch (e) {
          // Better Auth answers a taken email with USER_ALREADY_EXISTS*; anything else is the form's.
          const taken = e instanceof ApiError && e.code.startsWith('USER_ALREADY_EXISTS');
          setErrors(taken ? { email: errorMessage(e) } : { form: errorMessage(e, 'สมัครไม่สำเร็จ ลองอีกครั้ง') });
          return;
        }
      }
      const profile: KruProfile = { nickname: nickname.trim(), fullName: '', birthday, avatar: DEFAULT_AVATAR, notebook: EMPTY_NOTEBOOK };
      // Create only: if another tab already joined, its profile (and notebook) stays as it is.
      await kruApi.createProfile(userId, profile);
      await refreshKruMe();
      router.replace('/kru/register?step=2');
    } catch (err) {
      setErrors({ form: formError(err) ?? '', ...fieldErrors(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="flex-row flex-wrap gap-10 py-8">
      <AuthIntro />
      <View className="min-w-[300px] flex-1 gap-4 rounded-3xl border border-ink-300 p-6">
        <T className="text-sm text-ink-500">ขั้นที่ 1 จาก 2 · บัญชี</T>
        <T className="text-2xl font-bold">สมัครเพื่อทดลองใช้ฟรี 7 วัน</T>
        <T className="text-ink-700">ใช้ได้ทุกบทเรียนและชุดฝึก ครบ 7 วัน</T>
        {signedIn ? null : (
          <>
            <SocialButtons verb="สมัคร" />
            <T className="text-center text-sm text-ink-500">หรือใช้อีเมล</T>
          </>
        )}
        <Field label="ชื่อเล่น" value={nickname} onChange={setNickname} placeholder="เช่น มายด์" error={errors.nickname} testID="reg-nickname" />
        <View className="gap-1">
          <T className="text-sm text-ink-700">วันเกิด</T>
          <View className="flex-row gap-2">
            <TextInput value={day} onChangeText={setDay} placeholder="วัน" keyboardType="number-pad" className="w-16 rounded-xl border border-ink-300 px-3 py-3 font-thai" testID="reg-bday-d" />
            <TextInput value={month} onChangeText={setMonth} placeholder="เดือน" keyboardType="number-pad" className="w-20 rounded-xl border border-ink-300 px-3 py-3 font-thai" testID="reg-bday-m" />
            <TextInput value={year} onChangeText={setYear} placeholder="ปี (พ.ศ.)" keyboardType="number-pad" className="w-28 rounded-xl border border-ink-300 px-3 py-3 font-thai" testID="reg-bday-y" />
          </View>
          {errors.birthday ? <T className="text-sm text-bad-500">{errors.birthday}</T> : null}
        </View>
        {signedIn ? null : (
          <>
            <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" error={errors.email} testID="reg-email" />
            <Field label="รหัสผ่าน" value={password} onChange={setPassword} placeholder="อย่างน้อย 8 ตัว" secure error={errors.password} testID="reg-password" />
          </>
        )}
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent((c) => !c)} className="flex-row items-center gap-2" testID="reg-consent">
          <View className={`h-5 w-5 rounded border border-ink-700 ${consent ? 'bg-navy-900' : ''}`} />
          <T className="text-sm">ยอมรับ เงื่อนไขการใช้งาน และ นโยบายความเป็นส่วนตัว</T>
        </Pressable>
        {errors.consent ? <T className="text-sm text-bad-500">{errors.consent}</T> : null}
        {errors.form ? <T className="text-sm text-bad-500">{errors.form}</T> : null}
        <Button label="ถัดไป" onPress={submit} busy={busy} testID="reg-next" />
        <Link href="/kru/login" className="self-center">
          <T className="text-sm">
            มีบัญชีแล้ว? <T className="font-bold underline">เข้าสู่ระบบ</T>
          </T>
        </Link>
      </View>
    </View>
  );
}

function StepTwo({ userId, profile }: { userId: string; profile: KruProfile }) {
  const [notebook, setNotebook] = useState<Notebook>(profile.notebook);
  const [avatar, setAvatar] = useState<Avatar>(profile.avatar);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (withNotebook: boolean) => {
    setBusy(true);
    try {
      // Only the fields of this step: a name or birthday changed in another tab meanwhile stays.
      await kruApi.patchProfile(userId, withNotebook ? { avatar, notebook } : { avatar });
      await refreshKruMe();
      router.replace('/kru');
    } catch (e) {
      setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="mx-auto w-full max-w-[640px] gap-5 py-8">
      <T className="text-sm text-ink-500">ขั้นที่ 2 จาก 2 · สมุดกำลังใจ</T>
      <T className="text-3xl font-bold">เกือบเสร็จแล้ว {profile.nickname}!</T>
      <T className="text-ink-700">เขียนเป้าหมายและคำกำลังใจไว้ เราจะนำไปแสดงก่อนเริ่มฝึกทุกครั้ง</T>
      <T className="font-bold">รูปโปรไฟล์</T>
      <AvatarPicker value={avatar} onChange={setAvatar} />
      <View className="gap-2 rounded-3xl border border-ink-300 p-5">
        <T className="text-xl font-bold">สมุดกำลังใจ</T>
        <T className="text-sm text-ink-500">ไม่บังคับ · เขียนสั้น ๆ บรรทัดเดียวก็พอ แล้วเราจะนำคำของคุณไปแสดงก่อนเริ่มฝึกทุกครั้ง</T>
        <NotebookFields value={notebook} onChange={setNotebook} errors={errors} />
      </View>
      {errors.form ? <T className="text-sm text-bad-500" testID="reg-form-error">{errors.form}</T> : null}
      <View className="flex-row justify-end gap-2">
        <Button variant="ghost" label="ข้ามไปก่อน" onPress={() => save(false)} disabled={busy} testID="reg-skip" />
        <Button label="เริ่มทดลองใช้ฟรี 7 วัน" onPress={() => save(true)} busy={busy} testID="reg-finish" />
      </View>
    </View>
  );
}
