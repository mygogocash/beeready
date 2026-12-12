/**
 * Display names on the weekly board. The server checks every name with validateDisplayName (the
 * app runs the same check first, for instant feedback).
 *
 * Rules:
 * - 2 to 20 characters after trimming and collapsing spaces. Thai vowel and tone marks written
 *   above or below a letter do not count, so a Thai name is not cut short; at most 40 code points.
 * - Thai letters, vowels, tone marks and digits, English letters, digits, spaces and . _ -
 *   No emoji, symbols, invisible characters or a mark with no letter under it, and at most two
 *   marks stacked on one letter.
 * - At least one letter.
 * - Not a staff-like name (admin, BeeReady, ทีมงาน, ...), and a basic Thai and English profanity
 *   check. Thai is written without spaces, so short words that are part of everyday words
 *   (หี in หีบ, กู in กูเกิล, cum in cucumber) are only matched as a whole word, and words
 *   that are also common names (Porn, the romanised พร) are not on the list.
 */

export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 20;
const DISPLAY_NAME_MAX_CODE_POINTS = 40;

export type DisplayNameError = 'empty' | 'too_short' | 'too_long' | 'invalid_chars' | 'reserved' | 'profanity';

export type DisplayNameResult = { ok: true; name: string } | { ok: false; error: DisplayNameError };

/** Thai marks drawn above or below the letter before them (no width of their own). */
const THAI_COMBINING = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/;
/** Allowed: Thai letters, vowels, marks and digits (not ฿ or the old punctuation), A-Z, 0-9, space, . _ - */
const ALLOWED = /^[\u0E01-\u0E3A\u0E40-\u0E4E\u0E50-\u0E59A-Za-z0-9 ._-]+$/;
const LETTER = /[\u0E01-\u0E2EA-Za-z]/;
/** Thai consonants (ก to ฮ): the only base a mark may sit on. */
const THAI_CONSONANT = /[\u0E01-\u0E2E]/;

export const DISPLAY_NAME_MESSAGES: Record<DisplayNameError, string> = {
  empty: 'ใส่ชื่อก่อน',
  too_short: `ชื่อต้องยาวอย่างน้อย ${DISPLAY_NAME_MIN} ตัวอักษร`,
  too_long: `ชื่อยาวได้ไม่เกิน ${DISPLAY_NAME_MAX} ตัวอักษร`,
  invalid_chars: 'ใช้ได้เฉพาะตัวอักษรไทย อังกฤษ ตัวเลข เว้นวรรค และ . _ -',
  reserved: 'ชื่อนี้สงวนไว้ ลองชื่ออื่นนะ',
  profanity: 'ชื่อนี้มีคำไม่สุภาพ ลองชื่ออื่นนะ',
};

/** Trimmed, NFC, single spaces. */
export function normalizeDisplayName(raw: string): string {
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Characters as a reader counts them: Thai marks above or below a letter are not counted. */
export function displayNameLength(name: string): number {
  let n = 0;
  for (const ch of name) if (!THAI_COMBINING.test(ch)) n++;
  return n;
}

export function validateDisplayName(raw: unknown): DisplayNameResult {
  if (typeof raw !== 'string') return { ok: false, error: 'empty' };
  const name = normalizeDisplayName(raw);
  if (!name) return { ok: false, error: 'empty' };
  if (!ALLOWED.test(name)) return { ok: false, error: 'invalid_chars' };
  const points = [...name];
  if (points.length > DISPLAY_NAME_MAX_CODE_POINTS) return { ok: false, error: 'too_long' };
  // A mark needs a Thai letter under it (not a space, digit or punctuation), and at most two marks
  // stack on one letter (vowel + tone).
  let run = 0;
  for (let i = 0; i < points.length; i++) {
    if (THAI_COMBINING.test(points[i]!)) {
      run++;
      if (run === 1 && (i === 0 || !THAI_CONSONANT.test(points[i - 1]!))) return { ok: false, error: 'invalid_chars' };
      if (run > 2) return { ok: false, error: 'invalid_chars' };
    } else run = 0;
  }
  if (!LETTER.test(name)) return { ok: false, error: 'invalid_chars' };
  const length = displayNameLength(name);
  if (length < DISPLAY_NAME_MIN) return { ok: false, error: 'too_short' };
  if (length > DISPLAY_NAME_MAX) return { ok: false, error: 'too_long' };
  if (isReservedName(name)) return { ok: false, error: 'reserved' };
  if (hasProfanity(name)) return { ok: false, error: 'profanity' };
  return { ok: true, name };
}

// ---- reserved names and profanity -------------------------------------------------------------------

const RESERVED = ['admin', 'beeready', 'moderator', 'official', 'support', 'แอดมิน', 'ผู้ดูแล', 'ทีมงาน', 'เจ้าหน้าที่', 'บีเรดดี้'];

/** Matched anywhere in the name once spaces and punctuation are removed. */
const PROFANE_ANYWHERE = [
  // English
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'whore', 'slut', 'nigger', 'nigga', 'faggot', 'dildo', 'penis',
  'vagina', 'pussy', 'retard', 'motherf', 'pornhub',
  // Thai (each checked against everyday words that contain it, see the tests)
  'ควย', 'เหี้ย', 'เหี๊ย', 'สัส', 'เย็ด', 'แตด', 'จิ๋ม', 'ระยำ', 'ชาติหมา', 'อีดอก', 'ตอแหล', 'ส้นตีน', 'มึง', 'เงี่ยน',
  'หน้าหี', 'ชิบหาย', 'ฉิบหาย', 'ไอ้สัตว์', 'อีสัตว์', 'ไอ้เวร', 'อีเวร', 'ไอ้ควาย', 'อีควาย', 'จัญไร',
];

/** Matched only as a whole word (or the whole name): they are parts of everyday words or names. */
const PROFANE_WORDS = [
  'ass', 'cock', 'dick', 'cunt', 'cunts', 'sex', 'porno', 'rape', 'cum', 'tits', 'anal', 'wank', 'nazi', 'hitler',
  'หี', 'กู',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };

function folded(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[0-9]/g, (d) => LEET[d] ?? d);
}

/** Runs of the same character collapsed to one ("fuuuck" -> "fuck"). */
function collapse(s: string): string {
  return s.replace(/(.)\1+/gu, '$1');
}

/** Letters only: spaces, punctuation, ๆ and ฯ removed ("f.u c-k", "ทีมๆงาน"). */
function joinedLetters(folded: string): string {
  return folded.replace(/[^a-z\u0E01-\u0E4E]/g, '').replace(/[\u0E2F\u0E46]/g, '');
}

export function isReservedName(name: string): boolean {
  const joined = joinedLetters(folded(name));
  return RESERVED.some((w) => joined.includes(w));
}

export function hasProfanity(name: string): boolean {
  const f = folded(name);
  // "f u c k" and "f.u.c.k" are caught too.
  const joined = joinedLetters(f);
  const squeezed = collapse(joined);
  for (const w of PROFANE_ANYWHERE) {
    if (joined.includes(w)) return true;
    // Collapsed matching only for words with no doubled letter of their own ("asshole" stays raw).
    if (collapse(w) === w && squeezed.includes(w)) return true;
  }
  const words = new Set(f.split(/[^a-z\u0E01-\u0E4E]+/).filter(Boolean));
  words.add(joined);
  for (const w of words) {
    const bare = w.replace(/[\u0E2F\u0E46]/g, '');
    if (PROFANE_WORDS.includes(bare) || PROFANE_WORDS.includes(collapse(bare))) return true;
  }
  return false;
}
