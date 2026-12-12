import {
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MESSAGES,
  DISPLAY_NAME_MIN,
  type DisplayNameError,
  validateDisplayName,
} from '@beeready/shared';
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Button, Card, Sheet, T } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { setDisplayName, useStore } from '@/lib/store';

/**
 * ฉัน: the name shown on the weekly board. Until a learner picks one, the board shows a generated
 * nickname ("ผึ้งขยัน 1234"); never the Google name or email. The name is checked here for instant
 * feedback and again on the server (length, characters, profanity).
 */
export function DisplayNameCard() {
  const displayName = useStore((s) => s.summary.displayName ?? null);
  const nickname = useStore((s) => s.summary.nickname || '');
  const [open, setOpen] = useState(false);
  const shown = displayName ?? nickname;

  return (
    <Card className="gap-3" testID="display-name-card">
      <View className="flex-row items-center justify-between gap-2">
        <T className="font-bold text-navy-900">ชื่อในตารางอันดับ</T>
        <Button
          testID="display-name-edit"
          variant="plain"
          size="md"
          className="-mr-3 px-3"
          label={displayName ? 'แก้ไข' : 'ตั้งชื่อ'}
          onPress={() => setOpen(true)}
        />
      </View>
      <View className="flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-xl bg-honey-100">
          <Icon name="trophy" size={20} color="#B37F00" />
        </View>
        <View className="flex-1">
          <T testID="display-name-value" className="text-lg font-bold text-ink-900" numberOfLines={1}>
            {shown || '–'}
          </T>
          <T className="text-xs text-ink-500">{displayName ? 'ชื่อที่คุณตั้ง' : 'ชื่ออัตโนมัติ ตั้งชื่อเองได้'}</T>
        </View>
      </View>
      <T className="text-xs text-ink-500">ทุกคนเห็นชื่อนี้ในตารางอันดับ เราไม่แสดงชื่อหรืออีเมลจากบัญชี Google</T>
      <NameSheet visible={open} onClose={() => setOpen(false)} current={displayName} nickname={nickname} />
    </Card>
  );
}

function NameSheet({
  visible,
  onClose,
  current,
  nickname,
}: {
  visible: boolean;
  onClose: () => void;
  current: string | null;
  nickname: string;
}) {
  const [value, setValue] = useState(current ?? '');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    // Opening the sheet starts from the saved name.
    setWasVisible(visible);
    if (visible) {
      setValue(current ?? '');
      setTouched(false);
      setServerError(null);
    }
  }

  const check = validateDisplayName(value);
  const localError = touched && !check.ok ? DISPLAY_NAME_MESSAGES[check.error] : null;
  const message = serverError ?? localError;

  // One save at a time, whatever submits it (a button or the keyboard's Enter): each new name
  // counts as a change, and an older reply must not replace a newer name.
  const saving = useRef(false);
  const save = async (name: string | null) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(name === null ? 'clear' : 'save');
    setServerError(null);
    try {
      await setDisplayName(name);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.status === 400 && e.reason && e.reason in DISPLAY_NAME_MESSAGES) {
        setServerError(DISPLAY_NAME_MESSAGES[e.reason as DisplayNameError]);
      } else if (e instanceof ApiError && e.status === 429) {
        setServerError('วันนี้เปลี่ยนชื่อบ่อยเกินไป ลองใหม่พรุ่งนี้นะ');
      } else {
        setServerError('บันทึกไม่สำเร็จ ต้องเชื่อมต่ออินเทอร์เน็ตก่อน แล้วลองอีกครั้ง');
      }
    } finally {
      saving.current = false;
      setBusy(null);
    }
  };

  return (
    <Sheet visible={visible} onClose={() => !busy && onClose()} label="ตั้งชื่อในตารางอันดับ" testID="display-name-sheet">
      <View className="gap-3">
        <T className="text-xl font-bold text-navy-900">ชื่อในตารางอันดับ</T>
        <T className="text-sm text-ink-700">
          {`${DISPLAY_NAME_MIN}–${DISPLAY_NAME_MAX} ตัวอักษร ใช้ภาษาไทย อังกฤษ ตัวเลข เว้นวรรค และเครื่องหมาย .\u00A0_\u00A0- ได้ ชื่อต้องสุภาพ`}
        </T>
        <TextInput
          testID="display-name-input"
          value={value}
          editable={!busy}
          onChangeText={(t) => {
            setValue(t);
            setServerError(null);
          }}
          onBlur={() => setTouched(true)}
          onSubmitEditing={() => {
            setTouched(true);
            if (check.ok) void save(check.name);
          }}
          placeholder={nickname || 'เช่น ผึ้งขยัน'}
          maxLength={40}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="ชื่อในตารางอันดับ"
          returnKeyType="done"
          className={`min-h-12 rounded-2xl border-2 bg-white px-4 py-2 font-thai text-base text-ink-900 ${
            message ? 'border-bad-500' : 'border-ink-100'
          }`}
        />
        {message ? (
          <View testID="display-name-error" accessibilityRole="alert" className="flex-row items-center gap-2 rounded-2xl bg-bad-50 px-3 py-2">
            <Icon name="info" size={18} color="#A12F2F" />
            <T className="flex-1 text-sm text-bad-700">{message}</T>
          </View>
        ) : null}
        <View className="flex-row gap-3">
          <Button variant="ghost" label="ยกเลิก" className="flex-1" disabled={!!busy} onPress={onClose} />
          <Button
            testID="display-name-save"
            label="บันทึก"
            className="flex-1"
            busy={busy === 'save'}
            disabled={!!busy || !value.trim()}
            onPress={() => {
              setTouched(true);
              if (check.ok) void save(check.name);
            }}
          />
        </View>
        {current ? (
          <Button
            testID="display-name-clear"
            variant="plain"
            textClassName="text-sm"
            label={nickname ? `ใช้ชื่ออัตโนมัติ (${nickname})` : 'ใช้ชื่ออัตโนมัติ'}
            busy={busy === 'clear'}
            disabled={!!busy}
            onPress={() => void save(null)}
          />
        ) : null}
      </View>
    </Sheet>
  );
}
