import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  type CalendarMark,
  FORBIDDEN_ANSWER_FIELDS,
  KRU_CATALOG,
  KRU_TRACK_SLUG_RE,
  type KruAttempt,
  type KruR2Manifest,
  type KruR2TrackShard,
  type LessonDoc,
  MAX_ATTEMPT_STAMP,
  attemptPct,
  computeReadiness,
  computeStreak,
  eraseHits,
  eraseSweep,
  expandMarks,
  fullSetPct,
  headAnalyticsScript,
  isKruR2Manifest,
  isKruR2TrackShard,
  isSafeExternalHttpUrl,
  isSafeHttpsUrl,
  isSafeInternalPath,
  isWeakPassword,
  kruTrackKey,
  lessonUnderstanding,
  parseAttemptStamps,
  parseInk,
  parseKruProfile,
  parseMarkInput,
  percent,
  practiceHistory,
  proportionalMinutes,
  sanitizeSafeSvg,
  stampChanges,
  timeLimitSec,
  timerPlan,
  upcoming,
  usernameError,
  validateLesson,
  validateSafeSvg,
} from '../src';
import { PRINT_BEES, type PrintAssets, type PrintLesson, renderPrintHtml } from '../src/kru/print';

const ROOT = join(__dirname, '../../..');
const SAFE_SVG = '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="40" fill="#fff"/></svg>';
const PRINT_ASSETS: PrintAssets = {
  logo: '/print/logo.svg',
  fonts: { sarabun400: '/s4.ttf', sarabun700: '/s7.ttf', grotesk700: '/g7.ttf' },
  bees: Object.fromEntries(PRINT_BEES.map((b) => [b, `/print/bee-${b}.webp`])) as PrintAssets['bees'],
};

describe('svg-sanitize', () => {
  it('accepts safe minimal SVGs, nested SVGs, local gradient/clipPath url(#id), geometry transforms, safe root style, and trims whitespace', () => {
    expect(validateSafeSvg(`  \n${SAFE_SVG}\n  `)).toEqual([]);
    expect(sanitizeSafeSvg(`  \n${SAFE_SVG}\n  `)).toBe(SAFE_SVG);
    const withDefs =
      '<svg viewBox="0 0 20 20" style="max-width:20px;display:block" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><linearGradient id="g1" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="20" y2="20">' +
      '<stop offset="0%" stop-color="#fff" stop-opacity="1"/></linearGradient>' +
      '<clipPath id="c_1"><rect width="20" height="20"/></clipPath></defs>' +
      '<g transform="translate(1, 2) rotate(-14 10 10)"><rect fill="url(#g1)" clip-path="url(#c_1)" width="20" height="20"/></g>' +
      '<text x="2" y="10" xml:space="preserve">one=two</text></svg>';
    expect(validateSafeSvg(withDefs)).toEqual([]);
    expect(validateSafeSvg('<svg viewBox="0 0 10 10"><svg viewBox="0 0 5 5"></svg></svg>')).toEqual([]);
  });

  it('passes every SVG in content/kru/lessons and content/kru/questions', () => {
    let checked = 0;
    const failures: string[] = [];
    const scan = (val: unknown, where: string) => {
      if (!val || typeof val !== 'object') return;
      if (Array.isArray(val)) {
        val.forEach((v, i) => scan(v, `${where}[${i}]`));
        return;
      }
      for (const [k, v] of Object.entries(val)) {
        if (typeof v === 'string' && v.includes('<svg')) {
          checked += 1;
          const errs = validateSafeSvg(v);
          if (errs.length) failures.push(`${where}.${k}: ${errs.join('; ')}`);
        } else {
          scan(v, `${where}.${k}`);
        }
      }
    };
    for (const dir of ['content/kru/lessons', 'content/kru/questions']) {
      for (const f of readdirSync(join(ROOT, dir)).filter((x) => x.endsWith('.json')).sort()) {
        scan(JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8')), `${dir}/${f}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(failures).toEqual([]);
  });

  it('rejects disallowed tags, mXSS breakouts, CSS escapes, entities, comments, bad transforms, bad styles, bad urls, </body> in attrs, and bounds violations', () => {
    const tooDeep = `${'<g>'.repeat(16)}<rect/>${'</g>'.repeat(16)}`;
    const tooMany = '<rect/>'.repeat(1_000);
    const badSvgs = [
      '',
      '<div>nope</div>',
      '<svg/>',
      `<!-- comment -->${SAFE_SVG}`,
      '<svg><!-- comment inside --><rect/></svg>',
      `${SAFE_SVG}<script>alert(1)</script>`,
      `${SAFE_SVG}${SAFE_SVG}`,
      '<svg><g></svg>',
      '<svg><script>alert(1)</script></svg>',
      '<svg><foreignObject><div>hi</div></foreignObject></svg>',
      '<svg><desc><style/><img src=x onerror=alert(1)></desc></svg>',
      '<svg><title><img src=x onerror=alert(1)></title></svg>',
      '<svg><xmp></xmp></svg>',
      '<svg><textarea><script>alert(1)</script></textarea></svg>',
      '<svg><noembed><script>alert(1)</script></noembed></svg>',
      '<svg><p><script>alert(1)</script></p></svg>',
      '<svg><iframe src="https://evil.example"></iframe></svg>',
      '<svg><object data="x"></object></svg>',
      '<svg><embed src="x"/></svg>',
      '<svg><link href="https://evil.example"/></svg>',
      '<svg><meta http-equiv="refresh" content="0"/></svg>',
      '<svg><base href="https://evil.example"/></svg>',
      '<svg><style>.a{fill:#000}</style><circle r="2"/></svg>',
      '<svg><style>@import "https://evil.example/a.css";</style></svg>',
      '<svg><style>.a{background:url(https://evil.example/a.png)}</style></svg>',
      '<svg><style>.a{background:\\75rl(https://evil.example/a.png)}</style></svg>',
      '<svg><style>.a{x:expression(alert(1))}</style></svg>',
      '<svg><style>/*</style><script>alert(1)</script></style></svg>',
      '<svg><feImage/></svg>',
      '<svg><rect style="display:block"/></svg>',
      '<svg><svg style="display:block"></svg></svg>',
      '<svg style="background:url(https://evil.example)"><rect/></svg>',
      '<svg style="max-width:100\\70x;display:block"><rect/></svg>',
      '<svg style="max-width:/*x*/100px;display:block"><rect/></svg>',
      '<svg style="max-width:100px;color:red"><rect/></svg>',
      '<svg style="max-width:expression(1)"><rect/></svg>',
      '<svg style="@import;display:block"><rect/></svg>',
      '<svg style="max-width:&#x31;00px"><rect/></svg>',
      '<svg><rect onclick="alert(1)"/></svg>',
      '<svg><rect onLoad = "alert(1)"/></svg>',
      '<svg><a href="javascript:alert(1)"><rect/></a></svg>',
      '<svg><rect aria-label="javascript:alert(1)"/></svg>',
      '<svg><rect aria-label="&#x6a;avascript&#58;alert(1)"/></svg>',
      '<svg><rect aria-label="java&#x09;script:alert(1)"/></svg>',
      '<svg><rect aria-label="vbscript:msgbox(1)"/></svg>',
      '<svg><rect aria-label="data: text/html,<script>alert(1)</script>"/></svg>',
      '<svg><rect aria-label="data:image/svg+xml,foo"/></svg>',
      '<svg><rect aria-label="</body><script>alert(1)</script>"/></svg>',
      '<svg><rect aria-label="url(https://evil.example)"/></svg>',
      '<svg><rect fill="url(https://evil.example/x.svg#a)"/></svg>',
      '<svg><rect fill="ur&#x6c;(#a)"/></svg>',
      '<svg><rect fill="url(#a) url(#b)"/></svg>',
      '<svg><rect stroke="url(javascript:alert(1))"/></svg>',
      '<svg><rect clip-path="url(https://evil.example/#c)"/></svg>',
      '<svg><rect data-x="vbscript:msgbox(1)"/></svg>',
      '<svg><rect class="x"/></svg>',
      '<svg><image href="https://evil.example/x.png"/></svg>',
      '<svg><use href="#p"/></svg>',
      '<svg><use xlink:href="https://evil.example/s.svg#a"/></svg>',
      '<svg><use href="data:image/svg+xml,<svg/>"/></svg>',
      '<svg><animate attributeName="href" to="#x"/></svg>',
      '<svg><animateMotion path="M0 0L1 1"/></svg>',
      '<svg><animateTransform attributeName="transform" type="rotate"/></svg>',
      '<svg><set attributeName="xlink:href" to="javascript:alert(1)"/></svg>',
      '<svg><set attributeName="&#x68; r e f" to="#x"/></svg>',
      '<svg><!DOCTYPE svg SYSTEM "https://evil.example/x.dtd"></svg>',
      '<svg><?xml-stylesheet type="text/xsl" href="x.xsl"?></svg>',
      '<svg><!-- --!><script>alert(1)</script>--></svg>',
      '<svg xmlns="https://evil.example/ns"><rect/></svg>',
      '<svg><g xmlns="http://www.w3.org/2000/svg"/></svg>',
      '<svg><g transform="url(https://evil.example)"/></svg>',
      '<svg><g transform="rotate(1,2)"/></svg>',
      '<svg><g transform="rotate(10),"/></svg>',
      '<svg><rect id="bad id"/></svg>',
      '<svg><rect fill="#fff" fill="#000"/></svg>',
      '<svg><rect xml:space="invalid"/></svg>',
      `<svg>${tooDeep}</svg>`,
      `<svg>${tooMany}</svg>`,
      `<svg aria-label="${'a'.repeat(131_072)}"></svg>`,
    ];
    for (const bad of badSvgs) {
      expect(validateSafeSvg(bad).length, bad.slice(0, 120)).toBeGreaterThan(0);
      expect(sanitizeSafeSvg(bad), bad.slice(0, 120)).toBeNull();
    }
  });
});

describe('url-safety', () => {
  it('validates https urls, external http/https urls, and internal paths', () => {
    expect(isSafeHttpsUrl('https://example.com/path?a=1#b')).toBe(true);
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'https://example.com/a b', 'https://example.com/\n', '', null, 42]) {
      expect(isSafeHttpsUrl(bad), String(bad)).toBe(false);
    }

    expect(isSafeExternalHttpUrl('https://example.com/a')).toBe(true);
    expect(isSafeExternalHttpUrl('http://localhost:3000/test')).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https://example.com/\x00', '/relative', null]) {
      expect(isSafeExternalHttpUrl(bad), String(bad)).toBe(false);
    }

    expect(isSafeInternalPath('/kru/home?tab=1#top')).toBe(true);
    for (const bad of ['//evil.com', '/\\evil.com', 'https://example.com', 'relative', '/a\nb', '/a\x7fb', '', undefined]) {
      expect(isSafeInternalPath(bad), String(bad)).toBe(false);
    }
  });
});

describe('core hardening: content, scoring, readiness, streak, analytics', () => {
  it('exports FORBIDDEN_ANSWER_FIELDS with wrongWhy and guards proportionalMinutes', () => {
    expect(FORBIDDEN_ANSWER_FIELDS).toContain('wrongWhy');
    expect(FORBIDDEN_ANSWER_FIELDS).toContain('ref_rule');
    expect(FORBIDDEN_ANSWER_FIELDS).toContain('trap_note');
    expect(proportionalMinutes(30, 100, 180)).toBe(54);
    expect(proportionalMinutes(0, 100, 180)).toBe(0);
    expect(proportionalMinutes(30, 0, 180)).toBe(0);
    expect(proportionalMinutes(-5, 100, 180)).toBe(0);
    expect(proportionalMinutes(30, -10, 180)).toBe(0);
    expect(proportionalMinutes(Number.NaN, 100, 180)).toBe(0);
    expect(proportionalMinutes(30, Number.POSITIVE_INFINITY, 180)).toBe(0);
    expect(proportionalMinutes(30, 100, Number.NaN)).toBe(0);
    expect(proportionalMinutes(30, 100, 0)).toBe(0);
  });

  it('avoids float rounding errors in percent and computeReadiness subject pct', () => {
    // (115 / 200) * 100 === 57.49999999999999, whereas (115 * 100) / 200 === 57.5 -> 58.
    expect(percent(115, 200)).toBe(58);
    expect(percent(5, 0)).toBe(0);
    expect(percent(5, -2)).toBe(0);

    const readiness = computeReadiness(
      [{ id: 's', fullMarks: 100, passPct: 58, topics: [{ id: 't1' }, { id: 't2' }] }],
      [
        { topicId: 't1', subjectId: 's', attempts: 10, correct: 10 }, // 1.0
        { topicId: 't2', subjectId: 's', attempts: 20, correct: 3 }, // 0.15 -> avg = 0.575
      ],
    );
    expect(readiness.subjects[0]!.pct).toBe(58);
    expect(readiness.subjects[0]!.onTrack).toBe(true);
    expect(readiness.pct).toBe(58);
  });

  it('filters invalid day keys in computeStreak', () => {
    expect(computeStreak(['2026-12-10'], 'not-a-date')).toEqual({
      current: 0,
      longest: 0,
      practisedToday: false,
      atRisk: false,
    });
    expect(computeStreak(['bad', '2026-02-30', '2026-12-10', '2026-12-11'], '2026-12-11')).toEqual({
      current: 2,
      longest: 2,
      practisedToday: true,
      atRisk: false,
    });
  });

  it('matches port-qualified host keys via location.host in headAnalyticsScript', () => {
    const tPort = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const tHost = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const script = headAnalyticsScript({ 'app.example:8443': tPort, 'app.example': tHost });
    const run = (loc: { host?: string; hostname: string }) => {
      const appended: { attrs: Record<string, string> }[] = [];
      const doc = {
        documentElement: { classList: { add: () => {} } },
        createElement: () => {
          const el = { defer: false, src: '', attrs: {} as Record<string, string>, setAttribute: (k: string, v: string) => (el.attrs[k] = v) };
          return el;
        },
        head: { appendChild: (el: { attrs: Record<string, string> }) => appended.push(el) },
      };
      new Function('document', 'location', 'localStorage', script)(doc, loc, { getItem: () => null });
      return appended.map((el) => JSON.parse(el.attrs['data-cf-beacon']!).token);
    };
    expect(run({ host: 'app.example:8443', hostname: 'app.example' })).toEqual([tPort]);
    expect(run({ host: 'app.example:9000', hostname: 'app.example' })).toEqual([tHost]);
    expect(run({ host: 'other.example:8443', hostname: 'other.example' })).toEqual([]);
    expect(run({ host: '__proto__', hostname: 'toString' })).toEqual([]);

    const portOnly = headAnalyticsScript({ 'app.example:8443': tPort });
    const appended: unknown[] = [];
    const doc = {
      documentElement: { classList: { add: () => {} } },
      createElement: () => ({ defer: false, src: '', setAttribute: () => {} }),
      head: { appendChild: (el: unknown) => appended.push(el) },
    };
    new Function('document', 'location', 'localStorage', portOnly)(doc, { host: 'app.example', hostname: 'app.example' }, { getItem: () => null });
    expect(appended).toEqual([]);
  });
});

describe('kru lesson, r2-schema, and print hardening', () => {
  const baseLesson: LessonDoc = {
    id: 'l1',
    version: 1,
    title: 'Title',
    subtitle: 'Subtitle',
    kicker: 'Kicker',
    sections: [
      {
        id: 's1',
        title: 'S1',
        blocks: [
          { type: 'example', label: 'Ex', text: 'Body', gloss: 'Gloss' },
          { type: 'diagram', svg: { wide: SAFE_SVG, phone: SAFE_SVG }, alt: 'diagram' },
        ],
      },
    ],
    quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
  };

  it('validates lesson metadata, optional example strings, diagram SVG safety, and pct math', () => {
    expect(validateLesson(baseLesson)).toEqual([]);
    const errs = validateLesson({
      ...baseLesson,
      version: 0,
      subtitle: '   ',
      kicker: '',
      sections: [
        {
          id: 's1',
          title: 'S1',
          blocks: [
            { type: 'example', label: ' ', text: 'Body', gloss: '' },
            { type: 'diagram', svg: { wide: '<svg><script>x()</script></svg>', phone: SAFE_SVG }, alt: 'bad' },
          ],
        },
      ],
    });
    expect(errs.some((e) => e.includes('version'))).toBe(true);
    expect(errs.some((e) => e.includes('subtitle'))).toBe(true);
    expect(errs.some((e) => e.includes('kicker'))).toBe(true);
    expect(errs.some((e) => e.includes('example label'))).toBe(true);
    expect(errs.some((e) => e.includes('example gloss'))).toBe(true);
    expect(errs.some((e) => e.includes('diagram wide svg'))).toBe(true);

    expect(lessonUnderstanding([{ finishedAt: 1, correct: 115, total: 200 }])).toBe(58);
  });

  it('enforces KRU_TRACK_SLUG_RE, canonical track keys, and optional KeyedQuestion fields', () => {
    expect(KRU_TRACK_SLUG_RE.test('b-major-01')).toBe(true);
    for (const bad of ['../secret', 'a/b', 'Upper', '-lead', 'a_b', '']) {
      expect(KRU_TRACK_SLUG_RE.test(bad), bad).toBe(false);
      expect(() => kruTrackKey(bad), bad).toThrow();
    }

    const manifest: KruR2Manifest = {
      version: '1',
      updatedAt: '2026-12-20T00:00:00Z',
      source: 'test',
      totalQuestions: 1,
      flashcardCount: 0,
      tracks: [{ id: 'a-track-1', key: kruTrackKey('a-track-1'), partId: 'a', subjectId: 'a-analysis', questionCount: 1 }],
      sets: [],
    };
    expect(isKruR2Manifest(manifest)).toBe(true);
    expect(isKruR2Manifest({ ...manifest, tracks: [{ ...manifest.tracks[0]!, id: '../escape', key: 'kru/live/tracks/../escape.json' }] })).toBe(false);
    expect(isKruR2Manifest({ ...manifest, tracks: [{ ...manifest.tracks[0]!, key: kruTrackKey('other-track') }] })).toBe(false);

    const shard: KruR2TrackShard = {
      version: '1',
      trackId: 'a-track-1',
      partId: 'a',
      subjectId: 'a-analysis',
      questions: [
        {
          id: 'q1',
          subjectId: 'a-analysis',
          topicId: 'a-analysis-series',
          prompt: 'Q',
          choices: ['1', '2'],
          answerIndex: 0,
          explanation: 'E',
          table: { header: ['A', 'B'], rows: [['1', '2']] },
          steps: ['s1'],
          calc: ['1+1=2'],
          diagram: { wide: SAFE_SVG, phone: SAFE_SVG },
        },
      ],
    };
    expect(isKruR2TrackShard(shard)).toBe(true);
    expect(isKruR2TrackShard({ ...shard, trackId: '../evil' })).toBe(false);
    expect(isKruR2TrackShard({ ...shard, questions: [{ ...shard.questions[0]!, table: { header: ['A'], rows: [['1', '2']] } }] })).toBe(false);
    expect(isKruR2TrackShard({ ...shard, questions: [{ ...shard.questions[0]!, steps: [123] }] })).toBe(false);
    expect(isKruR2TrackShard({ ...shard, questions: [{ ...shard.questions[0]!, calc: ['ok', 5] }] })).toBe(false);
    expect(
      isKruR2TrackShard({ ...shard, questions: [{ ...shard.questions[0]!, diagram: { wide: '<svg><script/></svg>', phone: SAFE_SVG } }] }),
    ).toBe(false);
  });

  it('sanitizes SVGs and fixes pagination script checks in print.ts', () => {
    const safeLesson: PrintLesson = {
      doc: baseLesson,
      questions: ['q1', 'q2', 'q3', 'q4', 'q5'].map((id) => ({ id, prompt: id, choices: ['a', 'b'], answerIndex: 0 })),
    };
    const safeHtml = renderPrintHtml([safeLesson], { mode: 'color', userName: 'u', assets: PRINT_ASSETS, autoPrint: false });
    expect(safeHtml).toContain(SAFE_SVG);
    expect(safeHtml).toContain('if(main.children.length===1)');
    expect(safeHtml).toContain('used()>avail-reserve+0.5');

    const unsafeLesson: PrintLesson = {
      ...safeLesson,
      doc: {
        ...baseLesson,
        sections: [{ id: 's1', title: 'S1', blocks: [{ type: 'diagram', svg: { wide: '<svg><script>alert(1)</script></svg>', phone: SAFE_SVG }, alt: 'bad' }] }],
      },
    };
    const unsafeHtml = renderPrintHtml([unsafeLesson], { mode: 'color', userName: 'u', assets: PRINT_ASSETS, autoPrint: false });
    expect(unsafeHtml).not.toContain('alert(1)');
    expect(unsafeHtml).toContain('role="img" aria-label="bad"></div>');
  });
});

describe('kru practice, calendar, ink, profile, password-strength, attempt-state', () => {
  it('snaps fullSetPct, guards full set timer fallback, and keeps practiceHistory accurate', () => {
    const mk = (subjectId: string, n: number, right: number) =>
      Array.from({ length: n }, (_, i) => ({ subjectId, correct: i < right }));
    // 57.5 exact (Analysis 23/40 -> 57.5 marks, English 0/10, Teacher 115/200 total when weighted equal via custom marks).
    expect(fullSetPct(KRU_CATALOG, 'a', [...mk('a-analysis', 200, 115)], { 'a-analysis': 200 })).toBe(58);
    // Exact 60% despite FP division noise.
    expect(fullSetPct(KRU_CATALOG, 'a', [...mk('a-analysis', 30, 10), ...mk('a-english', 30, 30), ...mk('a-teacher', 30, 22)])).toBe(60);
    // Below pass line stays below pass line.
    expect(fullSetPct(KRU_CATALOG, 'a', [...mk('a-analysis', 1000, 597)], { 'a-analysis': 100 })).toBe(59);

    expect(attemptPct({ correct: 115, total: 200 })).toBe(58);

    const badFull = { id: 'f', partId: 'a' as const, kind: 'full' as const, number: 1, title: 'F', questionCount: 20, topicIds: [], minutes: 0 };
    expect(timerPlan(badFull)).toEqual({ mode: 'locked', minutes: 30, confirmed: false });
    expect(timeLimitSec(badFull, { timerOn: false })).toBe(1800);
    expect(timerPlan({ ...badFull, minutes: undefined })).toEqual({ mode: 'locked', minutes: 30, confirmed: false });
    expect(timerPlan({ ...badFull, minutes: Number.NaN })).toEqual({ mode: 'locked', minutes: 30, confirmed: false });

    const attempts: KruAttempt[] = [
      { id: '1', kind: 'set', refId: 'removed-set', title: 'Old Set', partId: 'a', startedAt: 10, finishedAt: 20, total: 10, correct: 7, answered: 10, limitSec: null, usedSec: 10 },
      { id: '2', kind: 'set', refId: 'removed-set', title: 'Old Set', partId: 'a', startedAt: 30, finishedAt: null, total: 10, correct: 0, answered: 2, limitSec: null, usedSec: 5 },
      { id: '3', kind: 'set', refId: 'a-english-1', partId: 'a', startedAt: 15, finishedAt: 25, total: 10, correct: 4, answered: 10, limitSec: null, usedSec: 10 },
    ];
    const h = practiceHistory(KRU_CATALOG, attempts, 'a');
    expect(h.passed.map((r) => [r.attemptId, r.title])).toEqual([['1', 'Old Set']]);
    expect(h.inProgress.map((r) => [r.attemptId, r.title])).toEqual([['2', 'Old Set']]);
    expect(h.below.map((r) => r.attemptId)).toEqual(['3']);
  });

  it('caps calendar until spans, clamps 9999 overflow, and matches upcoming cursor to expandMarks', () => {
    expect(parseMarkInput({ day: '2026-12-20', type: 'todo', repeat: 'daily', until: '2031-12-20' }, KRU_CATALOG).ok).toBe(true);
    expect(parseMarkInput({ day: '2026-12-20', type: 'todo', repeat: 'daily', until: '2032-01-01' }, KRU_CATALOG).ok).toBe(false);
    expect(parseMarkInput({ day: '9998-12-01', type: 'todo', repeat: 'daily', until: '9999-01-01' }, KRU_CATALOG).ok).toBe(false);

    const overflow = expandMarks([{ id: 'x', source: 'user', day: '9999-12-28', type: 'todo', repeat: 'daily' }], '9999-12-28', '9999-12-31');
    expect(overflow.map((m) => m.on)).toEqual(['9999-12-28', '9999-12-29', '9999-12-30', '9999-12-31']);

    const marks: CalendarMark[] = [
      { id: 'd1', source: 'user', day: '2026-12-01', type: 'todo', repeat: 'daily', time: '09:00' },
      { id: 'd2', source: 'user', day: '2026-12-01', type: 'apply', repeat: 'daily', time: '09:00' },
      { id: 'w1', source: 'user', day: '2026-12-03', type: 'study', repeat: 'weekly', until: '2027-01-15' },
      { id: 'n1', source: 'user', day: '2026-12-10', type: 'exam', repeat: 'none', time: '08:00' },
      { id: 'd3', source: 'user', day: '2026-12-01', type: 'todo', repeat: 'daily', time: '09:00' },
    ];
    expect(upcoming(marks, '2026-12-08', 12, 60)).toEqual(expandMarks(marks, '2026-12-08', '2027-02-06').slice(0, 12));
    expect(upcoming(marks, '2026-12-08', 0, 60)).toEqual([]);
    expect(upcoming(marks, 'bad-day', 5, 60)).toEqual([]);

    const manyMarks: CalendarMark[] = Array.from({ length: 300 }, (_, i) => ({
      id: `m-${i}`,
      source: 'user',
      day: '2026-12-01',
      type: i % 2 === 0 ? 'study' : 'practice',
      repeat: i % 3 === 0 ? 'daily' : 'weekly',
    }));
    const up = upcoming(manyMarks, '2026-12-10', 10, 365);
    expect(up).toHaveLength(10);
    expect(up.every((m) => m.on === '2026-12-10')).toBe(true);
  });

  it('keeps ink eraser parity with AABB + cache and rejects non-finite w/h in parseInk', () => {
    const corner = { tool: 'pen' as const, color: '#1F2937', size: 2.5, w: 800, points: [[0, 0], [100, 0], [100, 100]] as [number, number][] };
    const far = { tool: 'pen' as const, color: '#1F2937', size: 2.5, w: 800, points: [[500, 500], [600, 600]] as [number, number][] };
    expect(eraseHits([corner, far], [84, 18], 800, 0.5)).toEqual([0]);
    expect(eraseHits([corner, far], [84, 18], 800, 0.5)).toEqual([0]); // hits WeakMap cache
    expect(eraseSweep([corner, far], [70, -10], [90, 40], 800, 1)).toEqual([0]);
    expect(eraseSweep([corner, far], [200, 200], [300, 300], 800, 1)).toEqual([]);
    // Swapping points array invalidates cached rendered line.
    corner.points = [[400, 400], [450, 450]];
    expect(eraseHits([corner], [84, 18], 800, 0.5)).toEqual([]);
    expect(eraseHits([corner], [425, 425], 800, 2)).toEqual([0]);

    const ok = { tool: 'pen', color: '#1F2937', size: 2, w: 800, h: 1200, points: [[1, 2]] };
    expect(parseInk({ v: 1, strokes: [ok] }).strokes).toHaveLength(1);
    expect(
      parseInk({
        v: 1,
        strokes: [
          { ...ok, w: Number.POSITIVE_INFINITY },
          { ...ok, w: Number.NaN },
          { ...ok, h: Number.POSITIVE_INFINITY },
          { ...ok, h: Number.NaN },
          { ...ok, size: Number.POSITIVE_INFINITY },
        ],
      }).strokes,
    ).toEqual([]);
  });

  it('hardens profile username, password-strength, and attempt-state stamps', () => {
    for (const u of ['_admin', 'admin_', '.support.', 'kru__']) {
      expect(usernameError(u), u).toBeTruthy();
    }
    const base = { nickname: 'มายด์', birthday: '2000-02-14', avatar: { id: 'bee', color: '#F6B23E' } };
    expect(parseKruProfile({ ...base, username: null }, '2026-12-13')).toMatchObject({ ok: true });
    expect(parseKruProfile({ ...base, username: '   ' }, '2026-12-13')).toMatchObject({ ok: true });
    const badUser = parseKruProfile({ ...base, username: 123 }, '2026-12-13');
    expect(badUser.ok).toBe(false);
    if (!badUser.ok) expect(badUser.errors.username).toBeTruthy();

    for (const p of ['  password123  ', '        ', 'abababab', '12341234', 'abcabcabc', 'password1234', 'password123!', 'qwerty12', 'qwerty1234', 'admin1234', '12345678a']) {
      expect(isWeakPassword(p), p).toBe(true);
    }

    const stamped = stampChanges(
      { answers: { q1: 0 }, flagged: [], current: 0, at: { 'a:q1': 10 } },
      { answers: { q1: 1, q2: 2 }, flagged: [], current: 0, at: { 'a:q2': 500 } },
      100,
    );
    expect(stamped.at).toEqual({ 'a:q1': 501, 'a:q2': 501 });
    const stampedKeep = stampChanges(
      { answers: { q1: 0, q2: 2 }, flagged: [], current: 0, at: { 'a:q1': 10 } },
      { answers: { q1: 1, q2: 2 }, flagged: [], current: 0, at: { 'a:q2': 500 } },
      100,
    );
    expect(stampedKeep.at).toEqual({ 'a:q1': 501, 'a:q2': 500 });

    const ids = new Set(['q1']);
    expect(parseAttemptStamps({ 'a:q1': MAX_ATTEMPT_STAMP }, ids)).toEqual({ 'a:q1': MAX_ATTEMPT_STAMP });
    expect(parseAttemptStamps({ 'a:q1': MAX_ATTEMPT_STAMP + 1 }, ids)).toBeNull();
    expect(parseAttemptStamps({ 'a:q1': Number.MAX_SAFE_INTEGER }, ids)).toBeNull();
  });
});
