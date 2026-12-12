import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Catalog, KeyedPack } from '@beeready/shared';
import { type Page, expect, test } from '@playwright/test';

/**
 * The weekly board (tab อันดับ): a new guest finishes a lesson and is on this week's board, with
 * their row highlighted; then sets a display name in ฉัน and sees it on the board.
 *
 * The browser never has the answers, so the test reads them from content/packs (test-only) to
 * finish the lesson with a known score: a perfect ana-u1 lesson is 5 x 10 XP + 10 = 60 XP.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);
const root = path.join(__dirname, '..');

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: false });
}

function examDateIn(days: number): string {
  return new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

/** The right choice for each question of unit ana-u1, in lesson order. */
function unitAnswers(unitId: string): number[] {
  const catalog = JSON.parse(readFileSync(path.join(root, 'apps/app/public/packs/catalog.v1.json'), 'utf8')) as Catalog;
  const exam = catalog.exams.find((e) => e.available)!;
  const subject = exam.subjects!.find((s) => s.units.some((u) => u.id === unitId))!;
  const ids = subject.units.find((u) => u.id === unitId)!.questionIds;
  const pack = JSON.parse(readFileSync(path.join(root, 'content', subject.pack), 'utf8')) as KeyedPack;
  return ids.map((qid) => pack.questions.find((q) => q.id === qid)!.answerIndex);
}

async function onboard(page: Page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-input').fill(examDateIn(90));
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-20').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/$/);
}

/** A perfect first lesson (ana-u1), back on the learning home. */
async function perfectFirstLesson(page: Page) {
  await id(page, 'tab-learn').click();
  await id(page, 'unit-start').first().click();
  await expect(page).toHaveURL(/\/lesson\?unit=ana-u1/);
  for (const choice of unitAnswers('ana-u1')) {
    await id(page, `choice-${choice}`).click();
    await id(page, 'check-button').click();
    await expect(id(page, 'feedback-correct')).toBeVisible();
    await id(page, 'continue-button').click();
  }
  await expect(id(page, 'summary-xp')).toContainText('+60 XP');
  await id(page, 'summary-done').click();
  await expect(page).toHaveURL(/\/$/);
}

test('finishing a lesson puts you on the weekly board', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await onboard(page);

  // Before any XP: no place yet.
  await id(page, 'tab-ranking').click();
  await expect(page).toHaveURL(/\/ranking$/);
  await expect(id(page, 'ranking-time-left')).toContainText(/เหลือเวลา/);
  await expect(id(page, 'ranking-my-rank')).toContainText('ยังไม่มี');
  await expect(id(page, 'ranking-row-me')).toHaveCount(0);

  await perfectFirstLesson(page);

  // On the board: the highlighted row, rank and XP; never an ID or an email. On a busy board (a
  // live URL) a new learner can be outside the top 50: then their row is the pinned one.
  await id(page, 'tab-ranking').click();
  const me = id(page, 'ranking-row-me').or(id(page, 'ranking-pinned-row')).first();
  await expect(me).toBeVisible();
  await expect(me).toContainText('60 XP');
  await expect(me).toContainText('คุณ');
  await expect(me).toContainText(/ผึ้ง\S+ \d{4}/);
  await expect(id(page, 'ranking-my-xp')).toContainText('60 XP');
  await expect(id(page, 'ranking-my-rank')).toContainText(/ที่ \d+/);
  await shot(page, '10-ranking');

  const { user } = await (await page.request.get('/api/me')).json();
  const board = await (await page.request.get('/api/ranking?week=current')).text();
  expect(board).not.toContain(user.id);
  expect(board).not.toContain('@');

  // A display name from ฉัน: a rude one is refused, a good one shows on the board.
  await id(page, 'tab-me').click();
  await expect(id(page, 'display-name-value')).toContainText(/ผึ้ง\S+ \d{4}/);
  await id(page, 'display-name-edit').click();
  await id(page, 'display-name-input').fill('ไอ้ควาย');
  await id(page, 'display-name-save').click();
  await expect(id(page, 'display-name-error')).toContainText('ไม่สุภาพ');
  await shot(page, '11-display-name-error');
  const name = `ผึ้งทดสอบ ${test.info().project.name.endsWith('360') ? 'มือถือ' : 'แท็บเล็ต'}`;
  await id(page, 'display-name-input').fill(name);
  await id(page, 'display-name-save').click();
  await expect(id(page, 'display-name-sheet')).toBeHidden();
  await expect(id(page, 'display-name-value')).toHaveText(name);
  await shot(page, '12-me-display-name');

  await id(page, 'tab-ranking').click();
  await expect(me).toContainText(name);
  await expect(me).toContainText('60 XP');

  expect(errors, errors.join('\n')).toEqual([]);
});

test("last week's top 3 comes only from the week just before this one", async ({ page }) => {
  await onboard(page);
  // Around Monday 00:00 the two board requests can fall on either side of the change of week:
  // here "previous" answers with the week before last.
  const previous = '**/api/ranking?week=previous*';
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/ranking?week=previous')) asked.push(new URL(r.url()).searchParams.get('v') ?? '');
  });
  await page.route(previous, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.week.startsAt -= 7 * 86_400_000;
    body.week.endsAt -= 7 * 86_400_000;
    body.top = [{ rank: 1, name: 'ผึ้งสองสัปดาห์ก่อน', xp: 999, me: false }];
    await route.fulfill({ response: res, json: body });
  });
  await id(page, 'tab-ranking').click();
  await expect(id(page, 'ranking-refresh-error')).toBeVisible();
  await expect(id(page, 'ranking-champions')).not.toContainText('ผึ้งสองสัปดาห์ก่อน');
  await page.unroute(previous);
  await id(page, 'ranking-refresh-retry').click();
  await expect(id(page, 'ranking-refresh-error')).toBeHidden();
  // The retry asked past the browser cache (a new URL), which could still hold the wrong answer.
  expect(new Set(asked).size).toBe(asked.length);
});

test('a set refused while the guest is being moved to an account is sent again on its own', async ({ page }) => {
  await onboard(page);
  // The first send meets the move fence (401 session_moved); later sends go through.
  let refused = 0;
  await page.route('**/api/attempts', (route) => {
    if (route.request().method() === 'POST' && refused === 0) {
      refused += 1;
      return route.fulfill({ status: 401, json: { error: 'session_moved' } });
    }
    return route.continue();
  });
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/attempts') && r.request().method() === 'POST' && r.ok());
  await perfectFirstLesson(page);
  await sent; // with no new set, reload or network event: the app's own retry sent it
  expect(refused).toBe(1);
  await id(page, 'tab-ranking').click();
  await expect(id(page, 'ranking-my-xp')).toContainText('60 XP');
});

test('a request that hangs is given up, so the board can be loaded again', async ({ page }) => {
  await onboard(page);
  let hang = true;
  // The first board request never answers (a stalled connection).
  await page.route('**/api/ranking?week=current*', (route) => (hang ? undefined : route.continue()));
  await id(page, 'tab-ranking').click();
  await expect(page.getByText('โหลดตารางอันดับไม่สำเร็จ')).toBeVisible({ timeout: 25_000 });
  hang = false;
  await id(page, 'ranking').getByRole('button', { name: 'ลองอีกครั้ง' }).click();
  await expect(id(page, 'ranking-my-rank')).toContainText('ยังไม่มี');
});
