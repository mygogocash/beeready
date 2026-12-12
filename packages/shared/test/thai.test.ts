/**
 * Thai line-break hints (src/thai.ts). The rules are tested with a scripted segmenter that
 * reproduces the dictionary's mistakes seen in Chrome; the invariants run the platform's own
 * Intl.Segmenter over every question, choice and explanation in the packs.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  WORD_JOINER as WJ,
  ZWSP,
  type WordSegmenter,
  isThaiBoundaryPlausible,
  stripLineBreakHints,
  thaiLineBreaks,
  thaiSegmenter,
} from '../src';

/**
 * A segmenter that splits each run (between spaces and ZERO WIDTH SPACEs, which are segments of
 * their own) as `script` says, written "a|b|c", and one segment otherwise. Like ICU, it never
 * splits next to a WORD JOINER.
 */
function scripted(script: Record<string, string>): WordSegmenter {
  return {
    *segment(input: string) {
      let index = 0;
      for (const run of input.split(/([ \u200B])/)) {
        if (run === ' ' || run === ZWSP) {
          yield { segment: run, index: index++ };
          continue;
        }
        const plain = run.replaceAll(WJ, '');
        const parts = (script[plain] ?? plain).split('|');
        // Boundaries in `plain`, mapped onto `run` (which may hold WJs).
        const cuts = new Set<number>();
        let p = 0;
        for (const part of parts.slice(0, -1)) cuts.add((p += part.length));
        let start = 0;
        let seen = 0;
        for (let i = 0; i < run.length; i++) {
          if (run[i] === WJ) continue;
          if (cuts.has(seen) && i > start && run[i - 1] !== WJ) {
            yield { segment: run.slice(start, i), index: index + start };
            start = i;
          }
          seen++;
        }
        if (run.length > start) yield { segment: run.slice(start), index: index + start };
        index += run.length;
      }
    },
  };
}

const show = (s: string) => s.replaceAll(ZWSP, '⟨zw⟩').replaceAll(WJ, '⟨wj⟩');

describe('isThaiBoundaryPlausible', () => {
  it('accepts ordinary word boundaries', () => {
    expect(isThaiBoundaryPlausible('สมัคร', 'งาน')).toBe(true);
    expect(isThaiBoundaryPlausible('ตน', 'เป็น')).toBe(true);
    expect(isThaiBoundaryPlausible('ตาม', 'พระ')).toBe(true);
    expect(isThaiBoundaryPlausible('ข้อ', 'ใด')).toBe(true);
    expect(isThaiBoundaryPlausible('ณ', 'ที่')).toBe(true);
    expect(isThaiBoundaryPlausible('บริหาร', 'ราชการ')).toBe(true);
  });

  it('does not take อ, ย or ว in a vowel for a final consonant', () => {
    expect(isThaiBoundaryPlausible('บอก', 'ว่า')).toBe(true);
    expect(isThaiBoundaryPlausible('เรียก', 'รับ')).toBe(true);
    expect(isThaiBoundaryPlausible('เลือก', 'รูป')).toBe(true);
    expect(isThaiBoundaryPlausible('นายก', 'รัฐมนตรี')).toBe(true);
  });

  it('rejects a word that starts with a following vowel or a mark', () => {
    expect(isThaiBoundaryPlausible('ก', 'ะ')).toBe(false);
    expect(isThaiBoundaryPlausible('ข', '้อ')).toBe(false);
    expect(isThaiBoundaryPlausible('ร', 'ำ')).toBe(false);
  });

  it('rejects a word that ends with a leading vowel', () => {
    expect(isThaiBoundaryPlausible('เ', 'ป็น')).toBe(false);
    expect(isThaiBoundaryPlausible('ไม่แ', 'น่')).toBe(false);
  });

  it('rejects a consonant cut off from its cluster, and a split รร', () => {
    expect(isThaiBoundaryPlausible('ตามพ', 'ระ')).toBe(false);
    expect(isThaiBoundaryPlausible('การก', 'ระ')).toBe(false);
    expect(isThaiBoundaryPlausible('เป็นก', 'ลาง')).toBe(false);
    expect(isThaiBoundaryPlausible('ธร', 'รมาภิ')).toBe(false);
    // A silent final ร is fine: จักร, สมัคร.
    expect(isThaiBoundaryPlausible('จักร', 'วาล')).toBe(true);
  });

  it('rejects a lone consonant as a word', () => {
    expect(isThaiBoundaryPlausible('ก', 'ลาง')).toBe(false);
    expect(isThaiBoundaryPlausible('หลัก', 'ก')).toBe(false);
  });
});

describe('thaiLineBreaks', () => {
  it('moves a stranded consonant to the next word with a zero width space', () => {
    const seg = scripted({
      ตามพระราชบัญญัติ: 'ตามพ|ระ|ราช|บัญญัติ',
      พระราชบัญญัติ: 'พระ|ราช|บัญญัติ',
    });
    expect(show(thaiLineBreaks('ตามพระราชบัญญัติ', seg))).toBe('ตาม⟨zw⟩พระราชบัญญัติ');
  });

  it('fixes each bad boundary in turn', () => {
    const seg = scripted({
      หลักการกระจายอำนาจ: 'หลัก|การก|ระ|จา|ยอำ|นาจ',
      กระจายอำนาจ: 'กระจาย|อำนาจ',
      มั่นใจว่าตนเป็นกลาง: 'มั่นใจ|ว่า|ตน|เป็นก|ลาง',
    });
    expect(show(thaiLineBreaks('หลักการกระจายอำนาจ', seg))).toBe('หลักการ⟨zw⟩กระจายอำนาจ');
    expect(show(thaiLineBreaks('มั่นใจว่าตนเป็นกลาง', seg))).toBe('มั่นใจว่าตนเป็น⟨zw⟩กลาง');
  });

  it('joins the two sides when the consonant does not start a word', () => {
    const seg = scripted({ หลักธรรมาภิบาล: 'หลัก|ธร|รมาภิ|บาล', รรมาภิบาล: 'ร|รมาภิ|บาล' });
    expect(show(thaiLineBreaks('หลักธรรมาภิบาล', seg))).toBe('หลักธร⟨wj⟩รมาภิบาล');
    // From the consonant on, the first word does not take in the old right part: join instead.
    const short = scripted({ ตามพระ: 'ตามพ|ระ', พระ: 'พ|ระ' });
    expect(show(thaiLineBreaks('ตามพระ', short))).toBe('ตามพ⟨wj⟩ระ');
  });

  it('leaves proper boundaries, other scripts and text without Thai alone', () => {
    const seg = scripted({
      สมัครงานที่บริษัท: 'สมัคร|งาน|ที่|บริษัท',
      บอกว่า: 'บอก|ว่า',
      กว่า: 'กว่า',
      เรียกรับ: 'เรียก|รับ',
      กรับ: 'กรับ',
      นายกรัฐมนตรี: 'นายก|รัฐมนตรี',
    });
    for (const text of ['สมัครงานที่บริษัท', 'บอกว่า', 'เรียกรับ', 'นายกรัฐมนตรี']) {
      expect(thaiLineBreaks(text, seg)).toBe(text);
    }
    expect(thaiLineBreaks('Choose the best answer.', seg)).toBe('Choose the best answer.');
    expect(thaiLineBreaks('', seg)).toBe('');
    expect(thaiLineBreaks('ตามพระ', null)).toBe('ตามพระ');
  });

  it('never puts a hint before a vowel sign or a mark', () => {
    const seg = scripted({ ข้อ: 'ข|้อ', กะ: 'ก|ะ' });
    expect(thaiLineBreaks('ข้อ', seg)).toBe('ข้อ');
    expect(thaiLineBreaks('กะ', seg)).toBe('กะ');
  });

  it('fixes every bad boundary, however many there are', () => {
    const seg = scripted({ ตามพระราชบัญญัติ: 'ตามพ|ระ|ราช|บัญญัติ', พระราชบัญญัติ: 'พระ|ราช|บัญญัติ' });
    const text = 'ตามพระราชบัญญัติ '.repeat(100);
    const out = thaiLineBreaks(text, seg);
    expect(out).toBe('ตาม\u200Bพระราชบัญญัติ '.repeat(100));
    expect(thaiLineBreaks(out, seg)).toBe(out);
  });

  it('is idempotent and strips back to the original', () => {
    const seg = scripted({ ตามพระราชบัญญัติ: 'ตามพ|ระ|ราช|บัญญัติ', พระราชบัญญัติ: 'พระ|ราช|บัญญัติ' });
    const once = thaiLineBreaks('ตามพระราชบัญญัติ', seg);
    expect(thaiLineBreaks(once, seg)).toBe(once);
    expect(stripLineBreakHints(once)).toBe('ตามพระราชบัญญัติ');
  });
});

describe('thaiLineBreaks with the platform segmenter', () => {
  const segmenter = thaiSegmenter();
  const PACKS_DIR = join(__dirname, '../../../content/packs/ocsc-a');
  const texts: string[] = [];
  const collect = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/[ก-๙]/.test(v)) texts.push(v);
    } else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  for (const f of readdirSync(PACKS_DIR).filter((f) => f.endsWith('.json'))) {
    collect(JSON.parse(readFileSync(join(PACKS_DIR, f), 'utf8')));
  }

  it.skipIf(!segmenter)('keeps every pack text intact: invisible hints only, never inside a cluster', () => {
    expect(texts.length).toBeGreaterThan(300);
    let changed = 0;
    for (const text of texts) {
      const out = thaiLineBreaks(text, segmenter);
      expect(stripLineBreakHints(out)).toBe(text);
      expect(out).not.toMatch(/[​⁠][ฯะ-ฺๅ-๎]/);
      expect(thaiLineBreaks(out, segmenter)).toBe(out);
      if (out !== text) changed++;
    }
    // The dictionary does make mistakes in these texts, and they get fixed.
    expect(changed).toBeGreaterThan(0);
  });

  // The dictionary differs between ICU versions: check a fix only where this one makes the mistake.
  const splits = (text: string) => [...segmenter!.segment(text)].map((s) => s.segment);
  it.skipIf(!segmenter || !splits('ตามพระราชบัญญัติ').includes('ตามพ'))('fixes the splits Chrome showed', () => {
    expect(show(thaiLineBreaks('ตามพระราชบัญญัติวิธีปฏิบัติราชการ', segmenter))).toBe(
      'ตาม⟨zw⟩พระราชบัญญัติวิธีปฏิบัติราชการ',
    );
    expect(show(thaiLineBreaks('หลักการกระจายอำนาจ', segmenter))).toBe('หลักการ⟨zw⟩กระจายอำนาจ');
    expect(thaiLineBreaks('สมัครงานที่บริษัท', segmenter)).toBe('สมัครงานที่บริษัท');
  });
});
