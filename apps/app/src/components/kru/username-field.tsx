import { USERNAME_MAX, USERNAME_MIN, normalizeUsername, usernameError } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Text, TextField } from '@/components/bee';
import { Icon } from '@/components/bee/icons';
import { kruApi } from '@/lib/kru-api';

export type UsernameCheck = { state: 'idle' | 'checking' | 'ok' | 'taken' | 'bad'; msg?: string };

/** Checks the typed username against the server (debounced) while the learner types; their own current name needs no check. */
export function useUsernameCheck(raw: string, current = ''): UsernameCheck {
  const [res, setRes] = useState<UsernameCheck>({ state: 'idle' });
  useEffect(() => {
    const u = normalizeUsername(raw);
    if (!u || u === current) return setRes({ state: 'idle' });
    // Too short is still being typed: no red until it could be valid.
    const bad = u.length < USERNAME_MIN ? null : usernameError(u);
    if (bad) return setRes({ state: 'bad', msg: bad });
    if (u.length < USERNAME_MIN) return setRes({ state: 'idle' });
    setRes({ state: 'checking' });
    let live = true;
    const t = setTimeout(() => {
      kruApi.usernameAvailable(u).then(
        (r) => live && setRes(r.available ? { state: 'ok' } : r.error ? { state: 'bad', msg: r.error } : { state: 'taken' }),
        () => live && setRes({ state: 'idle' }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [raw, current]);
  return res;
}

/**
 * The sign-up name as a first username, or '' when it can't be one. A name with no letter is left out:
 * it may be the learner's phone number, and usernames are public.
 */
export function suggestedUsername(name: string): string {
  const u = normalizeUsername(name);
  return /[a-z]/.test(u) && !usernameError(u) ? u : '';
}

/** The username's rules, one short dot line each (L, 2026-12-22). */
const GUIDE = ['อังกฤษ ตัวเลข จุด หรือขีดล่าง', `ยาว ${USERNAME_MIN}-${USERNAME_MAX} ตัว`, 'พิมพ์ตัวใหญ่ได้ เราเปลี่ยนเป็นตัวเล็กให้เอง'];

/**
 * The username box (register step 1 and the profile editor). Capitals turn into lower case while
 * typing. Whether the name is free shows inside the box, at its right end (L, 2026-12-22); why a
 * name can't be used shows under it, then the guide, which always stays.
 */
export function UsernameField({ value, onChange, check, error, testID }: { value: string; onChange: (v: string) => void; check: UsernameCheck; error?: string; testID: string }) {
  const state = error ? 'bad' : check.state;
  const reason = error ? null : state === 'taken' ? 'มีคนใช้ชื่อนี้แล้ว ลองชื่ออื่น' : state === 'bad' ? check.msg : null;
  return (
    <View className="gap-1.5">
      <TextField
        label="ชื่อผู้ใช้ (username)"
        value={value}
        onChange={(v) => onChange(v.replace(/\s+/g, '').toLowerCase())}
        placeholder="เช่น mind_kru"
        error={error}
        testID={testID}
        inside={
          state === 'idle' ? null : (
            <View className="flex-row items-center gap-1" accessibilityLiveRegion="polite" testID={`${testID}-status`}>
              {state === 'ok' ? (
                <>
                  <Icon name="check" size={16} color="#2E7D32" />
                  <Text variant="small" weight="medium" tone="success">
                    ใช้ได้
                  </Text>
                </>
              ) : state === 'checking' ? (
                <Text variant="caption" tone="muted">
                  กำลังตรวจ
                </Text>
              ) : (
                <Icon name="close" size={16} color="#B42318" />
              )}
            </View>
          )
        }
      />
      {reason ? (
        <Text variant="small" weight="medium" tone="danger" testID={`${testID}-reason`}>
          {reason}
        </Text>
      ) : null}
      <View testID={`${testID}-guide`}>
        {GUIDE.map((line) => (
          <View key={line} className="flex-row gap-1.5">
            <Text variant="caption" tone="muted">
              •
            </Text>
            <Text variant="caption" tone="muted" className="flex-1">
              {line}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
