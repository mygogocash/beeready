import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Catalog, KeyedPack, ReviewQueueResponse } from '@beeready/shared';
import { type Page, expect, test } from '@playwright/test';

/**
 * Mistake review, as a brand-new guest: a wrong answer in a lesson puts the question in the review
 * queue (home card, ฝึก tab badge), a review clears it for today, and a mock's results review its
 * mistakes. Also the small fixes that ship with it: browser Back in onboarding, the chosen card kept
 * above the feedback panel, and the reset dialog when offline.
 *
 * The answer key comes from content/packs (the test reads the repo, the app never gets it).
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  // Let entrance animations (the feedback panel, the summary) settle first.
  if (dir) await page.waitForTimeout(400);
  if (dir) await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

const root = path.join(__dirname, '..');
const catalog = JSON.parse(readFileSync(path.join(root, 'apps/app/public/packs/catalog.v1.json'), 'utf8')) as Catalog;
const exam = catalog.exams.find((e) => e.available)!;
const answers = new Map<string, { answer: number; choices: number }>();
for (const p of [...exam.subjects!.map((s) => s.pack), ...exam.mocks!.map((m) => m.pack)]) {
  for (const q of (JSON.parse(readFileSync(path.join(root, 'content', p), 'utf8')) as KeyedPack).questions) {
    answers.set(q.id, { answer: q.answerIndex, choices: q.choices.length });
  }
}
const correctChoice = (questionId: string) => answers.get(questionId)!.answer;
/** The last wrong choice: the lowest card on screen, the one most likely to sit under the panel. */
const wrongChoice = (questionId: string) => {
  const { answer, choices } = answers.get(questionId)!;
  return answer === choices - 1 ? choices - 2 : choices - 1;
};

function examDateIn(days: number): string {
  return new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

/** Bangkok day key, `days` from today. */
function bangkokDayIn(days: number): string {
  return examDateIn(days);
}

/** The chosen card's bottom edge is not under the feedback panel (it has been scrolled into view). */
async function expectChoiceAbovePanel(page: Page, choice: number) {
  await expect
    .poll(async () => {
      const card = await id(page, `choice-${choice}`).boundingBox();
      const panel = await id(page, 'feedback-sheet').boundingBox();
      return card && panel ? Math.round(card.y + card.height - panel.y) : null;
    })
    .toBeLessThanOrEqual(1);
}

test('review: a wrong answer comes back until it is answered right', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);

  // Onboarding, with the browser's Back and Forward moving one step at a time.
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await expect(id(page, 'onboarding-step-date')).toBeVisible();
  await page.goBack();
  await expect(id(page, 'onboarding-step-exam')).toBeVisible();
  await expect(id(page, 'onboarding-next')).toBeEnabled(); // the answer is kept
  await page.goBack();
  await expect(id(page, 'onboarding-step-intro')).toBeVisible();
  await expect(page).toHaveURL(/\/welcome$/);
  await page.goForward();
  await expect(id(page, 'onboarding-step-exam')).toBeVisible();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-input').fill(examDateIn(100));
  await id(page, 'onboarding-next').click();
  // The header's back arrow steps back the same way.
  await id(page, 'onboarding-back').click();
  await expect(id(page, 'onboarding-step-date')).toBeVisible();
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(id(page, 'stat-streak')).toBeVisible();

  // Nothing to review yet.
  await expect(id(page, 'home-review')).toHaveCount(0);
  await expect(id(page, 'tab-practice-badge')).toHaveCount(0);

  // First unit: the first question answered wrong, the rest right.
  await id(page, 'unit-start').first().click();
  await expect(page).toHaveURL(/\/lesson\?unit=/);
  const unitId = new URL(page.url()).searchParams.get('unit')!;
  const unit = exam.subjects!.flatMap((s) => s.units!).find((u) => u.id === unitId)!;
  const missed = unit.questionIds[0]!;
  // On a short phone screen (360x640) the feedback panel covers the lower cards, so the chosen one
  // has to be scrolled up above it.
  const size = page.viewportSize()!;
  const shortPhone = size.width < 400;
  if (shortPhone) await page.setViewportSize({ width: size.width, height: 640 });
  for (const [i, q] of unit.questionIds.entries()) {
    const choice = i === 0 ? wrongChoice(q) : correctChoice(q);
    await id(page, `choice-${choice}`).click();
    await id(page, 'check-button').click();
    await expect(id(page, i === 0 ? 'feedback-wrong' : 'feedback-correct')).toBeVisible();
    if (i === 0) {
      await expectChoiceAbovePanel(page, choice);
      await shot(page, '10-lesson-wrong-scrolled');
      if (shortPhone) await page.setViewportSize(size);
    }
    await id(page, 'continue-button').click();
  }
  await expect(id(page, 'lesson-summary')).toBeVisible();
  await expect(id(page, 'summary-review')).toContainText('(1)');
  await id(page, 'summary-done').click();

  // Home: the review card and the badge on ฝึก.
  await expect(page).toHaveURL(/\/$/);
  await expect(id(page, 'home-review')).toBeVisible();
  await expect(id(page, 'home-review-count')).toContainText('1 ข้อ');
  await expect(id(page, 'tab-practice-badge')).toHaveText('1');
  await id(page, 'home-review').scrollIntoViewIfNeeded();
  await shot(page, '11-home-review-card');
  await id(page, 'tab-practice').click();
  await expect(id(page, 'practice-review')).toBeVisible();
  await shot(page, '12-practice-review');

  // The review: offline, feedback waits for the network (as in lessons); online, it clears.
  await id(page, 'practice-review-start').click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(id(page, 'lesson-progress')).toBeVisible();
  await context.setOffline(true);
  await id(page, `choice-${correctChoice(missed)}`).click();
  await id(page, 'check-button').click();
  await expect(id(page, 'check-error')).toBeVisible();
  await context.setOffline(false);
  await id(page, 'check-button').click();
  await expect(id(page, 'feedback-correct')).toBeVisible();
  await shot(page, '13-review-feedback');
  await id(page, 'continue-button').click();
  await expect(id(page, 'review-summary')).toBeVisible();
  await expect(id(page, 'review-correct')).toContainText('1/1');
  await expect(id(page, 'review-later')).toContainText('1');
  await shot(page, '14-review-summary');
  await id(page, 'review-done').click();

  // Cleared for today: no card, no badge; the server has it due tomorrow.
  await expect(page).toHaveURL(/\/$/);
  await expect(id(page, 'home-review')).toHaveCount(0);
  await expect(id(page, 'tab-practice-badge')).toHaveCount(0);
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/review');
      return res.ok() ? await res.json() : null;
    })
    .toMatchObject({ due: 0, queued: 1, learned: 0, nextDueDay: bangkokDayIn(1), questionIds: [] });
  await page.goto('/review');
  await expect(id(page, 'review-empty')).toBeVisible();
  await shot(page, '15-review-empty');

  // Reset while offline: the dialog says why it cannot run, and the button waits for the network.
  await page.goto('/me');
  await id(page, 'reset-progress').click();
  await expect(id(page, 'reset-dialog')).toBeVisible();
  await expect(id(page, 'reset-offline')).toHaveCount(0);
  await context.setOffline(true);
  await expect(id(page, 'reset-offline')).toBeVisible();
  await expect(id(page, 'reset-confirm')).toBeDisabled();
  await shot(page, '16-reset-offline');
  await context.setOffline(false);
  await expect(id(page, 'reset-offline')).toHaveCount(0);
  await expect(id(page, 'reset-confirm')).toBeEnabled();
  await id(page, 'reset-cancel').click();

  expect(errors, errors.join('\n')).toEqual([]);
});

test('review: mock results review that attempt\'s mistakes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-unknown').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);

  await id(page, 'tab-practice').click();
  await id(page, 'mock-start-mock-1').click();
  await expect(page).toHaveURL(/\/exam\?id=mock-1/);
  await id(page, 'exam-start').click();
  await expect(id(page, 'exam-timer')).toBeVisible();
  // Answer one question, leave the rest blank, and submit.
  await id(page, 'choice-0').click();
  await id(page, 'exam-submit').click();
  await id(page, 'submit-confirm').click();
  await expect(page).toHaveURL(/\/results\?id=/);
  await expect(id(page, 'results-score')).toContainText(/\d+\s*\/\s*30/);
  const button = id(page, 'results-review-mistakes');
  await expect(button).toContainText(/ทบทวนข้อที่ผิด \((29|30)\)/);
  await id(page, 'results-mistakes').scrollIntoViewIfNeeded();
  await shot(page, '17-results-review-button');

  // Simulate a pack update invalidating the first mock question's grant while its ID still exists.
  await page.route('**/api/review?ids=*', async (route) => {
    const response = await route.fetch();
    const queue: ReviewQueueResponse = await response.json();
    const first = new URL(route.request().url()).searchParams.get('ids')?.split(',')[0];
    await route.fulfill({ response, json: { ...queue, items: queue.items.filter((item) => item.questionId !== first) } });
  });

  await button.click();
  await expect(page).toHaveURL(/\/review\?ids=/);
  const ids = new URL(page.url()).searchParams.get('ids')!.split(',');
  expect(ids.length).toBeGreaterThanOrEqual(29);
  await expect(id(page, 'lesson-progress')).toBeVisible();
  await expect(id(page, 'lesson-notice')).toContainText('ข้าม 1');
  await shot(page, '18-review-mock-mistakes');
  const check = page.waitForRequest((req) => new URL(req.url()).pathname === '/api/check');
  await id(page, `choice-${correctChoice(ids[1]!)}`).click();
  await id(page, 'check-button').click();
  expect(new URL((await check).url()).searchParams.get('q')).toBe(ids[1]);
  await expect(id(page, 'feedback-correct')).toBeVisible();

  await page.goto(`/review?ids=${ids[0]}`);
  await expect(id(page, 'review-empty')).toContainText('ข้อที่เลือกไว้ทบทวนไม่ได้');
  await expect(id(page, 'lesson-progress')).toHaveCount(0);

  expect(errors, errors.join('\n')).toEqual([]);
});
