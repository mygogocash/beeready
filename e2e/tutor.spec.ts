import { type Page, expect, test } from '@playwright/test';

/**
 * The AI tutor buttons ("อธิบายเพิ่ม" / "ยกตัวอย่าง") as a learner uses them, at 360x800 and 820x1180.
 * Claude is never called: /api/features is told the tutor is on and /api/tutor is answered here.
 * The API itself (403 before the answer is shown, the shared cache, single generation, limits) is
 * covered by apps/worker/test/tutor.test.ts.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.waitForTimeout(400); // let the sheets' fade finish
  await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

const TEXT: Record<string, string> = {
  explain: [
    'ข้อนี้ทดสอบการหา **ความสัมพันธ์** ของตัวเลขที่อยู่ติดกัน',
    '',
    '1. ดูผลต่างของแต่ละคู่ก่อน',
    '2. ถ้าผลต่างไม่คงที่ ให้ลองดูว่าเพิ่มเป็นกี่เท่า',
    '3. ใช้แบบรูปเดียวกันหาตัวถัดไป',
    '',
    'เคล็ดลับ: เจออนุกรมให้หาผลต่างก่อนเสมอ',
  ].join('\n'),
  example: [
    'โจทย์ตัวอย่าง: 3, 6, 12, 24, ?',
    'ก. 30',
    'ข. 36',
    'ค. 48',
    'ง. 50',
    '',
    '1. แต่ละตัวคูณ 2',
    '2. 24 × 2 = 48',
    '',
    'คำตอบ: ค. 48',
  ].join('\n'),
};

interface TutorMock {
  asked: { questionId: string; kind: string }[];
  /** While true, /api/tutor fails as a request does with no network. */
  offline: boolean;
  /** Error responses for the next /api/tutor requests, in order (then the text again). */
  errors: { status: number; json: object }[];
  /** Optional delay in ms before fulfilling (defaults to 0 ms). */
  delayMs: number;
  /** When set, the next /api/tutor request waits until this promise resolves. */
  holdNext?: Promise<void>;
}

/** Turns the tutor on (in /api/features) and answers /api/tutor with 0 ms default delay. */
async function mockTutor(page: Page, enabled = true, delayMs = 0): Promise<TutorMock> {
  const mock: TutorMock = { asked: [], offline: false, errors: [], delayMs };
  await page.route('**/api/features', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), tutor: enabled } });
  });
  await page.route('**/api/tutor', async (route) => {
    if (mock.offline) return route.abort('internetdisconnected');
    const body = route.request().postDataJSON() as { questionId: string; kind: string };
    mock.asked.push(body);
    const error = mock.errors.shift();
    if (error) return route.fulfill({ status: error.status, json: error.json });
    if (mock.holdNext) {
      const gate = mock.holdNext;
      mock.holdNext = undefined;
      await gate;
    } else if (mock.delayMs > 0) {
      await new Promise((r) => setTimeout(r, mock.delayMs));
    }
    await route.fulfill({ json: { questionId: body.questionId, kind: body.kind, text: TEXT[body.kind] } });
  });
  return mock;
}

/** A new guest through onboarding (scratch start), ending on home. */
async function onboard(page: Page) {
  await page.goto('/?app=gp');
  await expect(page).toHaveURL(/\/welcome$/);
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  const d = new Date(Date.now() + 7 * 3600_000 + 100 * 86_400_000).toISOString().slice(0, 10);
  await id(page, 'date-input').fill(d);
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);
}

/** Picks a choice and checks it (a real /api/check), leaving the feedback panel open. */
async function answer(page: Page, choice = 0) {
  await id(page, `choice-${choice}`).click();
  await id(page, 'check-button').click();
  await expect(id(page, 'feedback-sheet')).toBeVisible();
}

test('AI tutor: answer, tap อธิบายเพิ่ม and ยกตัวอย่าง, report, offline retry, lesson review', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const mock = await mockTutor(page);
  await onboard(page);
  await id(page, 'unit-start').first().click();
  await expect(page).toHaveURL(/\/lesson\?unit=/);

  // Before checking there are no tutor buttons; after the check they sit in the feedback panel.
  await expect(id(page, 'tutor-explain')).toHaveCount(0);
  await answer(page);
  await expect(id(page, 'tutor-explain')).toBeVisible();
  await expect(id(page, 'tutor-example')).toBeVisible();
  await expect(id(page, 'continue-button')).toBeVisible();
  await shot(page, '10-tutor-buttons');

  // อธิบายเพิ่ม: hold the first response so the spinner is guaranteed visible, then release it.
  let releaseSpinner!: () => void;
  mock.holdNext = new Promise<void>((r) => {
    releaseSpinner = r;
  });
  await id(page, 'tutor-explain').click();
  await expect(id(page, 'tutor-sheet')).toBeVisible();
  await expect(id(page, 'tutor-loading')).toBeVisible();
  await shot(page, '11-tutor-loading');
  releaseSpinner();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ: เจออนุกรมให้หาผลต่างก่อนเสมอ');
  await expect(id(page, 'tutor-text')).toContainText('ดูผลต่างของแต่ละคู่ก่อน');
  await expect(id(page, 'tutor-disclaimer')).toHaveText('คำอธิบายโดย AI อาจมีข้อผิดพลาด');
  await expect(id(page, 'tutor-report')).toBeVisible();
  await shot(page, '12-tutor-text');
  expect(mock.asked).toHaveLength(1);
  expect(mock.asked[0]!.kind).toBe('explain');
  const questionId = mock.asked[0]!.questionId;
  expect(questionId).toMatch(/^[a-z]+-\d{3}$/);

  // While the sheet is open, Enter (focus on its text, not a button) does not move the lesson on.
  await id(page, 'tutor-text').click();
  await page.keyboard.press('Enter');
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(id(page, 'tutor-sheet')).toBeVisible();
  await expect(page.getByText('ข้อ 1/5')).toBeVisible();

  // รายงาน: the existing report flow, with the reason "ai-tutor" and the kind.
  await id(page, 'tutor-report').click();
  await expect(id(page, 'report-sheet')).toBeVisible();
  await expect(id(page, 'report-tutor')).toBeVisible();
  await shot(page, '13-tutor-report');
  const reportSent = page.waitForRequest((r) => r.url().endsWith('/api/reports') && r.method() === 'POST');
  await id(page, 'report-send').click();
  expect((await reportSent).postDataJSON()).toMatchObject({ questionId, reason: 'ai-tutor', tutorKind: 'explain' });
  await expect(id(page, 'report-close')).toBeVisible();
  await id(page, 'report-close').click();
  await expect(id(page, 'feedback-sheet')).toBeVisible();

  // Reopening the same text costs no request. ยกตัวอย่าง keeps the example's lines.
  await id(page, 'tutor-explain').click();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ');
  await id(page, 'tutor-close').click();
  await id(page, 'tutor-example').click();
  await expect(id(page, 'tutor-text')).toContainText('คำตอบ: ค. 48');
  await shot(page, '14-tutor-example');
  await id(page, 'tutor-close').click();
  expect(mock.asked.map((a) => a.kind)).toEqual(['explain', 'example']);

  // Offline: a retry message, then the text once the network is back.
  await id(page, 'continue-button').click();
  await answer(page, 1);
  mock.offline = true;
  await id(page, 'tutor-explain').click();
  await expect(id(page, 'tutor-error')).toContainText('ยังไม่ได้เชื่อมต่ออินเทอร์เน็ต');
  await shot(page, '15-tutor-offline');
  mock.offline = false;
  await id(page, 'tutor-retry').click();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ');
  await id(page, 'tutor-close').click();

  // Finish the lesson; the review of wrong answers offers the tutor too.
  for (let i = 0; i < 20; i++) {
    if (await id(page, 'lesson-summary').isVisible()) break;
    if (!(await id(page, 'feedback-sheet').isVisible())) await answer(page, 3);
    await id(page, 'continue-button').click();
  }
  await expect(id(page, 'lesson-summary')).toBeVisible();
  // Choices 0, 1 and then 3 leave at least one wrong answer (the first question's key is not ก).
  await id(page, 'summary-review').click();
  const list = id(page, 'summary-review-list');
  await expect(list.getByText('อธิบายเพิ่ม').first()).toBeVisible();
  await list.getByText('ยกตัวอย่าง').first().click();
  await expect(id(page, 'tutor-text')).toContainText('คำตอบ: ค. 48');
  await shot(page, '16-summary-review-tutor');
  await id(page, 'tutor-close').click();
  expect(errors, errors.join('\n')).toEqual([]);
});

test('AI tutor in the mock exam answer review', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const mock = await mockTutor(page);
  await onboard(page);
  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await id(page, 'exam-start').click();
  await id(page, 'choice-0').click();
  await id(page, 'exam-submit').click();
  await id(page, 'submit-confirm').click();
  await expect(page).toHaveURL(/\/results\?id=/);
  await expect(id(page, 'results-review')).toBeVisible();

  await id(page, 'review-1').getByRole('button').first().click();
  await expect(id(page, 'review-1-tutor-explain')).toBeVisible();
  await id(page, 'review-1-tutor-explain').scrollIntoViewIfNeeded();
  await shot(page, '17-results-review-tutor');
  await id(page, 'review-1-tutor-explain').click();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ');
  await shot(page, '18-results-review-tutor-text');
  expect(mock.asked).toEqual([{ questionId: 'm1-01', kind: 'explain' }]);
  await id(page, 'tutor-close').click();

  // If the server has no record of this set (403), there is no re-check for a mock question and a
  // retry cannot help: the sheet says what unlocks the text and offers no retry button.
  mock.errors.push({ status: 403, json: { error: 'answer_not_checked' } });
  await id(page, 'review-2').getByRole('button').first().click();
  await id(page, 'review-2-tutor-explain').click();
  await expect(id(page, 'tutor-error')).toContainText('ส่งข้อสอบชุดที่มีข้อนี้');
  await expect(id(page, 'tutor-retry')).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('AI tutor: a lost session and a forgotten check recover by themselves; a late report stays in its own sheet', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const mock = await mockTutor(page);
  await onboard(page);
  await id(page, 'unit-start').first().click();
  await answer(page, 0);

  // The session is really gone (cookies cleared): the tutor says 401, then 403 (the new guest has no
  // record of the check). The app signs in again, checks the answer again as the new guest (a real
  // request that must succeed) and shows the text, with no tap on retry.
  const checks: { url: string; status: number }[] = [];
  const signIns: number[] = [];
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path === '/api/check') checks.push({ url: r.url(), status: r.status() });
    if (path.endsWith('/sign-in/anonymous')) signIns.push(r.status());
  });
  await page.context().clearCookies();
  mock.errors.push({ status: 401, json: { error: 'unauthorized' } }, { status: 403, json: { error: 'answer_not_checked' } });
  await id(page, 'tutor-explain').click();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ');
  expect(mock.asked).toHaveLength(3);
  expect(signIns.length).toBeGreaterThanOrEqual(1);
  expect(signIns.every((s) => s === 200)).toBe(true);
  expect(checks).toEqual([{ url: expect.stringContaining('c=0'), status: 200 }]);

  // A report still sending when its sheet is cancelled does not show "sent" in the next report.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/reports', async (route) => {
    await held;
    await route.fulfill({ json: { ok: true } });
  });
  await id(page, 'tutor-report').click();
  const firstReport = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/reports' && r.method() === 'POST');
  await id(page, 'report-send').click();
  const stale = await firstReport;
  await id(page, 'report-sheet').getByText('ยกเลิก').click();
  await expect(id(page, 'report-sheet')).toHaveCount(0);
  await id(page, 'tutor-example').click();
  await expect(id(page, 'tutor-text')).toContainText('คำตอบ: ค. 48');
  await id(page, 'tutor-report').click();
  await expect(id(page, 'report-send')).toBeVisible();
  // Let the first report finish, then wait until the page has handled its answer (the body is in,
  // and two frames have rendered since) before checking that the open sheet ignored it.
  release();
  const staleResponse = await stale.response();
  expect(staleResponse?.status()).toBe(200);
  await staleResponse!.finished();
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await expect(id(page, 'report-send')).toBeVisible();
  await expect(id(page, 'report-close')).toHaveCount(0);
  await id(page, 'report-sheet').getByText('ยกเลิก').click();
  await expect(id(page, 'report-sheet')).toHaveCount(0);

  // Next question: the tutor says "not checked" (403) and the session is gone again, so the re-check
  // gets a real 401. The app signs in again, checks again (200) and shows the text, still with no tap.
  await id(page, 'continue-button').click();
  await answer(page, 1);
  await page.context().clearCookies();
  mock.errors.push({ status: 403, json: { error: 'answer_not_checked' } });
  checks.length = 0;
  signIns.length = 0;
  const asked = mock.asked.length;
  await id(page, 'tutor-explain').click();
  await expect(id(page, 'tutor-text')).toContainText('เคล็ดลับ');
  expect(mock.asked.length - asked).toBe(2);
  expect(checks.map((c) => c.status)).toEqual([401, 200]);
  expect(checks.every((c) => c.url.includes('c=1'))).toBe(true);
  expect(signIns.length).toBeGreaterThanOrEqual(1);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('no tutor buttons while the Worker has the tutor off', async ({ page }) => {
  const mock = await mockTutor(page, false);
  await onboard(page);
  await id(page, 'unit-start').first().click();
  await answer(page);
  await expect(id(page, 'continue-button')).toBeVisible();
  await expect(id(page, 'tutor-explain')).toHaveCount(0);
  await expect(id(page, 'tutor-example')).toHaveCount(0);
  expect(mock.asked).toEqual([]);
});
