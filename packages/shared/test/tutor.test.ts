import { describe, expect, it } from 'vitest';

import { REPORT_REASONS, TUTOR_KINDS, isTutorKind, parseTutorText } from '../src';

describe('tutor kinds', () => {
  it('has explain (อธิบายเพิ่ม) and example (ยกตัวอย่าง) only', () => {
    expect(TUTOR_KINDS).toEqual(['explain', 'example']);
    expect(isTutorKind('explain')).toBe(true);
    expect(isTutorKind('example')).toBe(true);
    for (const bad of ['', 'EXPLAIN', 'hint', null, undefined, 1, {}]) expect(isTutorKind(bad)).toBe(false);
  });

  it('can be reported with the "ai-tutor" reason', () => {
    expect(REPORT_REASONS).toContain('ai-tutor');
  });
});

describe('parseTutorText', () => {
  it('splits paragraphs on blank lines and keeps the line breaks inside one', () => {
    expect(parseTutorText('โจทย์ใหม่\nก. 12\nข. 14\n\nย่อหน้าที่สอง')).toEqual([
      { type: 'paragraph', text: 'โจทย์ใหม่\nก. 12\nข. 14' },
      { type: 'paragraph', text: 'ย่อหน้าที่สอง' },
    ]);
  });

  it('reads numbered steps and bullets, and keeps **key terms** in the text', () => {
    const text = [
      'ดูความต่างของ **อนุกรม** ก่อน',
      '1. 2 → 4 เพิ่ม 2',
      '2) 4 → 8 เพิ่ม 4',
      '',
      '• ข้อ ก ผิดเพราะ…',
      '- ข้อ ข ผิดเพราะ…',
      '* ข้อ ค ผิดเพราะ…',
    ].join('\n');
    expect(parseTutorText(text)).toEqual([
      { type: 'paragraph', text: 'ดูความต่างของ **อนุกรม** ก่อน' },
      { type: 'step', marker: '1.', text: '2 → 4 เพิ่ม 2' },
      { type: 'step', marker: '2.', text: '4 → 8 เพิ่ม 4' },
      { type: 'bullet', text: 'ข้อ ก ผิดเพราะ…' },
      { type: 'bullet', text: 'ข้อ ข ผิดเพราะ…' },
      { type: 'bullet', text: 'ข้อ ค ผิดเพราะ…' },
    ]);
  });

  it('does not mistake numbers or a bold term at the start of a line for a list', () => {
    expect(parseTutorText('1.5 + 2 = 3.5\n**คำตอบ** คือ ข')).toEqual([
      { type: 'paragraph', text: '1.5 + 2 = 3.5\n**คำตอบ** คือ ข' },
    ]);
  });

  it('drops Markdown heading marks and blank noise, and keeps everything else', () => {
    expect(parseTutorText('## วิธีคิด\r\n\r\n\r\n   ข้อความ   \n')).toEqual([
      { type: 'paragraph', text: 'วิธีคิด' },
      { type: 'paragraph', text: 'ข้อความ' },
    ]);
    expect(parseTutorText('')).toEqual([]);
  });
});
