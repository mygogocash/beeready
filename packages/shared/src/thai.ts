/**
 * Thai line breaking.
 *
 * Thai has no spaces between words, so browsers break lines at word boundaries found with a
 * dictionary (ICU's, in Chrome, Safari and Node). The dictionary sometimes splits a syllable:
 * "ตามพ|ระราชบัญญัติ", "หลักการก|ระจาย", "เป็นก|ลาง". Chrome then breaks the line inside the
 * syllable. CSS cannot fix it (word-break and line-break do not change Thai breaking).
 *
 * thaiLineBreaks() keeps the platform's segmenter (Intl.Segmenter: no dictionary shipped with the
 * app) and checks each boundary inside Thai text with spelling rules that need no dictionary:
 * a word cannot end with a leading vowel (เ แ โ ใ ไ), รร after a consonant is never split
 * ("ธร|รม"), a lone consonant is not a word, and a word that ends with a final consonant plus one
 * more consonant cannot be followed by ร, ล or ว that clusters with it ("ตามพ|ระ", "การก|ระ",
 * "เป็นก|ลาง": พร, กร and กล start the next word). For a boundary that fails:
 * - if the last consonant of the left part begins a proper word on the right ("ตามพ|ระราช" →
 *   "ตาม|พระราช"), a ZERO WIDTH SPACE goes before that consonant, so the browser segments the rest
 *   afresh from there;
 * - otherwise a WORD JOINER goes at the boundary, so no line breaks there.
 * Both are invisible, zero-width and never placed inside a character cluster (never before a vowel
 * sign or tone mark), so shaping and rendering are unchanged. Text without Thai is returned as is.
 */

export const ZWSP = '\u200B';
export const WORD_JOINER = '\u2060';

/** The subset of Intl.Segmenter used here (word granularity). */
export interface WordSegmenter {
  segment(input: string): Iterable<{ segment: string; index: number }>;
}

const CONSONANT = /[ก-ฮ]/;
/** Leading vowels: written before the consonant they follow in speech. */
const LEADING_VOWEL = /[เ-ไ]/;
/** Following vowels, vowel signs and marks, ๅ, ๆ and ฯ: none can begin a word. */
const NON_INITIAL = /[ฯะ-ฺๅ-๎]/;
/** Thai letters, vowels and marks (not digits or symbols): boundaries between two of these are checked. */
const THAI_LETTER = /[ก-๎]/;
/** Single-consonant Thai words. */
const ONE_LETTER_WORDS = new Set(['ณ', 'ธ']);
const HINT = /[\u200B\u2060]/g;

let shared: WordSegmenter | null | undefined;

/** The platform's Thai word segmenter, or null where Intl.Segmenter is missing. */
export function thaiSegmenter(): WordSegmenter | null {
  if (shared === undefined) {
    const Segmenter = (Intl as unknown as { Segmenter?: new (locale: string, opts: object) => WordSegmenter }).Segmenter;
    shared = Segmenter ? new Segmenter('th', { granularity: 'word' }) : null;
  }
  return shared;
}

/** Consonant pairs written together at the start of a syllable: กร, ปล, กว, จร, สร… */
const CLUSTER = /^(?:[กขคตทปพจซศส]ร|[กขคปพผ]ล|[กขค]ว)$/;

/**
 * Consonants that close a syllable after a written vowel. อ, ย and ว are left out because they are
 * often part of the vowel itself (บอก, เรียก, เลือก, ตัว), and ห is silent.
 */
const FINAL = /[ก-ฮ]/;
const NOT_FINAL = /[อยวห]/;

/**
 * `left` ends with a vowel, a final consonant and one more consonant, and that one clusters with
 * the ร, ล or ว that starts `right` (followed by its vowel): "ตามพ|ระ", "การก|ระ", "เป็นก|ลาง".
 */
function strandsConsonant(left: string, right: string): boolean {
  const n = left.length;
  return (
    n >= 3 &&
    NON_INITIAL.test(left[n - 3]!) &&
    FINAL.test(left[n - 2]!) &&
    !NOT_FINAL.test(left[n - 2]!) &&
    CLUSTER.test(left[n - 1]! + right[0]) &&
    right.length >= 2 &&
    !CONSONANT.test(right[1]!)
  );
}

/** True when a word may end with `left` and the next one begin with `right`, by spelling alone. */
export function isThaiBoundaryPlausible(left: string, right: string): boolean {
  if (!left || !right) return true;
  if (NON_INITIAL.test(right[0]!)) return false;
  if (LEADING_VOWEL.test(left[left.length - 1]!)) return false;
  if (/[ก-ฮ]ร$/.test(left) && right[0] === 'ร') return false;
  if (strandsConsonant(left, right)) return false;
  if (left.length === 1 && CONSONANT.test(left) && !ONE_LETTER_WORDS.has(left)) return false;
  if (right.length === 1 && CONSONANT.test(right) && !ONE_LETTER_WORDS.has(right)) return false;
  return true;
}

/** The run of Thai letters that starts at `from`. */
function thaiRunFrom(text: string, from: number): string {
  let end = from;
  while (end < text.length && THAI_LETTER.test(text[end]!)) end++;
  return text.slice(from, end);
}

function firstSegment(segmenter: WordSegmenter, text: string): string {
  for (const s of segmenter.segment(text)) return s.segment;
  return '';
}

/** One pass: the text with the first implausible boundary fixed, or null when there is none. */
function fixFirst(text: string, segmenter: WordSegmenter): string | null {
  let prev: { segment: string; index: number } | null = null;
  for (const cur of segmenter.segment(text)) {
    if (prev) {
      const left = prev.segment;
      const right = cur.segment;
      const at = cur.index;
      // Nothing may go before a vowel sign or mark: it would split the character cluster.
      const checkable = THAI_LETTER.test(left[left.length - 1]!) && THAI_LETTER.test(right[0]!) && !NON_INITIAL.test(right[0]!);
      if (checkable && !isThaiBoundaryPlausible(left, right)) {
        // A stranded consonant ("ตามพ|ระ"): move the boundary before it when the left part still
        // ends properly and the rest, segmented from there, starts with a word that takes in the
        // whole old right part ("พระ", "กระจาย", "กลาง").
        const stem = left.slice(0, -1);
        if (strandsConsonant(left, right) && isThaiBoundaryPlausible(stem, left[left.length - 1]! + right)) {
          const word = firstSegment(segmenter, thaiRunFrom(text, at - 1));
          if (word.length >= 1 + right.length) {
            return `${text.slice(0, at - 1)}${ZWSP}${text.slice(at - 1)}`;
          }
        }
        return `${text.slice(0, at)}${WORD_JOINER}${text.slice(at)}`;
      }
    }
    prev = cur;
  }
  return null;
}

/**
 * The text with invisible line-break hints for Thai (see the module comment). Idempotent: hints
 * already in the text are kept and none are added twice.
 */
export function thaiLineBreaks(text: string, segmenter: WordSegmenter | null = thaiSegmenter()): string {
  if (!segmenter || !/[ก-๎]/.test(text)) return text;
  let out = text;
  // Each fix can change how the rest of its run is segmented, so look again after each one. Each
  // fix adds a hint at a new boundary, so there are fewer fixes than letters; the bound only
  // guards against a segmenter that misbehaves.
  for (let i = 0; i <= text.length; i++) {
    const next = fixFirst(out, segmenter);
    if (next === null) break;
    out = next;
  }
  return out;
}

/** The text without the hints thaiLineBreaks() adds (for copying, comparing and sharing). */
export function stripLineBreakHints(text: string): string {
  return text.replace(HINT, '');
}
