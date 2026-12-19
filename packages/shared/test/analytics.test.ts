import { describe, expect, it } from 'vitest';

import {
  ANALYTICS_EVENTS,
  ANALYTICS_ID_PATTERN,
  type AnalyticsPropKind,
  CONSENT_KEY,
  CONSENT_VERSION,
  WEB_ANALYTICS_BEACON_SRC,
  cleanProps,
  headAnalyticsScript,
  isSafeValue,
  makeConsent,
  parseConsent,
} from '../src/analytics';

const KINDS: readonly AnalyticsPropKind[] = ['id', 'count', 'pct', 'flag'];

describe('event catalog', () => {
  it('has the events the product asked for, in snake_case', () => {
    expect(Object.keys(ANALYTICS_EVENTS).sort()).toEqual(
      [
        'onboarding_step',
        'onboarding_done',
        'placement_done',
        'lesson_start',
        'lesson_done',
        'mock_start',
        'mock_submit',
        'results_share',
        'ranking_view',
        'google_link_start',
        'google_link_done',
        'report_question',
      ].sort(),
    );
    for (const [event, props] of Object.entries(ANALYTICS_EVENTS)) {
      expect(event).toMatch(/^[a-z]+(_[a-z]+)*$/);
      for (const [prop, kind] of Object.entries(props)) {
        expect(prop, event).toMatch(/^[a-z]+(_[a-z]+)*$/);
        expect(KINDS, `${event}.${prop}`).toContain(kind);
      }
    }
  });

  it('declares no property for personal data, free text or answers', () => {
    const banned = /email|name|mail|phone|user|ip|note|text|prompt|choice|answer|explanation|key|correct_index/;
    for (const [event, props] of Object.entries(ANALYTICS_EVENTS)) {
      for (const prop of Object.keys(props)) {
        // Counts over a whole set (like the score), not which choice was picked or right.
        if (prop === 'correct' || prop === 'answered') {
          expect((props as Record<string, AnalyticsPropKind>)[prop], event).toBe('count');
          continue;
        }
        expect(prop, `${event}.${prop}`).not.toMatch(banned);
      }
    }
  });

  it('asks for the documented properties: score and unit on lessons, score on mocks, kind on shares', () => {
    expect(ANALYTICS_EVENTS.lesson_done).toMatchObject({ unit: 'id', score: 'pct' });
    expect(ANALYTICS_EVENTS.lesson_start).toMatchObject({ unit: 'id' });
    expect(ANALYTICS_EVENTS.mock_submit).toMatchObject({ score: 'pct' });
    expect(ANALYTICS_EVENTS.placement_done).toMatchObject({ score: 'pct' });
  });
});

describe('cleanProps: only declared, safe values reach PostHog', () => {
  it('keeps declared IDs, counts, percentages and flags', () => {
    const lesson = { kind: 'lesson', unit: 'ana-u1', score: 80, correct: 4, total: 5, duration_sec: 95 };
    expect(cleanProps('lesson_done', lesson)).toEqual({ props: lesson, dropped: [] });
    expect(cleanProps('report_question', { question: 'ana-003', reason: 'wrong-answer' }).dropped).toEqual([]);
    expect(cleanProps('onboarding_done', { exam: 'ocsc-a-bachelor', start_mode: 'placement', daily_goal: 20, has_exam_date: true }).dropped).toEqual([]);
  });

  it('drops personal data: emails, names, Thai or spaced text', () => {
    const { props, dropped } = cleanProps('report_question', {
      question: 'learner@example.com',
      reason: 'นาย ทดสอบ',
    });
    expect(props).toEqual({});
    expect(dropped.sort()).toEqual(['question', 'reason']);
    expect(cleanProps('results_share', { kind: 'mock', outcome: 'Jane Doe' }).props).toEqual({ kind: 'mock' });
    expect(cleanProps('results_share', { kind: 'temp-x@guest.beeready.invalid', outcome: 'copied' }).props).toEqual({ outcome: 'copied' });
  });

  it('drops undeclared properties, such as a question text, the chosen answer or the explanation', () => {
    const { props, dropped } = cleanProps('lesson_done', {
      unit: 'ana-u1',
      score: 100,
      email: 'a@b.co',
      name: 'ผู้เยี่ยมชม',
      choice: 2,
      answerIndex: 1,
      explanation: 'เพราะว่า',
      prompt: 'ข้อใดถูกต้อง',
      note: 'free text',
    });
    expect(props).toEqual({ unit: 'ana-u1', score: 100 });
    expect(dropped.sort()).toEqual(['answerIndex', 'choice', 'email', 'explanation', 'name', 'note', 'prompt']);
  });

  it('drops values of the wrong kind or out of range', () => {
    expect(cleanProps('lesson_done', { score: 101, total: -1, correct: 1.5, duration_sec: Number.NaN, unit: 7 }).props).toEqual({});
    expect(cleanProps('mock_submit', { passed: 'yes', score: '80' }).props).toEqual({});
    expect(cleanProps('onboarding_step', { step: 'x'.repeat(65), index: 2 }).props).toEqual({ index: 2 });
  });

  it('drops everything for an unknown event', () => {
    expect(cleanProps('not_an_event', { unit: 'ana-u1' })).toEqual({ props: {}, dropped: ['unit'] });
    expect(cleanProps('ranking_view', undefined)).toEqual({ props: {}, dropped: [] });
  });

  it('IDs are ASCII identifiers only', () => {
    for (const ok of ['ana-u1', 'mock-1', 'm1-09', 'wrong-answer', 'ocsc-a-bachelor', 'a', 'drill']) expect(ANALYTICS_ID_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ['', ' ana', 'a b', 'a@b', 'ข้อ', '-x', 'x/y', 'x\n']) expect(ANALYTICS_ID_PATTERN.test(bad), bad).toBe(false);
    expect(isSafeValue('pct', 0)).toBe(true);
    expect(isSafeValue('count', 100_001)).toBe(false);
    expect(isSafeValue('flag', 0)).toBe(false);
  });
});

describe('consent record', () => {
  it('round-trips a choice', () => {
    expect(parseConsent(JSON.stringify(makeConsent('all', 123)))).toEqual({ v: CONSENT_VERSION, choice: 'all', at: 123 });
    expect(parseConsent(JSON.stringify(makeConsent('essential', 5)))).toEqual({ v: CONSENT_VERSION, choice: 'essential', at: 5 });
  });

  it('treats a missing, broken or older record as no choice (the banner asks again)', () => {
    for (const raw of [null, undefined, '', '{', 'null', '"all"', '{"v":0,"choice":"all","at":1}', '{"v":1,"choice":"yes","at":1}']) {
      expect(parseConsent(raw), String(raw)).toBeNull();
    }
    expect(parseConsent('{"v":1,"choice":"all"}')).toEqual({ v: 1, choice: 'all', at: 0 });
  });
});

/** Runs the head script against a fake page and returns what it did. */
function runHeadScript(script: string, host: string, stored: string | null) {
  const classes = new Set<string>();
  const appended: { tag: string; defer: boolean; src: string; attrs: Record<string, string> }[] = [];
  const document = {
    documentElement: { classList: { add: (c: string) => classes.add(c) } },
    createElement: (tag: string) => {
      const el = { tag, defer: false, src: '', attrs: {} as Record<string, string>, setAttribute: (k: string, v: string) => (el.attrs[k] = v) };
      return el;
    },
    head: { appendChild: (el: (typeof appended)[number]) => appended.push(el) },
  };
  const localStorage = { getItem: (k: string) => (k === CONSENT_KEY ? stored : null) };
  new Function('document', 'location', 'localStorage', script)(document, { hostname: host }, localStorage);
  return { classes, appended };
}

describe('head script: consent class and the Web Analytics beacon', () => {
  const TOKEN = '0123456789abcdef0123456789abcdef';
  const script = headAnalyticsScript({ 'beeready-dev.myinternal.workers.dev': TOKEN, 'beeready-staging.myinternal.workers.dev': '' });

  it('adds the cookieless beacon only on a host with a site token', () => {
    const dev = runHeadScript(script, 'beeready-dev.myinternal.workers.dev', null);
    expect(dev.appended).toHaveLength(1);
    expect(dev.appended[0]).toMatchObject({ tag: 'script', defer: true, src: WEB_ANALYTICS_BEACON_SRC });
    expect(JSON.parse(dev.appended[0]!.attrs['data-cf-beacon']!)).toEqual({ token: TOKEN, spa: true });

    expect(runHeadScript(script, 'beeready-staging.myinternal.workers.dev', null).appended).toEqual([]);
    expect(runHeadScript(script, 'localhost', null).appended).toEqual([]);
    expect(runHeadScript(headAnalyticsScript({}), 'beeready-dev.myinternal.workers.dev', null).appended).toEqual([]);
  });

  it('the beacon does not depend on consent (it sets no cookie)', () => {
    for (const stored of [null, JSON.stringify(makeConsent('essential', 1)), JSON.stringify(makeConsent('all', 1))]) {
      expect(runHeadScript(script, 'beeready-dev.myinternal.workers.dev', stored).appended).toHaveLength(1);
    }
  });

  it('marks <html> when a choice is stored, exactly when parseConsent accepts it', () => {
    const records = [
      null,
      'garbage',
      JSON.stringify(makeConsent('all', 1)),
      JSON.stringify(makeConsent('essential', 1)),
      '{"v":0,"choice":"all","at":1}',
      '{"v":1,"choice":"maybe","at":1}',
      '{"v":1,"choice":"essential"}',
    ];
    for (const stored of records) {
      const { classes } = runHeadScript(script, 'localhost', stored);
      expect(classes.has('bee-consent-set'), String(stored)).toBe(parseConsent(stored) !== null);
    }
  });

  it('ignores tokens and hosts that could break out of the script', () => {
    const evil = headAnalyticsScript({ 'x.example': '</script><script>alert(1)</script>', 'y.example"': TOKEN });
    expect(evil).not.toContain('</script>');
    expect(evil).not.toContain('alert');
    expect(evil).not.toContain('y.example');
  });
});
