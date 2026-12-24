import { isDayKey } from '../dates';
import { type KruMajorId, isKruMajorId } from './majors';

/**
 * The learner's profile in the ครูผู้ช่วย app: register step 1 (nickname, birthday), register step 2
 * (the optional สมุดกำลังใจ notebook and the avatar), and the profile page that edits both.
 */

/**
 * Preset avatars (L, 2026-12-21): the full mascot bee plus 17 kit stickers, in L's order (numbers 1,
 * 4, 5, 7, 8, 10, 13, 20, 21, 23, 25, 28, 35, 47, 52, 59, 87, 89 of the art sheet). The id is what is
 * stored; every id except 'bee' is a sticker name.
 */
export const AVATAR_IDS = [
  'bee',
  'bee-dizzy',
  'bee-flex',
  'bee-goodbye',
  'bee-hold-pencil',
  'bee-lightbulb',
  'bee-read-book',
  'bee-thumbs-up',
  'bee-try-again',
  'bee-write-notebook',
  'flower-daisy',
  'flower-sunflower',
  'prop-apple',
  'prop-graduation-cap',
  'prop-honey-jar-closed',
  'prop-lightbulb',
  'reward-star',
  'reward-trophy',
] as const;
/** The first placeholder set (letters only, never drawn). Still accepted, and shown as the bee. */
export const LEGACY_AVATAR_IDS = ['owl', 'cat', 'bunny', 'bear', 'fox'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number] | (typeof LEGACY_AVATAR_IDS)[number];

export function isPickableAvatarId(id: string): id is (typeof AVATAR_IDS)[number] {
  return (AVATAR_IDS as readonly string[]).includes(id);
}

/** Background colours behind the avatar (the Honey & Cocoa art palette). */
export const AVATAR_COLORS = ['#F6B23E', '#FBE3A1', '#F4B6C2', '#FFD3B0', '#CFE8C9', '#D8CCF0', '#BFE3F7'] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export interface Avatar {
  id: AvatarId;
  color: AvatarColor;
}

export const DEFAULT_AVATAR: Avatar = { id: 'bee', color: '#F6B23E' };

/** A new learner's avatar (L, 2026-12-21): a random picture on a random colour; they can change it. */
export function randomAvatar(rand: () => number = Math.random): Avatar {
  const pickOne = <T,>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))]!;
  return { id: pickOne(AVATAR_IDS), color: pickOne(AVATAR_COLORS) };
}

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

/**
 * Username (L, 2026-12-20): one per learner and unique across BeeReady, so with many users people
 * are told apart by a name they chose, never by the internal user id. 3-20 characters: a-z, 0-9,
 * _ and ., with at least one letter (so a phone number can't become a public name). Capitals may be typed: they turn into lower case, which
 * is what is stored and compared ("Mind" and "mind" are one).
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
/** Names that would look official or confuse support. */
const USERNAME_RESERVED = new Set(['admin', 'administrator', 'beeready', 'bee', 'support', 'help', 'staff', 'system', 'root', 'official', 'kru', 'teacher', 'moderator', 'null', 'undefined']);

/** Lower case, spaces and a leading @ removed: what is stored and compared. */
export function normalizeUsername(s: unknown): string {
  return typeof s === 'string' ? s.trim().replace(/^@/, '').replace(/\s+/g, '').toLowerCase() : '';
}

/** The Thai message for a wrong username, or null when it is well formed (taken or not). */
export function usernameError(u: string): string | null {
  if (!u) return 'ตั้งชื่อผู้ใช้';
  if (u.length < USERNAME_MIN || u.length > USERNAME_MAX) return `ชื่อผู้ใช้ยาว ${USERNAME_MIN}-${USERNAME_MAX} ตัว`;
  if (!USERNAME_RE.test(u)) return 'ใช้ได้เฉพาะ a-z, 0-9, _ และ .';
  if (!/[a-z]/.test(u)) return 'ต้องมีตัวอักษรอังกฤษอย่างน้อย 1 ตัว';
  // "_admin", "admin_" and ".support." read as the official name too.
  if (USERNAME_RESERVED.has(u.replace(/^[_.]+|[_.]+$/g, ''))) return 'ชื่อนี้ใช้ไม่ได้ ลองชื่ออื่น';
  return null;
}

export interface KruProfile {
  nickname: string;
  /** Unique username (lower case), or '' for learners who joined before usernames. */
  username?: string;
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
  // A typed year is real only inside the life of a learner (not พ.ศ. 1997 = 1454, nor a future year).
  if (!Number.isInteger(y) || y < 1900 || y > new Date().getUTCFullYear()) return null;
  const key = `${String(y).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isDayKey(key) ? key : null;
}

export type ProfileField = 'nickname' | 'username' | 'fullName' | 'birthday' | 'majorId' | 'avatar' | 'goal' | 'why' | 'affirmation';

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
  let username: string | undefined;
  if (o.username !== undefined && o.username !== null) {
    if (typeof o.username !== 'string') {
      errors.username = 'ชื่อผู้ใช้ไม่ถูกต้อง';
    } else if (o.username.trim() !== '') {
      username = normalizeUsername(o.username);
      const ue = usernameError(username);
      if (ue) errors.username = ue;
    }
  }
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
  const avatarOk = ([...AVATAR_IDS, ...LEGACY_AVATAR_IDS] as readonly string[]).includes(a.id as string) && AVATAR_COLORS.includes(a.color as AvatarColor);
  if (!avatarOk) errors.avatar = 'เลือกรูปโปรไฟล์จากที่มีให้';

  const n = (o.notebook ?? {}) as Record<string, unknown>;
  const notebook: Notebook = { goal: cleanLine(n.goal), why: cleanLine(n.why), affirmation: cleanLine(n.affirmation) };
  for (const k of ['goal', 'why', 'affirmation'] as const) {
    if ([...notebook[k]].length > NOTEBOOK_MAX) errors[k] = `เขียนได้ไม่เกิน ${NOTEBOOK_MAX} ตัวอักษร`;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  const profile: KruProfile = {
    nickname,
    ...(username ? { username } : {}),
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
