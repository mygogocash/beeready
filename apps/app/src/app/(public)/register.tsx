import {
  randomAvatar,
  EMPTY_NOTEBOOK,
  type KruProfile,
  WEAK_PASSWORD_MESSAGE,
  birthdayFromThai,
  isWeakPassword,
  normalizeUsername,
  usernameError,
} from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { AuthIntro, OrDivider, Field, SocialButtons } from '@/components/kru/auth';
import { KruPage } from '@/components/kru/page';
import { UsernameField, suggestedUsername, useUsernameCheck } from '@/components/kru/username-field';
import { Button, Card, Checkbox, NumberBox, Text, TextLink } from '@/components/bee';
import { ApiError } from '@/lib/api';
import { errorMessage, fieldErrors, formError, kruApi } from '@/lib/kru-api';
import { getKruMe, kruSignedIn, refreshKruMe, setKruMe, useKruMe } from '@/lib/kru-hooks';
import { funnel } from '@/lib/funnel';
import { cancelLiffAutoLogin } from '@/lib/liff-auto-login';
import { getPlanIntent, usePlanIntent } from '@/lib/plan-intent';
import { payForPick } from '@/lib/plan-pick';
import { storedSource } from '@/lib/ref';
import { openFirstFullSet } from '@/lib/start-first-set';
import { hasStartIntent } from '@/lib/start-intent';
import { useTrialDays } from '@/lib/trial-days';

/**
 * Register, one page (L, 2026-12-24: "no extra step"): LINE / Google, or username + birthday (พ.ศ.) + email +
 * password + consent, then straight into the app, or to paying for the package picked before. A LINE or Google
 * sign-up comes back here signed in and fills in the username and birthday only. The notebook, the avatar and the
 * major are in the profile.
 * On phones the page is shorter: LINE on top, and no birthday boxes (it can be added in the profile), so everyone
 * there confirms being 20 or older, or a guardian's consent.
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

export default function Register() {
  // name / email: carried from the landing page's sign-up card (/landing).
  const { name: nameParam, email: emailParam } = useLocalSearchParams<{ name?: string; email?: string }>();
  // The landing card hands name and email over in the browser's session storage, not in the URL
  // (an address in a URL lands in history and logs). Read after mount so SSR and hydration match.
  // Old links with ?name=&email= still work.
  const [carried, setCarried] = useState<{ name?: string; email?: string }>({});
  useEffect(() => {
    const next = takeLandingCarry();
    if (next.name || next.email) setCarried(next);
  }, []);
  const name = nameParam ?? carried.name;
  const email = emailParam ?? carried.email;
  const me = useKruMe({ redirect: false, requireProfile: false });
  useEffect(() => funnel('register_start', { once: true }), []);
  // Someone who already joined never sees the form again: it would replace their saved profile.
  const doneFor = me?.profile ? me.user.id : null;
  const done = doneFor !== null;
  useEffect(() => {
    if (!doneFor) return;
    // Picked a paid package before signing up: on to paying for it.
    const plan = getPlanIntent();
    if (plan) void payForPick(plan);
    // Came from the free set's "เริ่มทำชุดเต็มฟรี": on to the first full set.
    else if (hasStartIntent()) void openFirstFullSet(doneFor);
    else router.replace('/kru');
  }, [doneFor]);
  return (
    <KruPage auth="register" ssr testID="kru-register">
      {/* Keyed by learner: another learner signing in (another tab) gets a fresh form, never the
          draft typed for the one before. It keeps its draft while it makes its own account. */}
      {done ? null : (
        <RegisterFormFor signedInAs={me?.user.id ?? null} defaultName={me?.user.name || (name ?? '').slice(0, 40)} defaultEmail={(email ?? '').slice(0, 200)} />
      )}
    </KruPage>
  );
}

/**
 * The form, remounted (a fresh form) when the learner changes, except once: the change to the account
 * this form itself just made. Any other change (another learner, or back to the new account later)
 * gives a fresh form, and the exception is gone with the form it was made for.
 */
function RegisterFormFor({ signedInAs, defaultName, defaultEmail }: { signedInAs: string | null; defaultName: string; defaultEmail: string }) {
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
    <RegisterForm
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

function RegisterForm({ signedInAs, defaultName, defaultEmail, onCreated }: { signedInAs: string | null; defaultName: string; defaultEmail: string; onCreated: (userId: string) => void }) {
  const trialDays = useTrialDays();
  // The line follows the card picked on /plans (L, 2026-12-23); without a paid plan it is the free trial.
  const plan = usePlanIntent();
  const pack = plan && { year: { name: 'รายปี', days: 365 }, month: { name: 'รายเดือน', days: 30 } }[plan];
  const signedIn = signedInAs !== null;
  // Same width as the `sm:` classes of this page; applied after mount so SSR and hydration match.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { width } = useWindowDimensions();
  const phone = mounted && width < 640;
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
  useEffect(() => {
    const d = suggestedUsername(defaultName);
    if (d && !nickname) setNickname(d);
  }, [defaultName, nickname]);
  useEffect(() => {
    if (defaultEmail && !email) setEmail(defaultEmail);
  }, [defaultEmail, email]);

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
          // Only when verifying is switched on again in the worker (EMAIL_VERIFICATION): no session until the link is opened.
          if (made.token === null) {
            setErrors({ form: 'เราส่งลิงก์ยืนยันไปที่อีเมลแล้ว กดลิงก์ในอีเมลแล้วเข้าสู่ระบบได้เลย' });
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
      const loaded = await refreshKruMe().then(
        () => true,
        () => false,
      );
      // The app needs the account with its profile. If it couldn't be loaded, the learner known here
      // (the same account) takes the saved profile; with no learner loaded at all, the form says so
      // and "สมัครเลย" tries again (the profile is only created once, so nothing is saved twice).
      const cur = getKruMe();
      if (!loaded && cur && cur.user.id === userId && saved) setKruMe({ ...cur, profile: saved });
      if (!getKruMe()?.profile) {
        setErrors({ form: 'บันทึกแล้ว แต่โหลดข้อมูลบัญชีไม่สำเร็จ กด "สมัครเลย" อีกครั้ง' });
        return;
      }
      funnel('register_done');
      const source = storedSource();
      if (source) void kruApi.recordSource(source).catch(() => {});
      // The page itself moves on once the profile is there (the effect in Register).
    } catch (err) {
      setErrors({ form: formError(err) ?? '', ...fieldErrors(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="flex-row flex-wrap items-start gap-6 md:gap-10 md:py-10">
      <AuthIntro sticker="bee-free-trial" pinned />
      <Card tone="white" size="card" className="min-w-full sm:min-w-[300px] flex-1 gap-4 md:max-w-[560px] md:p-12">
        <Text variant="h3">{pack ? `สมัครแพ็กเกจ${pack.name} ${pack.days} วัน` : `สมัครเพื่อทดลองใช้ฟรี ${trialDays} วัน`}</Text>
        <Text variant="small" tone="muted">
          {pack ? `ใช้ได้ทุกบทเรียนและชุดฝึก ครบ ${pack.days} วัน` : `ใช้บทเรียนและชุดฝึก ภาค ก ได้ครบ ${trialDays} วัน`}
        </Text>
        {phone && !signedIn ? (
          <>
            <SocialButtons verb="สมัคร" part="line" />
            <OrDivider />
          </>
        ) : null}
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
        {/* A birthday already typed stays in sight when the window gets narrow. */}
        {phone && !(day || month || year) ? null : (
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
        )}
        {signedIn ? null : (
          <>
            <Field label="อีเมล" value={email} onChange={setEmail} placeholder="you@example.com" error={errors.email} testID="reg-email" />
            <Field label="รหัสผ่าน" value={password} onChange={setPassword} placeholder="อย่างน้อย 8 ตัว" secure error={errors.password} testID="reg-password" />
          </>
        )}
        <Checkbox checked={consent} onChange={setConsent} label="ฉันยอมรับเงื่อนไขการใช้งาน และรับทราบนโยบายความเป็นส่วนตัว" testID="reg-consent" />
        {/* New tab, so the form keeps what was typed. Short names on phones keep the two on one line. */}
        <View className="-my-3 flex-row flex-wrap gap-x-4 pl-9">
          <LegalLink href="/kru/terms" label={phone ? 'อ่านเงื่อนไข' : 'อ่านเงื่อนไขการใช้งาน'} />
          <LegalLink href="/kru/privacy" label={phone ? 'อ่านนโยบาย' : 'อ่านนโยบายความเป็นส่วนตัว'} />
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
        <Button block size="lg" variant="honey" label={busy ? 'กำลังสร้างบัญชีให้…' : 'สมัครเลย'} onPress={submit} busy={busy} testID="reg-next" />
        {busy ? (
          <Text variant="small" tone="muted" className="text-center" testID="reg-busy">
            รอสักครู่นะ กำลังเตรียมหน้าแรกให้คุณ
          </Text>
        ) : null}
        {signedIn ? null : (
          <>
            <OrDivider />
            <SocialButtons verb="สมัคร" showPhone part={phone ? 'rest' : 'all'} />
          </>
        )}
        {signedIn ? null : (
          <View className="flex-row items-center justify-center gap-1">
            <Text variant="small">มีบัญชีแล้ว?</Text>
            <TextLink href="/login" label="เข้าสู่ระบบ" />
          </View>
        )}
      </Card>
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
    <Text variant="small" weight="medium" className="underline" style={{ paddingVertical: 11 }} accessibilityRole="link" {...({ href, hrefAttrs: { target: '_blank', rel: 'noopener' } } as object)}>
      {label}
    </Text>
  );
}
