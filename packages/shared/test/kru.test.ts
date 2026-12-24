import { describe, expect, it } from 'vitest';

import {
  AVATAR_COLORS,
  AVATAR_IDS,
  type AnsweredQuestion,
  type CalendarMark,
  DEFAULT_SET_RULES,
  KRU_CATALOG,
  KRU_MARKS_PER_QUESTION,
  KRU_PART_A_FULL_QUESTIONS,
  type KruAttempt,
  type LessonDoc,
  celebration,
  examCountdown,
  expandMarks,
  fullSetPct,
  greeting,
  randomAvatar,
  isNotebookEmpty,
  isSetRules,
  kruAnalysis,
  kruSet,
  latestFullSet,
  lessonOutline,
  lessonUnderstanding,
  lessonsOf,
  monthGrid,
  nextNewSet,
  officialMarks,
  parseKruProfile,
  parseMarkInput,
  parseMinutes,
  partFocus,
  practiceHistory,
  scoreStatus,
  setsOf,
  suggestPlan,
  timeLimitSec,
  timerPlan,
  trialPillText,
  trialStatus,
  upcoming,
  birthdayFromThai,
  validateKruCatalog,
  validateLesson,
} from '../src';

const C = KRU_CATALOG;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
// 2026-12-13 12:00 Bangkok
const NOW = Date.parse('2026-12-13T05:00:00Z');

describe('kru catalog', () => {
  it('is valid', () => {
    expect(validateKruCatalog(C)).toEqual([]);
  });
  it('catches marks that do not add up and stray topics', () => {
    const bad = structuredClone(C);
    bad.parts[0]!.subjects[0]!.fullMarks = 90;
    bad.lessons[0]!.topicIds = ['a-teacher-law'];
    const errs = validateKruCatalog(bad);
    expect(errs.some((e) => e.includes('add up'))).toBe(true);
    expect(errs.some((e) => e.includes('a-teacher-law'))).toBe(true);
  });
  it('lists lessons in Overall order and filters by subject', () => {
    const orders = lessonsOf(C, 'a').map((l) => l.order);
    expect(orders).toEqual(orders.map((_, i) => i + 1));
    expect(lessonsOf(C, 'a', 'a-english').every((l) => l.subjectId === 'a-english')).toBe(true);
    expect(lessonsOf(C, 'a', 'a-english').length).toBeGreaterThanOrEqual(4);
  });
  it('lists the full set first', () => {
    expect(setsOf(C, 'a')[0]!.kind).toBe('full');
  });
  it('puts sets with an order first, then the rest by number, without changing numbers', () => {
    const full = C.sets.find((s) => s.partId === 'a' && s.kind === 'full')!;
    const mk = (id: string, number: number, order?: number) => ({ ...full, id, number, title: `ชุดที่ ${number}`, ...(order !== undefined ? { order } : {}) });
    const cat = { ...C, sets: [mk('f3', 3), mk('f156', 156, 1), mk('f2', 2), mk('f152', 152, 0)] };
    expect(setsOf(cat, 'a').map((s) => s.id)).toEqual(['f152', 'f156', 'f2', 'f3']);
    expect(setsOf(cat, 'a').map((s) => s.number)).toEqual([152, 156, 2, 3]);
  });
});

const lesson: LessonDoc = {
  id: 'x',
  version: 1,
  title: 'Active และ Passive Voice',
  subtitle: 's',
  sections: [
    { id: 's1', title: 'one', blocks: [{ type: 'paragraph', text: 'a' }] },
    { id: 's2', title: 'two', blocks: [{ type: 'table', header: ['a', 'b'], rows: [['1', '2']] }] },
  ],
  quiz: ['q1', 'q2', 'q3', 'q4', 'q5'],
};

describe('lesson format', () => {
  it('accepts a good lesson', () => expect(validateLesson(lesson)).toEqual([]));
  it('needs exactly 5 quiz questions and even table rows', () => {
    const bad = { ...lesson, quiz: ['q1'], sections: [{ id: 's1', title: 't', blocks: [{ type: 'table' as const, header: ['a'], rows: [['1', '2']] }] }] };
    const errs = validateLesson(bad);
    expect(errs.some((e) => e.includes('quiz must have 5'))).toBe(true);
    expect(errs.some((e) => e.includes('table row'))).toBe(true);
  });
  it('outlines sections plus the quiz', () => {
    expect(lessonOutline(lesson).map((s) => s.id)).toEqual(['s1', 's2', 'quiz']);
  });
  it('understanding follows the latest quiz', () => {
    expect(lessonUnderstanding([])).toBeNull();
    expect(lessonUnderstanding([{ finishedAt: 2, correct: 2, total: 5 }, { finishedAt: 1, correct: 5, total: 5 }])).toBe(40);
  });
});

describe('trial', () => {
  const signup = Date.parse('2026-12-06T03:00:00Z'); // 6 Dec, 10:00 Bangkok
  it('counts the trial days with sign-up day included (7 here; the built-in is 30)', () => {
    expect(trialStatus(signup, signup).daysLeft).toBe(30);
    expect(trialStatus(signup, signup, false, 7).daysLeft).toBe(7);
    const s = trialStatus(signup, NOW, false, 7); // 13 Dec: day 8
    expect(s).toMatchObject({ state: 'expired', daysLeft: 0, lastDay: '2026-12-12', hasAccess: false });
    expect(trialStatus(signup, Date.parse('2026-12-12T16:59:00Z'), false, 7).daysLeft).toBe(1); // 23:59 on the 12th Bangkok
    expect(trialPillText(trialStatus(signup, signup + 2 * DAY, false, 7))).toBe('ทดลองฟรี เหลือ 5 วัน');
  });
  it('paid plans always have access and no pill', () => {
    const s = trialStatus(signup, NOW, true);
    expect(s.hasAccess).toBe(true);
    expect(trialPillText(s)).toBeNull();
  });
});

describe('profile', () => {
  it('checks the completed age of a birthday (15 to 90)', () => {
    const p = (birthday: string) => parseKruProfile({ nickname: 'มายด์', birthday, avatar: { id: 'bee', color: '#F6B23E' } }, '2026-12-13');
    expect(p('2011-12-13').ok).toBe(true); // 15 today
    expect(p('2011-12-14').ok).toBe(false); // 15 tomorrow: still 14
    expect(p('1935-12-14').ok).toBe(true); // 90 now, 91 tomorrow
    expect(p('1935-12-13').ok).toBe(false); // 91 today
  });
    it('converts a พ.ศ. birthday', () => {
    expect(birthdayFromThai(14, 2, 2543)).toBe('2000-02-14');
    expect(birthdayFromThai(30, 2, 2543)).toBeNull();
  });
  it('cleans and checks a profile', () => {
    const r = parseKruProfile({ nickname: '  มายด์ ', birthday: '2000-02-14', avatar: { id: 'bee', color: '#F6B23E' }, notebook: { affirmation: ' ฉันทำได้ ' } }, '2026-12-13');
    expect(r.ok && r.profile).toMatchObject({ nickname: 'มายด์', notebook: { goal: '', affirmation: 'ฉันทำได้' } });
    const bad = parseKruProfile({ nickname: '', birthday: '2020-01-01', avatar: { id: 'dragon', color: '#000' } }, '2026-12-13');
    expect(bad.ok ? {} : Object.keys(bad.errors).sort()).toEqual(['avatar', 'birthday', 'nickname']);
  });
  it('accepts the 18 picked avatars and the old placeholder ids', () => {
    const ok = (id: string) => parseKruProfile({ nickname: 'มายด์', birthday: '2000-02-14', avatar: { id, color: '#F6B23E' } }, '2026-12-13').ok;
    expect(AVATAR_IDS).toHaveLength(18);
    for (const id of [...AVATAR_IDS, 'owl', 'fox']) expect(ok(id)).toBe(true);
    expect(ok('bee-wave')).toBe(false);
  });
  it('gives a new learner a random avatar and colour from the sets', () => {
    expect(randomAvatar(() => 0)).toEqual({ id: AVATAR_IDS[0], color: AVATAR_COLORS[0] });
    expect(randomAvatar(() => 0.9999)).toEqual({ id: AVATAR_IDS[17], color: AVATAR_COLORS[AVATAR_COLORS.length - 1] });
    const a = randomAvatar();
    expect(AVATAR_IDS).toContain(a.id);
    expect(AVATAR_COLORS).toContain(a.color);
  });
  it('greets with the affirmation when there is one', () => {
    expect(greeting({ nickname: 'มายด์', notebook: { goal: '', why: '', affirmation: 'ฉันทำได้' } })).toEqual({ hello: 'สวัสดี มายด์', affirmation: 'ฉันทำได้' });
    expect(isNotebookEmpty({ goal: ' ', why: '', affirmation: '' })).toBe(true);
  });
});

const ans = (subjectId: string, topicId: string, right: number, wrong: number, at = NOW - HOUR): AnsweredQuestion[] => {
  const partId = subjectId.startsWith('a-') ? 'a' : 'b';
  return [
    ...Array.from({ length: right }, () => ({ partId, subjectId, topicId, correct: true, at }) as AnsweredQuestion),
    ...Array.from({ length: wrong }, () => ({ partId, subjectId, topicId, correct: false, at }) as AnsweredQuestion),
  ];
};

describe('analysis', () => {
  it('labels scores against the pass line', () => {
    expect([null, 70, 62, 57, 40].map((p) => scoreStatus(p, 60))).toEqual(['not-started', 'pass', 'just-pass', 'near', 'focus']);
  });
  it('weights subjects by marks and picks the weakest part', () => {
    const a = kruAnalysis(C, [...ans('a-analysis', 'a-analysis-series', 8, 2), ...ans('a-english', 'a-english-reading', 4, 6)], NOW);
    const partA = a.parts.find((p) => p.partId === 'a')!;
    // (80 * 100 + 40 * 50) / 150 = 66.7
    expect(partA.pct).toBe(67);
    expect(partA.status).toBe('pass');
    expect(a.overall).toMatchObject({ pct: 67, partIds: ['a'] });
    expect(a.focusPartId).toBe('a');
    expect(a.focus.map((f) => f.label)).toEqual(['ภาค ก. · ภาษาอังกฤษ', 'ภาค ก. · ความสามารถในการคิดวิเคราะห์', 'ภาค ข. · ยังไม่ได้เริ่ม']);
    expect(partFocus(partA)[0]).toMatchObject({ label: 'ภาษาอังกฤษ · Reading', pct: 40 });
    expect(a.windowDays).toBe(7);
  });
  it('weights unrounded shares, so a score just under the line never shows as passed', () => {
    // 17/30, 17/30, 20/30 weighted 100/50/50 = 59.17%: rounding each subject first gave 60%.
    const a = kruAnalysis(C, [...ans('a-analysis', 'a-analysis-series', 17, 13), ...ans('a-english', 'a-english-reading', 17, 13), ...ans('a-teacher', 'a-teacher-law', 20, 10)], NOW);
    expect(a.parts[0]).toMatchObject({ pct: 59, status: 'near' });
    expect(a.overall.pct).toBe(59);
  });
  it('classifies the exact score: 59.6% is below the line (shown as 59), exactly 60% passes', () => {
    const below = kruAnalysis(C, ans('a-english', 'a-english-grammar', 149, 101), NOW);
    expect(below.parts[0]!.subjects.find((x) => x.subjectId === 'a-english')).toMatchObject({ pct: 59, status: 'near', gap: 1 });
    const at = kruAnalysis(C, ans('a-english', 'a-english-grammar', 150, 100), NOW);
    expect(at.parts[0]!.subjects.find((x) => x.subjectId === 'a-english')).toMatchObject({ pct: 60, status: 'just-pass', gap: 0 });
  });
  it('treats an exact weighted 60% as passing despite floating-point error', () => {
    // Analysis 10/30, English 30/30, Good teacher 22/30 weighted 100/50/50 = exactly 60%
    // (computed as 59.99999999999999 before snapping).
    const a = kruAnalysis(C, [...ans('a-analysis', 'a-analysis-series', 10, 20), ...ans('a-english', 'a-english-reading', 30, 0), ...ans('a-teacher', 'a-teacher-law', 22, 8)], NOW);
    expect(a.parts[0]).toMatchObject({ pct: 60, status: 'just-pass', gap: 0 });
  });
  it('falls back to all answers when the window is empty', () => {
    const a = kruAnalysis(C, ans('a-english', 'a-english-grammar', 1, 1, NOW - 30 * DAY), NOW);
    expect(a.windowDays).toBeNull();
    expect(a.parts[0]!.pct).toBe(50);
  });
  it('is empty before any answer', () => {
    const a = kruAnalysis(C, [], NOW);
    expect(a.focusPartId).toBeNull();
    expect(a.overall.pct).toBeNull();
  });
});

const attempt = (o: Partial<KruAttempt>): KruAttempt => ({
  id: 'x',
  kind: 'set',
  refId: 'a-english-1',
  partId: 'a',
  startedAt: NOW - HOUR,
  finishedAt: NOW,
  total: 10,
  correct: 7,
  answered: 10,
  limitSec: 900,
  usedSec: 600,
  ...o,
});

describe('practice', () => {
  const sub = kruSet(C, 'a-english-1')!;
  const full = kruSet(C, 'a-full-1')!;
  it('suggests 1.5 minutes a question and locks the full set', () => {
    expect(timerPlan(sub)).toEqual({ mode: 'adjustable', suggestedMinutes: 15 });
    expect(timerPlan(full)).toEqual({ mode: 'locked', minutes: 300, confirmed: false });
    expect(timeLimitSec(sub, { timerOn: true })).toBe(900);
    expect(timeLimitSec(sub, { timerOn: true, minutes: 20 })).toBe(1200);
    expect(timeLimitSec(sub, { timerOn: false, minutes: 20 })).toBeNull();
    expect(timeLimitSec(full, { timerOn: false, minutes: 5 })).toBe(300 * 60);
  });
  it('runs the full set as three sittings (150/90/60) over 100 questions at 2 marks', () => {
    expect(full.sittings?.map((x) => [x.subjectId, x.questions, x.minutes])).toEqual([
      ['a-analysis', 50, 150],
      ['a-english', 25, 90],
      ['a-teacher', 25, 60],
    ]);
    expect(full.sittings?.reduce((n, x) => n + x.minutes, 0)).toBe(full.minutes);
    expect(KRU_PART_A_FULL_QUESTIONS * KRU_MARKS_PER_QUESTION).toBe(C.parts[0]!.fullMarks);
    expect(DEFAULT_SET_RULES.perSubject).toEqual({ 'a-analysis': 50, 'a-english': 25, 'a-teacher': 25 });
    expect(Object.values(DEFAULT_SET_RULES.sittingMinutes!).reduce((a, b) => a + b, 0)).toBe(DEFAULT_SET_RULES.minutes);
    expect(isSetRules(DEFAULT_SET_RULES)).toBe(true);
  });
  it('scores the full set like the real exam: 2 marks a question, pass at 60% of 200 (120)', () => {
    const mk = (id: string, n: number, right: number) => Array.from({ length: n }, (_, i) => ({ subjectId: id, correct: i < right }));
    // 30/50 + 15/25 + 15/25 = 60 right of 100 = 120 of 200 marks = exactly the pass line
    expect(fullSetPct(C, 'a', [...mk('a-analysis', 50, 30), ...mk('a-english', 25, 15), ...mk('a-teacher', 25, 15)])).toBe(60);
    expect(fullSetPct(C, 'a', [...mk('a-analysis', 50, 29), ...mk('a-english', 25, 15), ...mk('a-teacher', 25, 15)])).toBe(59);
  });
  it('parses typed minutes', () => {
    expect(['15', ' 7 ', '0', '301', '1.5', 'abc'].map(parseMinutes)).toEqual([15, 7, null, null, null, null]);
  });
  it('builds history per set', () => {
    const list = [
      attempt({ id: '1', refId: 'a-english-1', correct: 5, finishedAt: NOW - 2 * DAY }),
      attempt({ id: '2', refId: 'a-english-1', correct: 8, finishedAt: NOW - DAY }),
      attempt({ id: '3', refId: 'a-analysis-1', correct: 4 }),
      attempt({ id: '4', refId: 'a-teacher-1', finishedAt: null, startedAt: NOW }),
      attempt({ id: '5', refId: 'a-en-grammar', kind: 'quiz' }),
    ];
    const h = practiceHistory(C, list, 'a');
    expect(h.passed.map((r) => r.attemptId)).toEqual(['2']);
    expect(h.below.map((r) => r.attemptId)).toEqual(['3']);
    expect(h.inProgress.map((r) => r.attemptId)).toEqual(['4']);
    expect(nextNewSet(setsOf(C, 'a'), list)?.id).toBe('a-full-1');
    expect(latestFullSet(C, [...list, attempt({ id: '6', refId: 'a-full-1', total: 30, correct: 20 })], 'a')?.id).toBe('6');
  });
  it('celebrates a pass with badges, not a fail', () => {
    expect(celebration(attempt({ correct: 5 }), [], sub, 60)).toBeNull();
    expect(celebration(attempt({}), [], sub, 60)).toEqual({ badges: ['first-pass', 'all-answered', 'faster'], pct: 70 });
    expect(celebration(attempt({ answered: 9, usedSec: 1000 }), [attempt({ id: 'old' })], sub, 60)?.badges).toEqual([]);
  });
});

describe('calendar', () => {
  it('checks the popup fields by type', () => {
    expect(parseMarkInput({ day: '2026-12-20', type: 'study', lessonId: 'a-en-grammar', time: '19:30', repeat: 'weekly' }, C)).toEqual({
      ok: true,
      mark: { day: '2026-12-20', type: 'study', lessonId: 'a-en-grammar', time: '19:30', repeat: 'weekly' },
    });
    const bad = parseMarkInput({ day: '2026-02-30', type: 'practice', setId: 'nope', time: '25:00', repeat: 'hourly' }, C);
    expect(bad.ok ? [] : Object.keys(bad.errors).sort()).toEqual(['day', 'repeat', 'setId', 'time']);
    expect(parseMarkInput({ day: '2026-12-20', type: 'todo', note: '  ซื้อ  ดินสอ ' }, C)).toMatchObject({ ok: true, mark: { note: 'ซื้อ ดินสอ' } });
  });
  it('expands repeats inside a range', () => {
    const marks: CalendarMark[] = [
      { id: 'w', source: 'user', day: '2026-12-01', type: 'study', repeat: 'weekly' },
      { id: 'd', source: 'user', day: '2026-12-14', type: 'todo', repeat: 'daily', until: '2026-12-15', time: '08:00' },
      { id: 'o', source: 'user', day: '2026-12-14', type: 'exam', repeat: 'none' },
    ];
    const out = expandMarks(marks, '2026-12-10', '2026-12-20');
    expect(out.map((m) => `${m.id}@${m.on}`)).toEqual(['d@2026-12-14', 'o@2026-12-14', 'd@2026-12-15', 'w@2026-12-15']);
  });
  it('builds a Sunday-first month grid', () => {
    const g = monthGrid(2026, 12); // 1 Dec 2026 is a Tuesday
    expect(g[0]).toEqual([null, null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    expect(g.flat().filter(Boolean)).toHaveLength(31);
  });
  it('counts down to the next exam and lists what is coming', () => {
    const marks = officialMarks();
    expect(examCountdown(marks, '2026-12-13')).toMatchObject({ day: '2027-01-24', days: 42 });
    expect(upcoming(marks, '2027-01-10', 3).map((m) => m.on)).toEqual(['2027-01-10', '2027-01-11', '2027-01-24']);
  });
  it('suggests a plan from ready lessons and sets', () => {
    const plan = suggestPlan(C, ['a'], '2026-12-13', '2027-01-24', { maxDays: 14 });
    const study = plan.filter((m) => m.type === 'study');
    const ready = lessonsOf(C, 'a').filter((l) => l.ready).map((l) => l.id);
    // Ready lessons in study order; the 14-day window may cut the tail.
    expect(study.length).toBeGreaterThanOrEqual(14);
    expect(study.map((m) => m.lessonId)).toEqual(ready.slice(0, study.length));
    expect(plan.find((m) => m.day === '2026-12-19' && m.setId)?.setId).toBe('a-full-1');
    expect(new Set(plan.map((m) => m.id)).size).toBe(plan.length);
    expect(plan.every((m) => m.source === 'plan' && m.day < '2026-12-27')).toBe(true);
    expect(suggestPlan(C, ['a'], '2027-01-24', '2027-01-24')).toEqual([]);
  });
});

describe('full set score', () => {
  it('weights subjects by their marks', async () => {
    const { fullSetPct, attemptPct, KRU_CATALOG } = await import('../src/kru');
    const ans = (subjectId: string, right: number, of: number) =>
      Array.from({ length: of }, (_, i) => ({ subjectId, correct: i < right }));
    // Analysis 0/10 (100 marks), English 10/10 (50), Good teacher 10/10 (50): 100 of 200.
    expect(fullSetPct(KRU_CATALOG, 'a', [...ans('a-analysis', 0, 10), ...ans('a-english', 10, 10), ...ans('a-teacher', 10, 10)])).toBe(50);
    expect(fullSetPct(KRU_CATALOG, 'a', [...ans('a-analysis', 10, 10), ...ans('a-english', 0, 10), ...ans('a-teacher', 0, 10)])).toBe(50);
    expect(fullSetPct(KRU_CATALOG, 'a', [])).toBe(0);
    // Marks kept at the attempt's start win over the catalog's.
    const kept = { 'a-analysis': 50, 'a-english': 100, 'a-teacher': 50 };
    expect(fullSetPct(KRU_CATALOG, 'a', [...ans('a-analysis', 0, 10), ...ans('a-english', 10, 10), ...ans('a-teacher', 10, 10)], kept)).toBe(75);
    expect(attemptPct({ correct: 20, total: 30, pct: 50 })).toBe(50);
    expect(attemptPct({ correct: 20, total: 30 })).toBe(67);
  });
});
