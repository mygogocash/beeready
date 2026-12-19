import { describe, expect, it } from 'vitest';

import { validateKruCatalog } from '../src/kru/catalog';
import { KRU_CATALOG as BUNDLED_CATALOG } from '../src/kru/catalog-data';
import {
  type DriveCurriculumChunk,
  buildDriveLessons,
  cleanInlineMarkdown,
  parseMarkdownToBlocks,
  resolveDriveDocTarget,
  validateDriveCurriculumChunk,
} from '../src/kru/drive-lesson-mapper';
import {
  buildDriveImportBundle,
  validateDriveQuestion,
  verifyDriveImportBundle,
} from '../src/kru/drive-mapper';
import { LESSON_QUIZ_SIZE, validateLesson } from '../src/kru/lesson';
import {
  KRU_LESSON_SLUG_RE,
  isKruR2LessonFile,
  isKruR2Manifest,
} from '../src/kru/r2-schema';

function makeQuestion(id: string, categoryId: string, subType: string, examPart: string) {
  const choices = { ก: 'ก. คำตอบ', ข: 'ข. คำตอบ', ค: 'ค. คำตอบ', ง: 'ง. คำตอบ' };
  const res = validateDriveQuestion(
    {
      id,
      exam_part: examPart,
      category_id: categoryId,
      category_name: categoryId,
      sub_type: subType,
      difficulty: 2,
      question: `คำถาม ${id}`,
      choices,
      answer: 'ก',
      answer_text: choices.ก,
      explanation: `คำอธิบาย ${id}`,
      ref_rule: `เกณฑ์ ${categoryId}`,
      trap_note: `ระวัง ${subType}`,
    },
    { source: 'golden', line: 1 },
  );
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  return res.value;
}

describe('drive-lesson-mapper', () => {
  it('cleans inline markdown while preserving **bold** tokens', () => {
    expect(cleanInlineMarkdown('ดู *คำเน้น* และ **คำสำคัญ** พร้อม `10 + 5`')).toBe(
      'ดู คำเน้น และ **คำสำคัญ** พร้อม 10 + 5',
    );
  });

  it('parses tables (including ragged rows), formulas, lists, tips, traps, examples and captions', () => {
    const md = [
      '# Title — Section',
      '',
      '> สรุปสำคัญในบทนี้สำหรับอ่านทบทวน',
      '',
      'ราคาป้าย / ราคาทุน = (100 + %กำไร) / (100 - %ส่วนลด)',
      '',
      '| หัวข้อ | รายละเอียด |',
      '| --- | --- |',
      '| **A** | 1 |',
      '| **B** |',
      '| **C** | 3 | ส่วนเกิน |',
      '',
      '- **ข้อแรก**: อธิบาย',
      '- ข้อสอง',
      '',
      'กับดัก: ห้ามนำเปอร์เซ็นต์มาบวกกันตรงๆ',
      'ทริก: แยกเลขคี่กับเลขคู่ก่อน',
      'ตัวอย่าง: 10, 50, 12, 45',
      '*[ภาพประกอบ/กราฟ] ภาพที่ 1.1 กราฟเส้นโค้งการลืม*',
      '**[Visual Diagram: วงจรความจำ 4 ขั้น]**',
      '### หัวข้อย่อย',
      'ย่อหน้าปกติปิดท้าย',
    ].join('\n');

    const { blocks, leadQuote } = parseMarkdownToBlocks(md);
    expect(leadQuote).toBe('สรุปสำคัญในบทนี้สำหรับอ่านทบทวน');

    const table = blocks.find((b) => b.type === 'table');
    expect(table).toBeDefined();
    if (table?.type === 'table') {
      expect(table.header).toEqual(['หัวข้อ', 'รายละเอียด']);
      expect(table.rows).toEqual([
        ['**A**', '1'],
        ['**B**', '-'],
        ['**C**', '3 / ส่วนเกิน'],
      ]);
    }

    expect(blocks.some((b) => b.type === 'formula')).toBe(true);
    expect(blocks.some((b) => b.type === 'list' && b.items.length === 2)).toBe(true);
    expect(blocks.some((b) => b.type === 'tip')).toBe(true);
    expect(blocks.some((b) => b.type === 'trap')).toBe(true);
    expect(blocks.some((b) => b.type === 'example' && b.label === 'ตัวอย่าง')).toBe(true);
    expect(blocks.some((b) => b.type === 'example' && b.label === 'แผนภาพประกอบ')).toBe(true);
  });

  it('validates curriculum chunk records strictly', () => {
    const bad = validateDriveCurriculumChunk({ doc_id: 'x' }, { line: 3 });
    expect(bad.ok).toBe(false);

    const good = validateDriveCurriculumChunk(
      {
        chunk_id: 'c1',
        doc_id: 'prestudy_major_06_computer',
        doc_title: 'PreStudy Major 06',
        doc_tier: 'major_prestudy',
        exam_part: 'ภาค ข',
        category_id: 'CAT05',
        major_code: 'MAJOR_06',
        major_slug: 'computer_digital_edtech',
        major_name_th: 'คอมพิวเตอร์',
        section_index: 1,
        section_title: 'เครือข่าย',
        content_markdown: '# H\n\nเนื้อหาทดสอบ',
      },
      { line: 1 },
    );
    expect(good.ok).toBe(true);
  });

  it('maps core, major and atlas docs into non-colliding valid slugs', () => {
    const bundledIds = new Set(BUNDLED_CATALOG.lessons.map((l) => l.id));
    const cases: Array<[string, Parameters<typeof resolveDriveDocTarget>[1], string | null]> = [
      ['prestudy_core_00_brain_science', 'core_prestudy', null],
      ['core_textbook_02_part_a_english_law', 'core_textbook', null],
      ['prestudy_major_01_thai', 'major_prestudy', 'MAJOR_01'],
      ['tb_major_14_industrial_arts', 'major_textbook', 'MAJOR_14'],
      ['visual_03_stem_engineering', 'visual_atlas', 'MAJOR_02,MAJOR_03,MAJOR_06,MAJOR_14'],
    ];
    for (const [docId, tier, majorCode] of cases) {
      const target = resolveDriveDocTarget(docId, tier, majorCode);
      expect(target).toBeDefined();
      expect(KRU_LESSON_SLUG_RE.test(target!.id)).toBe(true);
      expect(bundledIds.has(target!.id)).toBe(false);
    }
  });

  it('builds and verifies a full bundle with lessons across core, major, atlas, and Part C', () => {
    const questions = [
      ...Array.from({ length: 10 }, (_, i) => makeQuestion(`QA-${i + 1}`, 'CAT01', 'number_series', 'ภาค ก')),
      ...Array.from({ length: 5 }, (_, i) => makeQuestion(`QB-T-${i + 1}`, 'CAT04', 'curriculum_and_active_learning', 'ภาค ข')),
      ...Array.from({ length: 10 }, (_, i) => makeQuestion(`QB-M06-${i + 1}`, 'MAJOR_06', 'm06_cs', 'ภาค ข')),
      ...Array.from({ length: 5 }, (_, i) => makeQuestion(`QC-${i + 1}`, 'CAT06', 'teacher_ethics_and_situational_judgment', 'ภาค ค')),
    ];

    const chunks: DriveCurriculumChunk[] = [
      {
        chunk_id: 'ch-1',
        doc_id: 'prestudy_core_01_part_a_analytical_thai',
        doc_title: 'PreStudy 01',
        doc_tier: 'core_prestudy',
        exam_part: 'ภาค ก',
        category_id: 'CAT01',
        major_code: null,
        major_slug: null,
        major_name_th: null,
        section_index: 1,
        section_title: 'อนุกรม',
        content_markdown: '# PreStudy 01\n\n> ปูพื้นคิดวิเคราะห์\n\n- ข้อ 1\n- ข้อ 2',
      },
      {
        chunk_id: 'ch-2',
        doc_id: 'core_textbook_01_part_a_analytical_thai',
        doc_title: 'Textbook 01',
        doc_tier: 'core_textbook',
        exam_part: 'ภาค ก',
        category_id: 'CAT01',
        major_code: null,
        major_slug: null,
        major_name_th: null,
        section_index: 1,
        section_title: 'ร้อยละ',
        content_markdown: '# Textbook 01\n\nราคาขาย = ทุน + กำไร',
      },
      {
        chunk_id: 'ch-3',
        doc_id: 'prestudy_major_06_computer',
        doc_title: 'PreStudy Major 06',
        doc_tier: 'major_prestudy',
        exam_part: 'ภาค ข',
        category_id: 'CAT05',
        major_code: 'MAJOR_06',
        major_slug: 'computer_digital_edtech',
        major_name_th: 'คอมพิวเตอร์',
        section_index: 1,
        section_title: 'OS',
        content_markdown: '# Major 06\n\n> สรุปคอมพิวเตอร์\n\nกับดัก: ระวัง LIFO vs FIFO',
      },
      {
        chunk_id: 'ch-4',
        doc_id: 'tb_major_06_computer',
        doc_title: 'Textbook Major 06',
        doc_tier: 'major_textbook',
        exam_part: 'ภาค ข',
        category_id: 'CAT05',
        major_code: 'MAJOR_06',
        major_slug: 'computer_digital_edtech',
        major_name_th: 'คอมพิวเตอร์',
        section_index: 1,
        section_title: 'SQL',
        content_markdown: '# TB Major 06\n\nDROP TABLE ลบทั้งตาราง',
      },
      {
        chunk_id: 'ch-5',
        doc_id: 'visual_02_part_b_c',
        doc_title: 'Atlas 02',
        doc_tier: 'visual_atlas',
        exam_part: 'ภาค ข และ ภาค ค',
        category_id: 'CAT04_CAT06',
        major_code: null,
        major_slug: null,
        major_name_th: null,
        section_index: 1,
        section_title: 'แผนภาพ',
        content_markdown: '# Atlas 02\n\n*[ภาพประกอบ/กราฟ] ภาพที่ 2.1 Active Learning*',
      },
      {
        chunk_id: 'ch-6',
        doc_id: 'prestudy_core_04_part_c_interview_demo',
        doc_title: 'PreStudy 04',
        doc_tier: 'core_prestudy',
        exam_part: 'ภาค ค',
        category_id: 'CAT06',
        major_code: null,
        major_slug: null,
        major_name_th: null,
        section_index: 1,
        section_title: 'สัมภาษณ์',
        content_markdown: '# PreStudy 04\n\n1. แนะนำตัว\n2. แผนการสอน',
      },
    ];

    const bundle = buildDriveImportBundle(questions, [], {
      version: 'test-v2',
      updatedAt: '2026-12-19T12:00:00.000Z',
      source: 'unit-test',
      setSize: 5,
      curriculumChunks: chunks,
    });

    expect(bundle.manifest.lessonCount).toBe(6);
    expect(bundle.manifest.lessons).toHaveLength(6);
    expect(bundle.lessons).toHaveLength(6);
    expect(verifyDriveImportBundle(bundle)).toEqual([]);

    // PreStudy and Textbook in same pool get distinct quizzes when 10+ questions exist.
    const aPre = bundle.lessons!.find((l) => l.lessonId === 'a-an-prestudy-analytical')!;
    const aTb = bundle.lessons!.find((l) => l.lessonId === 'a-an-textbook-analytical')!;
    expect(aPre.doc.quiz).toHaveLength(LESSON_QUIZ_SIZE);
    expect(aTb.doc.quiz).toHaveLength(LESSON_QUIZ_SIZE);
    expect(aPre.doc.quiz.some((id) => aTb.doc.quiz.includes(id))).toBe(false);
    expect(aPre.doc.nextLessonId).toBe(aTb.lessonId);

    // Major prestudy chains directly into major textbook.
    const mPre = bundle.lessons!.find((l) => l.lessonId === 'b-major-06-prestudy')!;
    const mTb = bundle.lessons!.find((l) => l.lessonId === 'b-major-06-textbook')!;
    expect(mPre.doc.nextLessonId).toBe(mTb.lessonId);
    expect(mPre.doc.practiceSetId).toContain('b-major-06-');

    // Merged catalog validates cleanly.
    const merged = validateKruCatalog({
      ...BUNDLED_CATALOG,
      lessons: [...BUNDLED_CATALOG.lessons, ...bundle.manifest.lessons!],
      sets: [...BUNDLED_CATALOG.sets, ...bundle.manifest.sets],
    });
    expect(merged).toEqual([]);
  });

  it('keeps backward compatibility with Wave 2 manifests and validates lesson files', () => {
    expect(
      isKruR2Manifest({
        version: 'drive-v1',
        updatedAt: '2026-12-19T09:00:00Z',
        source: 'wave2',
        totalQuestions: 0,
        flashcardCount: 0,
        tracks: [],
        sets: [],
      }),
    ).toBe(true);

    expect(
      isKruR2LessonFile({
        version: 'drive-v2',
        lessonId: 'bad_slug',
        updatedAt: '2026-12-19T12:00:00Z',
        doc: {
          id: 'bad_slug',
          version: 1,
          title: 't',
          subtitle: 's',
          sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'paragraph', text: 'hi' }] }],
          quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
        },
      }),
    ).toBe(false);

    expect(
      isKruR2LessonFile({
        version: 'drive-v2',
        lessonId: 'good-slug',
        updatedAt: '2026-12-19T12:00:00Z',
        doc: {
          id: 'different-id',
          version: 1,
          title: 't',
          subtitle: 's',
          sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'paragraph', text: 'hi' }] }],
          quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
        },
      }),
    ).toBe(false);

    const built = buildDriveLessons(
      [
        {
          chunk_id: 'c',
          doc_id: 'prestudy_core_04_part_c_interview_demo',
          doc_title: 'Part C',
          doc_tier: 'core_prestudy',
          exam_part: 'ภาค ค',
          category_id: 'CAT06',
          major_code: null,
          major_slug: null,
          major_name_th: null,
          section_index: 1,
          section_title: 'Intro',
          content_markdown: '# Part C\n\nHello',
        },
      ],
      [
        {
          version: 'v',
          trackId: 'c-sjt',
          partId: 'c',
          subjectId: 'c-sjt',
          questions: Array.from({ length: 5 }, (_, i) => makeQuestion(`QC-${i}`, 'CAT06', 'teacher_ethics_and_situational_judgment', 'ภาค ค').question),
        },
      ],
      [],
      { version: 'v', updatedAt: '2026-12-19T12:00:00Z' },
    );
    expect(isKruR2LessonFile(built.lessonFiles[0])).toBe(true);
    expect(validateLesson(built.lessonFiles[0]!.doc)).toEqual([]);
  });

  it('keeps major-specific quizzes isolated to the same major when rotating with 5 questions per major', () => {
    const m1 = Array.from({ length: 5 }, (_, i) => makeQuestion(`M01-${i + 1}`, 'MAJOR_01', 'm01_thai', 'ภาค ข'));
    const m2 = Array.from({ length: 5 }, (_, i) => makeQuestion(`M02-${i + 1}`, 'MAJOR_02', 'm02_math', 'ภาค ข'));
    const bundle = buildDriveImportBundle([...m1, ...m2], [], {
      version: 'test-iso',
      updatedAt: '2026-12-19T12:00:00.000Z',
      source: 'unit-test',
      setSize: 5,
      curriculumChunks: [
        {
          chunk_id: 'c1',
          doc_id: 'prestudy_major_01_thai',
          doc_title: 'PreStudy M01',
          doc_tier: 'major_prestudy',
          exam_part: 'ภาค ข',
          category_id: 'CAT05',
          major_code: 'MAJOR_01',
          major_slug: 'thai_language',
          major_name_th: 'ภาษาไทย',
          section_index: 1,
          section_title: 'S1',
          content_markdown: '# M01\n\nเนื้อหา',
        },
        {
          chunk_id: 'c2',
          doc_id: 'tb_major_01_thai',
          doc_title: 'TB M01',
          doc_tier: 'major_textbook',
          exam_part: 'ภาค ข',
          category_id: 'CAT05',
          major_code: 'MAJOR_01',
          major_slug: 'thai_language',
          major_name_th: 'ภาษาไทย',
          section_index: 1,
          section_title: 'S1',
          content_markdown: '# M01 TB\n\nเนื้อหา',
        },
      ],
    });
    const pre = bundle.lessons!.find((l) => l.lessonId === 'b-major-01-prestudy')!;
    const tb = bundle.lessons!.find((l) => l.lessonId === 'b-major-01-textbook')!;
    expect(pre.doc.quiz.every((id) => id.startsWith('M01-'))).toBe(true);
    expect(tb.doc.quiz.every((id) => id.startsWith('M01-'))).toBe(true);
  });

  it('rejects non-string list items, table headers/cells, and quiz entries', () => {
    expect(
      isKruR2LessonFile({
        version: 'drive-v2',
        lessonId: 'good-slug',
        updatedAt: '2026-12-19T12:00:00Z',
        doc: {
          id: 'good-slug',
          version: 1,
          title: 't',
          subtitle: 's',
          sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'list', items: [1 as unknown as string] }] }],
          quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
        },
      }),
    ).toBe(false);

    expect(
      isKruR2LessonFile({
        version: 'drive-v2',
        lessonId: 'good-slug',
        updatedAt: '2026-12-19T12:00:00Z',
        doc: {
          id: 'good-slug',
          version: 1,
          title: 't',
          subtitle: 's',
          sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'table', header: ['A'], rows: [[123 as unknown as string]] }] }],
          quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
        },
      }),
    ).toBe(false);

    expect(
      isKruR2LessonFile({
        version: 'drive-v2',
        lessonId: 'good-slug',
        updatedAt: '2026-12-19T12:00:00Z',
        doc: {
          id: 'good-slug',
          version: 1,
          title: 't',
          subtitle: 's',
          sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'paragraph', text: 'ok' }] }],
          quiz: ['q1', 'q2', 'q3', 'q4', ''],
        },
      }),
    ).toBe(false);
  });
});
