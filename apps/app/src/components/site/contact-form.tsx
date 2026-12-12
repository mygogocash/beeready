import {
  CONTACT_LIMITS,
  CONTACT_RETENTION_DAYS,
  CONTACT_TOPICS,
  type ContactErrors,
  type ContactField,
  type ContactProblem,
  type ContactRequest,
  type ContactTopic,
  validateContact,
} from '@beeready/shared';
import { type ComponentRef, type ReactNode, type Ref, useRef, useState } from 'react';
import { Pressable, TextInput, type TextInputProps, View } from 'react-native';

import { Honeypot } from '../honeypot';
import { MascotSay } from '../mascot-say';
import { Button, T } from '../ui';
import { TextLink } from './link-button';
import { ApiError, api } from '@/lib/api';

/**
 * The contact form: name (optional), email for the reply, topic, message, and the hidden honeypot.
 * Validated here with the same rules as the Worker (validateContact in @beeready/shared), so a
 * mistake is shown at once, next to its field; the Worker's answer is shown the same way.
 */

const MESSAGES: Record<ContactField, Partial<Record<ContactProblem, string>>> = {
  name: { too_long: `ชื่อยาวเกิน ${CONTACT_LIMITS.name} ตัวอักษร`, invalid: 'ชื่อไม่ถูกต้อง' },
  email: { required: 'กรอกอีเมลสำหรับตอบกลับ', invalid: 'รูปแบบอีเมลไม่ถูกต้อง ลองตรวจอีกครั้ง', too_long: 'อีเมลยาวเกินไป' },
  topic: { required: 'เลือกเรื่องที่ต้องการติดต่อ', invalid: 'เลือกเรื่องที่ต้องการติดต่อ' },
  message: {
    required: 'พิมพ์ข้อความที่ต้องการบอกเรา',
    too_short: `ข้อความสั้นไป พิมพ์อย่างน้อย ${CONTACT_LIMITS.messageMin} ตัวอักษร`,
    too_long: `ข้อความยาวเกิน ${CONTACT_LIMITS.messageMax.toLocaleString('th-TH')} ตัวอักษร`,
  },
};

const TOPIC_LABELS: Record<ContactTopic, string> = {
  usage: 'ปัญหาการใช้งาน',
  content: 'ข้อสอบหรือเฉลยผิด',
  account: 'บัญชีและข้อมูลส่วนตัว',
  feedback: 'ข้อเสนอแนะ',
  other: 'อื่น ๆ',
};

const errorText = (field: ContactField, problem: ContactProblem | undefined) =>
  problem ? (MESSAGES[field][problem] ?? 'ข้อมูลไม่ถูกต้อง') : null;

type Status = 'idle' | 'sending' | 'sent';
type InputRef = ComponentRef<typeof TextInput>;

export function ContactForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState<ContactTopic | null>(null);
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<ContactErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  // The address the server stored, for the confirmation (the field may change while sending).
  const [sentTo, setSentTo] = useState('');
  const emailRef = useRef<InputRef>(null);
  const messageRef = useRef<InputRef>(null);

  const clear = (field: ContactField) => {
    if (errors[field]) setErrors(({ [field]: _gone, ...rest }) => rest);
    setFailure(null);
  };

  const submit = async () => {
    if (status === 'sending') return;
    const body: ContactRequest = { name, email, topic: topic as ContactTopic, message, website };
    const checked = validateContact(body);
    if (!checked.ok) {
      setErrors(checked.errors);
      if (checked.errors.email) emailRef.current?.focus();
      else if (checked.errors.message) messageRef.current?.focus();
      return;
    }
    setErrors({});
    setFailure(null);
    setStatus('sending');
    try {
      await api.contact(body);
      setSentTo(checked.value.email);
      setStatus('sent');
    } catch (e) {
      setStatus('idle');
      const fields = e instanceof ApiError && e.status === 400 ? (e.data as { fields?: ContactErrors } | null)?.fields : undefined;
      if (fields && Object.keys(fields).length > 0) setErrors(fields);
      else if (e instanceof ApiError && e.status === 429) setFailure('ส่งข้อความบ่อยเกินไป รอสักครู่แล้วลองใหม่อีกครั้ง');
      else setFailure('ส่งไม่สำเร็จ ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง');
    }
  };

  if (status === 'sent') {
    return (
      <View testID="contact-sent" className="gap-4 rounded-3xl border border-ok-100 bg-ok-50 p-5" aria-live="polite">
        <MascotSay mood="cheer" size={72}>
          <T className="text-lg font-bold text-navy-900">ได้รับข้อความแล้ว ขอบคุณนะ</T>
        </MascotSay>
        <T className="text-ink-700">{`ทีมงานจะตอบกลับทางอีเมล ${sentTo}`}</T>
        <Button
          testID="contact-again"
          variant="ghost"
          label="ส่งข้อความอื่น"
          className="self-start"
          onPress={() => {
            setMessage('');
            setTopic(null);
            setStatus('idle');
          }}
        />
      </View>
    );
  }

  return (
    <View testID="contact-form" className="relative gap-5 rounded-3xl border border-ink-100 bg-white p-5">
      <Field label="ชื่อ (ไม่บังคับ)" error={errorText('name', errors.name)} testID="contact-name">
        <Input
          testID="contact-name"
          value={name}
          onChangeText={(v) => {
            setName(v);
            clear('name');
          }}
          accessibilityLabel="ชื่อ (ไม่บังคับ)"
          autoComplete="name"
          textContentType="name"
          invalid={!!errors.name}
          describedBy={errors.name ? 'contact-name-error' : undefined}
          editable={status !== 'sending'}
        />
      </Field>

      <Field label="อีเมลสำหรับตอบกลับ" error={errorText('email', errors.email)} testID="contact-email">
        <Input
          ref={emailRef}
          testID="contact-email"
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            clear('email');
          }}
          accessibilityLabel="อีเมลสำหรับตอบกลับ"
          placeholder="name@example.com"
          keyboardType="email-address"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          invalid={!!errors.email}
          describedBy={errors.email ? 'contact-email-error' : undefined}
          editable={status !== 'sending'}
        />
      </Field>

      <Field label="เรื่อง" error={errorText('topic', errors.topic)} testID="contact-topic">
        <View
          role="radiogroup"
          aria-label="เรื่อง"
          {...describedBy(errors.topic ? 'contact-topic-error' : undefined)}
          className="flex-row flex-wrap gap-2"
        >
          {CONTACT_TOPICS.map((t) => (
            <Pressable
              key={t}
              testID={`contact-topic-${t}`}
              role="radio"
              aria-checked={topic === t}
              accessibilityState={{ checked: topic === t, disabled: status === 'sending' }}
              disabled={status === 'sending'}
              onPress={() => {
                setTopic(t);
                clear('topic');
              }}
              className={`min-h-11 justify-center rounded-full border-2 px-4 ${
                topic === t ? 'border-navy-700 bg-navy-50' : 'border-ink-100 bg-white hover:border-navy-200'
              }`}
            >
              <T className={`text-sm ${topic === t ? 'font-bold text-navy-900' : 'text-ink-700'}`}>{TOPIC_LABELS[t]}</T>
            </Pressable>
          ))}
        </View>
      </Field>

      <Field
        label="ข้อความ"
        error={errorText('message', errors.message)}
        testID="contact-message"
        hint={`${[...message.trim()].length.toLocaleString('th-TH')}/${CONTACT_LIMITS.messageMax.toLocaleString('th-TH')}`}
      >
        <Input
          ref={messageRef}
          testID="contact-message"
          value={message}
          onChangeText={(v) => {
            setMessage(v);
            clear('message');
          }}
          accessibilityLabel="ข้อความ"
          placeholder="เล่าปัญหาหรือสิ่งที่อยากบอกเรา ถ้าเป็นข้อสอบ บอกวิชาและข้อความของข้อนั้นด้วย"
          multiline
          numberOfLines={6}
          className="min-h-36"
          invalid={!!errors.message}
          describedBy={errors.message ? 'contact-message-error' : undefined}
          editable={status !== 'sending'}
        />
      </Field>

      <Honeypot value={website} onChange={setWebsite} />

      {failure ? (
        <T testID="contact-failure" className="text-sm text-bad-700" aria-live="polite">
          {failure}
        </T>
      ) : null}

      <Button testID="contact-submit" size="lg" label="ส่งข้อความ" busy={status === 'sending'} onPress={submit} />
      <T className="text-xs text-ink-500">
        {`เราใช้ชื่อและอีเมลนี้เพื่อตอบกลับข้อความของคุณเท่านั้น และลบข้อความหลัง ${CONTACT_RETENTION_DAYS} วัน อ่านเพิ่มเติมได้ที่ `}
        <TextLink href="/privacy">นโยบายความเป็นส่วนตัว</TextLink>
      </T>
    </View>
  );
}

function Field({
  label,
  error,
  hint,
  testID,
  children,
}: {
  label: string;
  error: string | null;
  hint?: string;
  testID: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-baseline justify-between gap-2">
        <T className="font-bold text-navy-900">{label}</T>
        {hint ? <T className="text-xs text-ink-500">{hint}</T> : null}
      </View>
      {children}
      {error ? (
        <T testID={`${testID}-error`} nativeID={`${testID}-error`} className="text-sm text-bad-700" aria-live="polite">
          {error}
        </T>
      ) : null}
    </View>
  );
}

/** Links a control to the error under it (the error's nativeID), so focusing the control reads it. */
const describedBy = (id: string | undefined) => (id ? ({ 'aria-describedby': id } as object) : {});

function Input({
  invalid,
  describedBy: errorId,
  className = '',
  ref,
  ...props
}: TextInputProps & { invalid?: boolean; describedBy?: string; className?: string; ref?: Ref<InputRef> }) {
  return (
    <TextInput
      ref={ref}
      placeholderTextColor="#687089"
      {...({ 'aria-invalid': invalid } as object)}
      {...describedBy(errorId)}
      className={`min-h-12 rounded-2xl border-2 bg-white px-4 py-3 font-thai text-base text-ink-900 ${invalid ? 'border-bad-500' : 'border-ink-100'} ${className}`}
      {...props}
    />
  );
}
