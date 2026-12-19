import { isDayKey } from '../dates';
import { type KruMajorId, isKruMajorId } from './majors';

/**
 * The learner's profile in the ครูผู้ช่วย app: register step 1 (nickname, birthday), register step 2
 * (the optional สมุดกำลังใจ notebook and the avatar), and the profile page that edits both.
 */

/** Preset cartoon avatars (art comes later). The id is what is stored. */
export const AVATAR_IDS = ['bee', 'owl', 'cat', 'bunny', 'bear', 'fox'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

/** Background colours behind the avatar (the Honey & Cocoa art palette). */
export const AVATAR_COLORS = ['#F6B23E', '#FBE3A1', '#F4B6C2', '#FFD3B0', '#CFE8C9', '#D8CCF0', '#BFE3F7'] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export interface Avatar {
  id: AvatarId;
  color: AvatarColor;
}

export const DEFAULT_AVATAR: Avatar = { id: 'bee', color: '#F6B23E' };

/** สมุดกำลังใจ: all optional, one short line each. */
export interface Notebook {
  /** เป้าหมายของฉัน */
  goal: string;
  /** ทำไมฉันอยากเป็นครู */
  why: string;
  /** คำที่อยากบอกตัวเอง: shown in the Home greeting and on the practice intro. */
  affirmation: string;
}

export const NOTEBOOK_MAX = 120;
export const NICKNAME_MAX = 20;
export const FULL_NAME_MAX = 60;

export interface KruProfile {
  nickname: string;
  /** Full name ("ชื่อ"), optional. LINE and Google sign-ups get it from the provider. */
  fullName: string;
  /** Gregorian day key, or null when not given. */
  birthday: string | null;
  /** Optional target teaching major (วิชาเอก) from KRU_MAJORS. */
  majorId?: KruMajorId | null;
  avatar: Avatar;
  notebook: Notebook;
}

export const EMPTY_NOTEBOOK: Notebook = { goal: '', why: '', affirmation: '' };

/** A notebook with nothing written: the profile shows the empty form on white, not cream. */
export function isNotebookEmpty(n: Notebook): boolean {
  return !n.goal.trim() && !n.why.trim() && !n.affirmation.trim();
}

/** Buddhist Era year (as typed in the birthday field) to Gregorian. */
export function beToGregorian(beYear: number): number {
  return beYear - 543;
}

/** Day key from the 3 birthday fields (day, month 1-12, year in พ.ศ.), or null when invalid. */
export function birthdayFromThai(day: number, month: number, beYear: number): string | null {
  const y = beToGregorian(beYear);
  const key = `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isDayKey(key) ? key : null;
}

export type ProfileField = 'nickname' | 'fullName' | 'birthday' | 'majorId' | 'avatar' | 'goal' | 'why' | 'affirmation';

/** Collapses runs of spaces and trims. */
export function cleanLine(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Checks and cleans a profile update. Returns the cleaned profile, or the fields that are wrong
 * (with a Thai message for the form). `today` is the Bangkok day key, for the birthday check.
 */
export function parseKruProfile(
  input: unknown,
  today: string,
): { ok: true; profile: KruProfile } | { ok: false; errors: Partial<Record<ProfileField, string>> } {
  const o = (input ?? {}) as Record<string, unknown>;
  const errors: Partial<Record<ProfileField, string>> = {};
  const nickname = cleanLine(o.nickname);
  if (!nickname) errors.nickname = 'กรอกชื่อเล่น';
  else if ([...nickname].length > NICKNAME_MAX) errors.nickname = `ชื่อเล่นยาวได้ไม่เกิน ${NICKNAME_MAX} ตัวอักษร`;
  const fullName = cleanLine(o.fullName);
  if ([...fullName].length > FULL_NAME_MAX) errors.fullName = `ชื่อยาวได้ไม่เกิน ${FULL_NAME_MAX} ตัวอักษร`;

  let birthday: string | null = null;
  if (o.birthday !== null && o.birthday !== undefined && o.birthday !== '') {
    if (!isDayKey(o.birthday)) errors.birthday = 'วันเกิดไม่ถูกต้อง';
    else {
      // Completed years: one less while this year's birthday is still to come (MM-DD compare).
      const age = Number(today.slice(0, 4)) - Number(o.birthday.slice(0, 4)) - (o.birthday.slice(5) > today.slice(5) ? 1 : 0);
      if (o.birthday >= today || age < 15 || age > 90) errors.birthday = 'วันเกิดไม่ถูกต้อง';
      else birthday = o.birthday;
    }
  }

  let majorId: KruMajorId | null | undefined = undefined;
  if (o.majorId !== undefined) {
    if (o.majorId === null || o.majorId === '') majorId = null;
    else if (isKruMajorId(o.majorId)) majorId = o.majorId;
    else errors.majorId = 'เลือกวิชาเอกจากที่มีให้';
  }

  const a = (o.avatar ?? DEFAULT_AVATAR) as Partial<Avatar>;
  const avatarOk = AVATAR_IDS.includes(a.id as AvatarId) && AVATAR_COLORS.includes(a.color as AvatarColor);
  if (!avatarOk) errors.avatar = 'เลือกรูปโปรไฟล์จากที่มีให้';

  const n = (o.notebook ?? {}) as Record<string, unknown>;
  const notebook: Notebook = { goal: cleanLine(n.goal), why: cleanLine(n.why), affirmation: cleanLine(n.affirmation) };
  for (const k of ['goal', 'why', 'affirmation'] as const) {
    if ([...notebook[k]].length > NOTEBOOK_MAX) errors[k] = `เขียนได้ไม่เกิน ${NOTEBOOK_MAX} ตัวอักษร`;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  const profile: KruProfile = {
    nickname,
    fullName,
    birthday,
    avatar: { id: a.id as AvatarId, color: a.color as AvatarColor },
    notebook,
  };
  if (majorId !== undefined) profile.majorId = majorId;
  return { ok: true, profile };
}

/** The Home greeting: "สวัสดี มายด์" plus the affirmation in quotes when there is one. */
export function greeting(profile: Pick<KruProfile, 'nickname' | 'notebook'>): { hello: string; affirmation: string | null } {
  const affirmation = profile.notebook.affirmation.trim();
  return { hello: `สวัสดี ${profile.nickname}`, affirmation: affirmation || null };
}
