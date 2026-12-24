import {
  randomAvatar,
  type Avatar,
  EMPTY_NOTEBOOK,
  type KruMajorId,
  type KruProfile,
  type Notebook,
  WEAK_PASSWORD_MESSAGE,
  birthdayFromThai,
  isWeakPassword,
  normalizeUsername,
  usernameError,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { AuthIntro, OrDivider, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { UsernameField, suggestedUsername, useUsernameCheck } from '@/components/kru/username-field';
import { AvatarSection, MajorPicker, NotebookFields } from '@/components/kru/profile-fields';
import { Button, Card, Checkbox, Highlight, NotebookPaper, NumberBox, Pill, Sticker, Text, TextLink } from '@/components/bee';
import { ApiError } from '@/lib/api';
import { funnel } from '@/lib/funnel';
import { errorMessage, fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { storedSource } from '@/lib/ref';
import { getKruMe, kruSignedIn, refreshKruMe, setKruMe, useKruMe } from '@/lib/kru-hooks';
import { cancelLiffAutoLogin } from '@/lib/liff-auto-login';
import { getPlanIntent, usePlanIntent } from '@/lib/plan-intent';
import { payForPick } from '@/lib/plan-pick';
import { useTrialDays } from '@/lib/trial-days';

/**
 * Register, 2 steps:
 * 1. account: LINE / Google, or nickname + birthday (พ.ศ.) + email + password + consent. A LINE or
 *    Google sign-up comes back here signed in and fills in the nickname and birthday only.
 * 2. สมุดกำลังใจ (optional) and the preset avatar with its background colour.
 */
function takeLandingCarry(): { name?: string; email?: string } {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('br-landing-reg') : null;
    if (!raw) return {};
    sessionStorage.removeItem('br-landing-reg');
    const v = JSON.parse(raw) as { name?: unknown; email?: unknown };
    return { name: typeof v.name === 'string' ? v.name : undefined, email: typeof v.email === 'string' ? v.email : undefined };
  } catch {
    return {};
  }
}

const STEP2_KEY = 'br-reg-step2';
function step2Pending(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(STEP2_KEY) === '1';
  } catch {
    return true; // storage blocked: keep the old behaviour (show step 2)
  }
}
function markStep2Pending(on: boolean) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (on) sessionStorage.setItem(STEP2_KEY, '1');
    else sessionStorage.removeItem(STEP2_KEY);
  } catch {
    /* ignore */
  }
}

export default function Register() {
  // name / email: carried from the landing page's sign-up card (/landing).
  const { step, name: nameParam, email: emailParam } = useLocalSearchParams<{ step?: string; name?: string; email?: string }>();
  // The landing card hands name and email over in the browser's session storage, not in the URL
  // (an address in a URL lands in history and logs). Old links with ?name=&email= still work.
  const [carried] = useState(takeLandingCarry);
  const name = nameParam ?? carried.name;
  const email = emailParam ?? carried.email;
  const me = useKruMe({ redirect: false, requireProfile: false });
  useEffect(() => funnel('register_start', { once: true }), []);
  // Someone who already joined never sees step 1 again: it would replace their saved profile.
  // Step 2 is only for the account step 1 just made (this tab remembers that): a finished account
  // that opens /register?step=2 goes home.
  const done = !!me?.profile && !(step === '2' && step2Pending());
  useEffect(() => {
    if (!done) return;
    // Picked a paid plan on /plans (LINE mini app): on to paying for it.
    const plan = getPlanIntent();
    if (plan) void payForPick(plan);
    else router.replace('/kru');
  }, [done]);
  // Signed in without a profile (social sign-up), or the email sign-up just done: step 1 or 2.
  return (
    <KruPage auth="register" testID="kru-register">
      {/* Keyed by learner: another learner signing in (another tab) gets a fresh form, never the
          draft typed for the one before. Step 1 keeps its draft while it makes its own account. */}
      {done ? null : step === '2' && me?.profile ? (
        <StepTwo key={me.user.id} userId={me.user.id} profile={me.profile} />
      ) : (
        <StepOneFor signedInAs={me?.user.id ?? null} defaultName={me?.user.name || (name ?? '').slice(0, 40)} defaultEmail={(email ?? '').slice(0, 200)} />
      )}
    </KruPage>
  );
}

/**
 * Step 1, remounted (a fresh form) when the learner changes, except once: the change to the account
 * this form itself just made. Any other change (another learner, or back to the new account later)
 * gives a fresh form, and the exception is gone with the form it was made for.
 */
function StepOneFor({ signedInAs, defaultName, defaultEmail }: { signedInAs: string | null; defaultName: string; defaultEmail: string }) {
  const own = useRef<string | null>(null);
  const [formKey, setFormKey] = useState(signedInAs ?? 'visitor');
  const shownFor = useRef(signedInAs);
  useEffect(() => {
    if (signedInAs === shownFor.current) return;
    shownFor.current = signedInAs;
    const mine = signedInAs !== null && signedInAs === own.current;
    own.current = null;
    if (!mine) setFormKey(signedInAs ?? `visitor-${Date.now()}`);
  }, [signedInAs]);
  return (
    <StepOne
      key={formKey}
      signedInAs={signedInAs}
      defaultName={defaultName}
      defaultEmail={defaultEmail}
      onCreated={(id) => {
        own.current = id;
      }}
    />
  );
}

function StepOne({ signedInAs, defaultName, defaultEmail, onCreated }: { signedInAs: string | null; defaultName: string; defaultEmail: string; onCreated: (userId: string) => void }) {
  const trialDays = useTrialDays();
  // The line follows the card picked on /plans (L, 2026-12-23); without a paid plan it is the free trial.
  const plan = usePlanIntent();
  const pack = plan && { year: { name: 'รายปี', days: 365 }, month: { name: 'รายเดือน', days: 30 } }[plan];
  const signedIn = signedInAs !== null;
  // Username (unique): starts from the sign-up name only when that is already a valid one.
  const [nickname, setNickname] = useState(suggestedUsername(defaultName));
  const uname = useUsernameCheck(nickname);
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [guardian, setGuardian] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The account this form made: a retry after a failed profile save skips sign-up (the email is taken by then).
  const [createdUserId, setCreatedUserId] = useState<string | null>(null);
  // The address a verification link was sent to (email sign-up with verification on).
  const [mailedTo, setMailedTo] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const resendUntil = useRef(0);
  const [resendMsg, setResendMsg] = useState<string | null>(null);
  useEffect(() => {
    const d = suggestedUsername(defaultName);
    if (d && !nickname) setNickname(d);
  }, [defaultName, nickname]);

  const submit = async () => {
    const e: Record<string, string> = {};
    const handle = normalizeUsername(nickname);
    const bad = usernameError(handle);
    if (bad) e.username = bad;
    else if (uname.state === 'taken') e.username = 'มีคนใช้ชื่อนี้แล้ว ลองชื่ออื่น';
    const birthday = day || month || year ? birthdayFromThai(Number(day), Number(month), Number(year)) : null;
    if ((day || month || year) && !birthday) e.birthday = 'วันเกิดไม่ถูกต้อง';
    if (!signedIn) {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = 'อีเมลไม่ถูกต้อง';
      if (password.length < 8) e.password = 'รหัสผ่านอย่างน้อย 8 ตัว';
      else if (isWeakPassword(password)) e.password = WEAK_PASSWORD_MESSAGE;
    }
    if (!consent) e.consent = 'กรุณายอมรับเงื่อนไขการใช้งานและรับทราบนโยบายความเป็นส่วนตัว';
    // PDPA section 20: under 20, the person with parental power consents too.
    if (birthday && isUnder20(birthday) && !guardian) e.guardian = 'อายุต่ำกว่า 20 ปี ต้องให้ผู้ปกครองรับทราบและยินยอมก่อน';
    // No birthday given: age is unknown, so the learner confirms being 20 or older (or a guardian's consent).
    if (!birthday && !(day || month || year) && !guardian) e.guardian = 'ถ้าไม่ระบุวันเกิด กรุณายืนยันว่าคุณอายุ 20 ปีขึ้นไป หรือผู้ปกครองยินยอมแล้ว';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    cancelLiffAutoLogin();
    try {
      // The profile goes to the account this form made or was opened for, never another one.
      let userId = signedInAs ?? createdUserId;
      if (userId === null) {
        try {
          // Taken names stop here, before an account is made for them.
          const check = await kruApi.usernameAvailable(handle).catch(() => null);
          if (check && !check.available) {
            setErrors({ username: check.error ?? 'มีคนใช้ชื่อนี้แล้ว ลองชื่ออื่น' });
            return;
          }
          const made = await kruApi.signUpEmail({ name: handle, email: email.trim(), password, callbackURL: '/login?verified=1' });
          // The address must be verified first: the mailed link only verifies it (it signs nobody in);
          // the learner then signs in, and the missing-profile step resumes registration.
          if (made.token === null) {
            setMailedTo(email.trim());
            return;
          }
          userId = made.user.id;
          onCreated(userId);
          kruSignedIn();
          setCreatedUserId(userId);
        } catch (e) {
          // Better Auth answers a taken email with USER_ALREADY_EXISTS*; anything else is the form's.
          const taken = e instanceof ApiError && e.code.startsWith('USER_ALREADY_EXISTS');
          setErrors(taken ? { email: errorMessage(e) } : { form: errorMessage(e, 'สมัครไม่สำเร็จ ลองอีกครั้ง') });
          return;
        }
      }
      // The username is also the name shown in the app (greeting, header), so nickname = username.
      const profile: KruProfile = { nickname: handle, username: handle, fullName: '', birthday, avatar: randomAvatar(), notebook: EMPTY_NOTEBOOK };
      // Create only: if another tab already joined, its profile (and notebook) stays as it is.
      const saved = (await kruApi.createProfile(userId, profile)).profile;
      // Count the sign-up and keep where it came from (a lost call changes nothing for the learner).
      funnel('register_done');
      const source = storedSource();
      if (source) void kruApi.recordSource(source).catch(() => {});
      const loaded = await refreshKruMe().then(
        () => true,
        () => false,
      );
      // Step 2 needs the account with its profile. If it couldn't be loaded, the learner known here
      // (the same account) takes the saved profile; with no learner loaded at all, the form says so
      // and "ถัดไป" tries again (the profile is only created once, so nothing is saved twice).
      const cur = getKruMe();
      if (!loaded && cur && cur.user.id === userId && saved) setKruMe({ ...cur, profile: saved });
      if (!getKruMe()?.profile) {
        setErrors({ form: 'บันทึกแล้ว แต่โหลดข้อมูลบัญชีไม่สำเร็จ กด "ถัดไป" อีกครั้ง' });
        return;
      }
      const plan = getPlanIntent();
      if (plan) await payForPick(plan);
      else {
        markStep2Pending(true);
        router.replace('/register?step=2');
      }
    } catch (err) {
      setErrors({ form: formError(err) ?? '', ...fieldErrors(err) });
    } finally {
      setBusy(false);
    }
  };

  if (mailedTo) {
    const resend = async () => {
      if (resendBusy || Date.now() < resendUntil.current) return;
      resendUntil.current = Date.now() + 30_000; // one link at a time: wait 30 s before the next one
      setResendBusy(true);
      setResendMsg(null);
      try {
        await kruApi.resendVerification(mailedTo, '/login?verified=1');
        setResendMsg(`ส่งลิงก์ยืนยันไปที่ ${mailedTo} อีกครั้งแล้ว กรุณาตรวจกล่องข้อความและโฟลเดอร์สแปม`);
      } catch (e) {
        setResendMsg(errorMessage(e, 'ส่งอีเมลยืนยันไม่สำเร็จ ลองอีกครั้ง'));
      } finally {
        setResendBusy(false);
      }
    };
    return (
      <View className="flex-row flex-wrap items-center gap-6 md:gap-10 md:py-10">
        <AuthIntro />
        <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-4 md:max-w-[560px] md:p-12" testID="reg-check-mail">
          <Pill>ขั้นที่ 1 จาก 2 · ยืนยันอีเมล</Pill>
          <Text variant="h3">ตรวจอีเมลของคุณ</Text>
          {/* The same words whether or not the address already had an account (no enumeration). */}
          <Text>
            ถ้าอีเมล {mailedTo} ยังไม่มีบัญชี เราส่งลิงก์ยืนยันไปให้แล้ว กดลิงก์ในอีเมลภายใน 24 ชั่วโมง ลิงก์จะยืนยันอีเมลของคุณ แล้วให้เข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้เพื่อทำต่อ
          </Text>
          <Text variant="small" tone="muted">
            ไม่เห็นอีเมล ลองดูในโฟลเดอร์สแปม ถ้ามีบัญชีอยู่แล้ว เข้าสู่ระบบได้เลย
          </Text>
          {resendMsg ? (
            <Text variant="small" tone="muted" testID="reg-resend-msg">
              {resendMsg}
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-3">
            <Button href="/login" label="ไปหน้าเข้าสู่ระบบ" />
            <Button variant="outline" label="ส่งอีเมลยืนยันอีกครั้ง" busy={resendBusy} onPress={() => void resend()} testID="reg-resend-verify" />
            <Button variant="outline" label="แก้อีเมล" onPress={() => { setMailedTo(null); setResendMsg(null); }} />
          </View>
        </Card>
      </View>
    );
  }

  return (
    <View className="flex-row flex-wrap items-start gap-6 md:gap-10 md:py-10">
      <AuthIntro sticker="bee-free-trial" pinned />
      <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-4 md:max-w-[560px] md:p-12">
        <Pill>ขั้นที่ 1 จาก 2 · บัญชี</Pill>
        <Text variant="h3">{pack ? `สมัครแพ็กเกจ${pack.name} ${pack.days} วัน` : `สมัครเพื่อทดลองใช้ฟรี ${trialDays} วัน`}</Text>
        <Text variant="small" tone="muted">
          {`ใช้ได้ทุกบทเรียนและชุดฝึก ครบ ${pack?.days ?? trialDays} วัน`}
        </Text>
        <UsernameField
          value={nickname}
          onChange={(v) => {
            setNickname(v);
            // The message was about the name before this change.
            if (errors.username || errors.nickname) setErrors(({ username: _u, nickname: _n, ...rest }) => rest);
          }}
          check={uname}
          error={errors.username ?? errors.nickname}
          testID="reg-username"
        />
        <View className="gap-1.5">
          <Text variant="small" weight="medium">
            วันเกิด
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <NumberBox value={day} onChange={setDay} placeholder="วัน" width={72} accessibilityLabel="วัน" testID="reg-bday-d" />
            <NumberBox value={month} onChange={setMonth} placeholder="เดือน" width={88} accessibilityLabel="เดือน" testID="reg-bday-m" />
            <NumberBox value={year} onChange={setYear} placeholder="ปี พ.ศ." width={120} accessibilityLabel="ปี พ.ศ." testID="reg-bday-y" />
          </View>
          {errors.birthday ? (
            <Text variant="small" tone="danger">
              {errors.birthday}
            </Text>
          ) : null}
        </View>
        {signedIn ? null : (
          <>
            <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" error={errors.email} testID="reg-email" />
            <Field label="รหัสผ่าน" value={password} onChange={setPassword} placeholder="อย่างน้อย 8 ตัว" secure error={errors.password} testID="reg-password" />
          </>
        )}
        <Checkbox checked={consent} onChange={setConsent} label="ฉันยอมรับเงื่อนไขการใช้งาน และรับทราบนโยบายความเป็นส่วนตัว" testID="reg-consent" />
        {/* New tab, so the form keeps what was typed. */}
        <View className="-mt-2 flex-row flex-wrap gap-x-4 gap-y-1 pl-9">
          <LegalLink href="/kru/terms" label="อ่านเงื่อนไขการใช้งาน" />
          <LegalLink href="/kru/privacy" label="อ่านนโยบายความเป็นส่วนตัว" />
        </View>
        {errors.consent ? (
          <Text variant="small" tone="danger">
            {errors.consent}
          </Text>
        ) : null}
        {(() => {
          const b = day && month && year ? birthdayFromThai(Number(day), Number(month), Number(year)) : null;
          if (b && isUnder20(b)) return <Checkbox checked={guardian} onChange={setGuardian} label="ผู้ปกครองของฉันรับทราบและยินยอมให้สมัครใช้บริการ (อายุต่ำกว่า 20 ปี)" testID="reg-guardian" />;
          if (!b && !(day || month || year)) return <Checkbox checked={guardian} onChange={setGuardian} label="ฉันอายุ 20 ปีขึ้นไป หรือผู้ปกครองรับทราบและยินยอมให้สมัครใช้บริการแล้ว" testID="reg-guardian" />;
          return null;
        })()}
        {errors.guardian ? (
          <Text variant="small" tone="danger">
            {errors.guardian}
          </Text>
        ) : null}
        {errors.form ? (
          <Text variant="small" tone="danger">
            {errors.form}
          </Text>
        ) : null}
        <Button block size="lg" variant="honey" label="ถัดไป" onPress={submit} busy={busy} testID="reg-next" />
        {signedIn ? null : (
          <>
            <OrDivider />
            <SocialButtons verb="สมัคร" showPhone />
          </>
        )}
        <View className="flex-row items-center justify-center gap-1">
          <Text variant="small">มีบัญชีแล้ว?</Text>
          <TextLink href="/login" label="เข้าสู่ระบบ" />
        </View>
      </Card>
    </View>
  );
}

function StepTwo({ userId, profile }: { userId: string; profile: KruProfile }) {
  const trialDays = useTrialDays();
  const base = useRef(profile);
  const [notebook, setNotebook] = useState<Notebook>(profile.notebook);
  const [avatar, setAvatar] = useState<Avatar>(profile.avatar);
  const [majorId, setMajorId] = useState<KruMajorId | null>(profile.majorId ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (withNotebook: boolean) => {
    setBusy(true);
    cancelLiffAutoLogin();
    try {
      // Only the fields of this step: a name or birthday changed in another tab meanwhile stays.
      // Only what changed from the values it opened with (another tab's newer ones stay); none: no request.
      const patch: Partial<KruProfile> = {};
      if (JSON.stringify(avatar) !== JSON.stringify(base.current.avatar)) patch.avatar = avatar;
      if (withNotebook) {
        const nb: Partial<Notebook> = {};
        for (const k of ['goal', 'why', 'affirmation'] as const) if (notebook[k] !== base.current.notebook[k]) nb[k] = notebook[k];
        if (Object.keys(nb).length) patch.notebook = nb as Notebook;
        if ((majorId ?? null) !== (base.current.majorId ?? null)) patch.majorId = majorId;
      }
      if (Object.keys(patch).length) await kruApi.patchProfile(userId, patch);
      // Saved: Home loads the account again itself (and offers a retry) if this reload fails.
      await refreshKruMe().catch(() => undefined);
      markStep2Pending(false);
      router.replace('/kru');
    } catch (e) {
      setErrors({ form: formError(e) ?? '', ...fieldErrors(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="mx-auto w-full max-w-[1100px] gap-8 py-4 md:py-10">
      <View className="flex-row items-center gap-4">
        <View className="flex-1 gap-2">
          <Pill>ขั้นที่ 2 จาก 2 · สมุดกำลังใจ</Pill>
          <Text variant="h2">เกือบเสร็จแล้ว {profile.nickname}!</Text>
          <Text tone="muted">เขียนเป้าหมายและคำกำลังใจไว้ เราจะนำไปแสดงก่อนเริ่มฝึกทุกครั้ง</Text>
        </View>
        <View className="hidden sm:flex">
          <Sticker name="bee-write-notebook" size={132} />
        </View>
      </View>
      <View className="flex-row flex-wrap items-start gap-10">
        <View className="min-w-full sm:min-w-[300px] flex-[1.15]">
          <NotebookPaper>
            <Text variant="h3" weight="bold">
              สมุดกำลังใจ
            </Text>
            <Text variant="small" tone="muted" className="mb-3">
              ไม่บังคับ · เขียนสั้น ๆ บรรทัดเดียวก็พอ แล้วเราจะนำคำของคุณไปแสดงก่อนเริ่มฝึกทุกครั้ง
            </Text>
            <NotebookFields value={notebook} onChange={(n) => { if (!busy) setNotebook(n); }} errors={errors} />
          </NotebookPaper>
        </View>
        <View className="min-w-full sm:min-w-[300px] flex-1">
          <AvatarSection value={avatar} onChange={(a) => { if (!busy) setAvatar(a); }} />
        </View>
      </View>
      <Card tone="cream" size="card" className="gap-4">
        <Highlight size="small">วิชาเอกเป้าหมาย (ไม่บังคับ)</Highlight>
        <MajorPicker value={majorId} onChange={(m) => { if (!busy) setMajorId(m); }} error={errors.majorId} disabled={busy} />
      </Card>
      {errors.form ? (
        <Text variant="small" tone="danger" testID="reg-form-error">
          {errors.form}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-end gap-3">
        <Button variant="outline" label="ข้ามไปก่อน" onPress={() => save(false)} disabled={busy} testID="reg-skip" />
        <Button label={`เริ่มทดลองใช้ฟรี ${trialDays} วัน`} onPress={() => save(true)} busy={busy} testID="reg-finish" />
      </View>
    </View>
  );
}

/** Whether someone born on `birthday` (YYYY-MM-DD) is under 20 today (Thai age of majority). */
function isUnder20(birthday: string): boolean {
  const [y, m, d] = birthday.split('-').map(Number);
  if (!y || !m || !d) return false;
  const now = new Date();
  const had = now.getMonth() + 1 > m || (now.getMonth() + 1 === m && now.getDate() >= d);
  return now.getFullYear() - y - (had ? 0 : 1) < 20;
}

/** A link to a legal page that opens in a new tab on web. */
function LegalLink({ href, label }: { href: string; label: string }) {
  return (
    <Text variant="small" weight="medium" className="underline" accessibilityRole="link" {...({ href, hrefAttrs: { target: '_blank', rel: 'noopener' } } as object)}>
      {label}
    </Text>
  );
}
