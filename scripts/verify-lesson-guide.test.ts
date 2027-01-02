import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type ExtendedLessonDoc,
  type QuestionPackItem,
  findLeftoverMarkers,
  loadLessonsFromDir,
  loadQuestionsMapFromDir,
  validateLesson,
  validateLessons,
} from './verify-lesson-guide';

function makeValidLesson(overrides: Partial<ExtendedLessonDoc> = {}): ExtendedLessonDoc {
  return {
    id: 'sample-lesson',
    version: 1,
    kicker: 'คิดวิเคราะห์ · ทดสอบ',
    title: 'บทเรียนตัวอย่าง',
    subtitle: 'อ่านจบแล้วคำนวณร้อยละและจับจุดหลอกได้ไว',
    sources: [
      {
        title: 'ประกาศ ก.พ. (ตัวอย่างสำหรับทดสอบ)',
        ref: 'Official PDF 2026',
        checkedAt: '2026-12-19',
      },
    ],
    sections: [
      {
        id: 'intro',
        title: 'สัญญาณ สูตร และขั้นตอน',
        blocks: [
          { type: 'paragraph', text: 'ถ้าเห็นคำว่า **ลด %** หรือ **กำไร %** ให้เทียบฐาน **100** เสมอ' },
          { type: 'formula', text: 'A% ของ B = A × B ÷ 100' },
          { type: 'list', items: ['อ่านหาฐานเทียบ', 'แทนค่าลงสูตร', 'ตรวจความสมเหตุสมผล'] },
          { type: 'example', label: 'ตัวอย่าง', text: '20% ของ 500 = 100', gloss: 'คิด 10% = 50 แล้วคูณ 2' },
          { type: 'trap', text: 'กำไร % คิดเทียบกับ **ทุน** ไม่ใช่ราคาขาย' },
          { type: 'tip', text: 'ทริก: 25% คือหารสี่, 50% คือครึ่งหนึ่ง' },
          {
            type: 'table',
            header: ['กรณี', 'วิธีคิด', 'ข้อควรระวัง'],
            rows: [
              ['ลด x%', 'จ่าย (100 − x)%', 'เทียบราคาป้ายเดิม'],
              ['กำไร x%', 'กำไร ÷ ทุน × 100', 'ห้ามหารด้วยราคาขาย'],
            ],
          },
          { type: 'example', label: 'ถูก ✓', text: 'ทุน 100 ขาย 120 กำไร 20%' },
          { type: 'example', label: 'ผิด ✗', text: 'เอา 20 ÷ 120 = 16.7%' },
        ],
      },
      {
        id: 'summary',
        title: 'สรุป 3 บรรทัด',
        blocks: [
          {
            type: 'list',
            items: ['หาฐานให้ถูกก่อนคิด %', 'ใช้ทางลัด 10% / 25% / 50%', 'เช็กตัวเลือกหลอกเรื่องทุน vs ราคาขาย'],
          },
        ],
      },
    ],
    quiz: ['q-1', 'q-2', 'q-3', 'q-4', 'q-5'],
    practiceSetId: 'a-analysis-1',
    nextLessonId: 'a-an-math',
    ...overrides,
  };
}

function makeValidQuestions(): Map<string, QuestionPackItem> {
  const map = new Map<string, QuestionPackItem>();
  for (let i = 1; i <= 5; i++) {
    const answerIndex = (i - 1) % 4;
    const wrongWhy: Record<string, string> = {};
    for (let c = 0; c < 4; c++) {
      if (c !== answerIndex) wrongWhy[String(c)] = `พลาดฐานเทียบกรณีที่ ${c + 1}`;
    }
    map.set(`q-${i}`, {
      id: `q-${i}`,
      prompt: `โจทย์ทดสอบข้อ ${i}: 10% ของ ${i * 100} เท่ากับเท่าไร`,
      choices: [`${i * 5}`, `${i * 10}`, `${i * 15}`, `${i * 20}`],
      answerIndex,
      explanation: `10% คือหารด้วย 10 ดังนั้น ${i * 100} ÷ 10 = ${i * 10}`,
      steps: ['หารด้วย 10', 'ตรวจคำตอบ'],
      wrongWhy,
    });
  }
  return map;
}

describe('findLeftoverMarkers', () => {
  it('detects common authoring/tool markers without false positives', () => {
    expect(findLeftoverMarkers('TODO: verify rate')).toContain('TODO');
    expect(findLeftoverMarkers('fixme later')).toContain('FIXME');
    expect(findLeftoverMarkers('insert PLACEHOLDER here')).toContain('PLACEHOLDER');
    expect(findLeftoverMarkers('date TBD')).toContain('TBD');
    expect(findLeftoverMarkers('see [[lesson-id]]')).toContain('template bracket [[...]]');
    expect(findLeftoverMarkers('ทริก: ตรวจคำตอบด้วยการรวมทุกส่วนกลับ')).toEqual([]);
  });
});

describe('validateLesson', () => {
  it('passes with zero errors and zero warnings for a fully compliant lesson', () => {
    const res = validateLesson({ file: 'sample-lesson.json', doc: makeValidLesson() }, makeValidQuestions());
    expect(res.issues).toEqual([]);
    expect(res.summary.errors).toBe(0);
    expect(res.summary.warnings).toBe(0);
    expect(res.summary.hasGoalLine).toBe(true);
    expect(res.summary.hasSources).toBe(true);
    expect(res.summary.quizCount).toBe(5);
  });

  it('catches missing goal line (subtitle)', () => {
    const res = validateLesson({ file: 'no-goal.json', doc: makeValidLesson({ subtitle: '   ' }) }, makeValidQuestions());
    expect(res.issues.some((i) => i.code === 'missing-goal-line' && i.severity === 'error')).toBe(true);
  });

  it('catches wrong quiz count when quiz is present', () => {
    const shortRes = validateLesson(
      { file: 'short-quiz.json', doc: makeValidLesson({ quiz: ['q-1', 'q-2', 'q-3', 'q-4'] }) },
      makeValidQuestions(),
    );
    expect(shortRes.issues.some((i) => i.code === 'wrong-quiz-count' && i.severity === 'error')).toBe(true);

    const longRes = validateLesson(
      { file: 'long-quiz.json', doc: makeValidLesson({ quiz: ['q-1', 'q-2', 'q-3', 'q-4', 'q-5', 'q-6'] }) },
      makeValidQuestions(),
    );
    expect(longRes.issues.some((i) => i.code === 'wrong-quiz-count' && i.severity === 'error')).toBe(true);
  });

  it('catches missing explanation on a linked quiz question', () => {
    const qs = makeValidQuestions();
    qs.set('q-2', { ...qs.get('q-2')!, explanation: '   ' });
    const res = validateLesson({ file: 'sample-lesson.json', doc: makeValidLesson() }, qs);
    expect(res.issues.some((i) => i.code === 'missing-explanation' && i.questionId === 'q-2')).toBe(true);
  });

  it('catches duplicate choices and wrong choice counts', () => {
    const qs = makeValidQuestions();
    qs.set('q-1', { ...qs.get('q-1')!, choices: ['10', ' 10 ', '20', '30'] });
    qs.set('q-3', { ...qs.get('q-3')!, choices: ['1', '2', '3'] });
    const res = validateLesson({ file: 'sample-lesson.json', doc: makeValidLesson() }, qs);
    expect(res.issues.some((i) => i.code === 'duplicate-choice' && i.questionId === 'q-1')).toBe(true);
    expect(res.issues.some((i) => i.code === 'wrong-choice-count' && i.questionId === 'q-3')).toBe(true);
  });

  it('catches leftover tool text inside lesson blocks and quiz items', () => {
    const lesson = makeValidLesson({ title: 'TODO ใส่ชื่อบท' });
    const qs = makeValidQuestions();
    qs.set('q-4', { ...qs.get('q-4')!, explanation: 'FIXME ตรวจสูตรอีกครั้ง' });
    const res = validateLesson({ file: 'sample-lesson.json', doc: lesson }, qs);
    const markerIssues = res.issues.filter((i) => i.code === 'leftover-marker');
    expect(markerIssues.length).toBe(2);
    expect(markerIssues.some((i) => i.message.includes('TODO'))).toBe(true);
    expect(markerIssues.some((i) => i.questionId === 'q-4' && i.message.includes('FIXME'))).toBe(true);
  });

  it('warns on missing sources and missing structured elements and enforces max 3 table columns', () => {
    const minimal = makeValidLesson({
      sources: undefined,
      sections: [
        {
          id: 'only',
          title: 'หัวข้อเดียว',
          blocks: [
            { type: 'paragraph', text: 'มีแค่ย่อหน้าเดียว' },
            {
              type: 'table',
              header: ['A', 'B', 'C', 'D'],
              rows: [['1', '2', '3', '4']],
            },
          ],
        },
      ],
    });
    const res = validateLesson({ file: 'minimal.json', doc: minimal }, makeValidQuestions());
    expect(res.issues.some((i) => i.code === 'missing-sources' && i.severity === 'warning')).toBe(true);
    expect(res.issues.some((i) => i.code === 'missing-element-trap' && i.severity === 'warning')).toBe(true);
    expect(res.issues.some((i) => i.code === 'table-too-many-columns' && i.severity === 'error')).toBe(true);
  });

  it('audits the real repo lessons without throwing', () => {
    const lessons = loadLessonsFromDir(resolve(import.meta.dir, '../content/kru/lessons'));
    const qs = loadQuestionsMapFromDir(resolve(import.meta.dir, '../content/kru/questions'));
    const res = validateLessons(lessons, qs);
    expect(res.summaries.length).toBeGreaterThanOrEqual(22);
    expect(res.summaries.every((s) => s.errors === 0)).toBe(true);
  });

  it('validates diagram blocks including safe SVG rules, alt text, calc lines, and leftover markers', () => {
    const safeSvg = '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><g><line x1="0" y1="20" x2="100" y2="20" stroke="#000"/></g></svg>';
    const withValidDiagram = makeValidLesson();
    withValidDiagram.sections[0].blocks.push({
      type: 'diagram',
      svg: { wide: safeSvg, phone: safeSvg },
      alt: 'แผนภาพเส้นจำนวน',
      calc: ['10 + 5 = 15'],
    });
    expect(validateLesson({ file: 'diagram-ok.json', doc: withValidDiagram }, makeValidQuestions()).summary.errors).toBe(0);

    const badVariants: Array<[string, string]> = [
      ['<div/>', 'not starting with <svg'],
      ['<svg></svg><script>alert(1)</script>', 'trailing markup'],
      ['<svg></svg><svg></svg>', 'multiple roots'],
      ['<svg><script>alert(1)</script></svg>', 'script tag'],
      ['<svg><foreignObject>x</foreignObject></svg>', 'foreignObject'],
      ['<svg onload="alert(1)"></svg>', 'inline handler'],
      ['<svg><circle/onclick="x()"/></svg>', 'slash handler'],
      ['<svg><a href="javascript:alert(1)">x</a></svg>', 'javascript uri'],
      ['<svg><image href="https://evil.example/x.png"/></svg>', 'external href'],
      ['<svg><use xlink:href="https://evil.example/x.svg#a"/></svg>', 'external xlink:href'],
      ['<svg><style>@import url(https://evil.example/a.css)</style></svg>', 'unsafe style'],
      ['<svg><style>.a{fill:#000}</style></svg>', 'style tag'],
      ['<svg><animate attributeName="href" values="https://evil.example"/></svg>', 'animated href'],
      ['<svg><use href="#p"/></svg>', 'use tag'],
      ['<svg><desc><style/><img src=x onerror=alert(1)></desc></svg>', 'desc breakout'],
      ['<svg><xmp></xmp></svg>', 'xmp tag'],
      ['<svg><textarea></textarea></svg>', 'textarea tag'],
      ['<svg style="max-width:100\\70x"><rect/></svg>', 'css hex escape'],
      ['<svg><rect aria-label="&#x6a;avascript&#58;alert(1)"/></svg>', 'entity javascript'],
      ['<svg><!-- comment --><rect/></svg>', 'comment'],
      ['<svg><rect aria-label="</body><script>alert(1)</script>"/></svg>', 'closing body in attr'],
    ];
    for (const [badSvg, label] of badVariants) {
      const lesson = makeValidLesson();
      lesson.sections[0].blocks.push({
        type: 'diagram',
        svg: { wide: badSvg, phone: safeSvg },
        alt: `bad ${label}`,
      });
      const res = validateLesson({ file: 'bad.json', doc: lesson }, makeValidQuestions());
      expect(res.issues.some((i) => i.code === 'unsafe-diagram-svg'), `expected unsafe-diagram-svg for ${label}`).toBe(true);
    }

    const localClip = '<svg><defs><clipPath id="c"><rect width="10" height="10"/></clipPath></defs><rect clip-path="url(#c)" width="10" height="10"/></svg>';
    const withInternal = makeValidLesson();
    withInternal.sections[0].blocks.push({
      type: 'diagram',
      svg: { wide: localClip, phone: localClip },
      alt: 'TODO check alt text',
      calc: ['FIXME calc line'],
    });
    const markerRes = validateLesson({ file: 'markers.json', doc: withInternal }, makeValidQuestions());
    expect(markerRes.issues.some((i) => i.code === 'unsafe-diagram-svg')).toBe(false);
    expect(markerRes.issues.filter((i) => i.code === 'leftover-marker').length).toBe(2);
    expect(markerRes.issues.some((i) => i.message.includes('.alt'))).toBe(true);
    expect(markerRes.issues.some((i) => i.message.includes('.calc[0]'))).toBe(true);

    const missingFields = makeValidLesson();
    missingFields.sections[0].blocks.push({
      type: 'diagram',
      svg: { wide: safeSvg, phone: safeSvg },
      alt: '  ',
      calc: ['ok', '  '],
    });
    const missingRes = validateLesson({ file: 'missing.json', doc: missingFields }, makeValidQuestions());
    expect(missingRes.issues.filter((i) => i.code === 'invalid-diagram').length).toBe(2);
  });
});

describe('CLI exit behavior (default vs --strict)', () => {
  const scriptPath = resolve(import.meta.dir, './verify-lesson-guide.ts');

  function withTempFixture(
    lesson: ExtendedLessonDoc,
    questions: QuestionPackItem[],
    fn: (lessonFile: string, qDir: string) => void,
  ) {
    const dir = mkdtempSync(join(tmpdir(), 'beeready-lesson-guide-'));
    try {
      const lessonFile = join(dir, 'fixture.json');
      const qDir = join(dir, 'questions');
      mkdirSync(qDir);
      writeFileSync(lessonFile, JSON.stringify(lesson, null, 2));
      writeFileSync(join(qDir, 'pack.json'), JSON.stringify({ id: 'pack', questions }, null, 2));
      fn(lessonFile, qDir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('exits 0 in default mode and exits 1 in --strict mode when violations exist', () => {
    const legacy = makeValidLesson({ sources: undefined });
    const qs = [...makeValidQuestions().values()];
    withTempFixture(legacy, qs, (lessonFile, qDir) => {
      const def = Bun.spawnSync(['bun', 'run', scriptPath, '--file', lessonFile, '--questions-dir', qDir]);
      expect(def.exitCode).toBe(0);
      expect(new TextDecoder().decode(def.stdout)).toContain('missing-sources');

      const strict = Bun.spawnSync(['bun', 'run', scriptPath, '--file', lessonFile, '--questions-dir', qDir, '--strict']);
      expect(strict.exitCode).toBe(1);
      expect(new TextDecoder().decode(strict.stderr)).toContain('STRICT FAILED');
    });
  });

  it('exits 0 in --strict mode when lesson fully complies', () => {
    const valid = makeValidLesson();
    const qs = [...makeValidQuestions().values()];
    withTempFixture(valid, qs, (lessonFile, qDir) => {
      const strict = Bun.spawnSync(['bun', 'run', scriptPath, '--file', lessonFile, '--questions-dir', qDir, '--strict']);
      expect(strict.exitCode).toBe(0);
      expect(new TextDecoder().decode(strict.stdout)).toContain('PASS');
    });
  });
});
