import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

/** The first minutes of a new learner: sign-up, log-in, ภาค ก with no results, and a free ranking with few players. */

async function openForm(page: Page) {
  const features = (await (await page.request.get('/api/features')).json()) as { emailVerification?: boolean };
  test.skip(features.emailVerification === true, 'email verification is on: skipping @example.com sign-up');
  await page.goto('/register');
  await expect(page.getByTestId('reg-username')).toBeVisible();
}

async function register(page: Page) {
  await openForm(page);
  const name = `new${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 90 + 10)}${randomUUID().slice(0, 6)}`;
  await page.getByTestId('reg-username').fill(name);
  await page.getByTestId('reg-email').fill(`${name}@example.com`);
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-guardian').click();
  await page.getByTestId('reg-next').click();
}

test('sign-up: phones start with LINE and have no birthday boxes; the 20-or-guardian tick is always needed', async ({ page }) => {
  await openForm(page);
  const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  await expect(page.getByTestId('signin-line')).toHaveCount(1);
  await expect(page.getByTestId('signin-google')).toHaveCount(1);
  expect(await y('signin-google')).toBeGreaterThan(await y('reg-next'));
  if (page.viewportSize()!.width < 640) {
    expect(await y('signin-line')).toBeLessThan(await y('reg-username'));
    await expect(page.getByTestId('reg-bday-d')).toHaveCount(0);
  } else {
    expect(await y('signin-line')).toBeGreaterThan(await y('reg-next'));
    await expect(page.getByTestId('reg-bday-d')).toBeVisible();
  }
  await page.getByTestId('reg-username').fill(`new${Date.now().toString().slice(-9)}${randomUUID().slice(0, 6)}`);
  await page.getByTestId('reg-email').fill('guardian-check@example.com');
  await page.getByTestId('reg-password').fill('honey-pass-123');
  await page.getByTestId('reg-consent').click();
  await page.getByTestId('reg-next').click();
  await expect(page.getByText('ถ้าไม่ระบุวันเกิด กรุณายืนยันว่าคุณอายุ 20 ปีขึ้นไป', { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/register/);
});

test('a usual sign-up opens Home, and ภาค ก gives one clear first step', async ({ page }) => {
  await register(page);
  await expect(page).toHaveURL(/\/kru\/?$/, { timeout: 20_000 });
  await page.goto('/kru/part?id=a');
  await expect(page.getByTestId('part-start')).toBeVisible();
  await expect(page.getByTestId('part-start-set')).toHaveAttribute('href', '/kru/set?id=a-full-1');
  await expect(page.getByText('ยังไม่มีผลวิเคราะห์', { exact: false })).toHaveCount(0);
  await page.getByTestId('part-start-go').click();
  await expect(page).toHaveURL(/\/kru\/lesson\/?\?id=a-/);
});

test('logging in with a username says to use the email, without asking the server', async ({ page }) => {
  let sent = 0;
  await page.route('**/api/auth/sign-in/email', (r) => {
    sent++;
    return r.abort();
  });
  await page.goto('/login');
  await page.getByTestId('login-email').fill('kru_bee');
  await page.getByTestId('login-password').fill('honey-pass-123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByText('ใช้อีเมลที่สมัครไว้นะ ไม่ใช่ชื่อผู้ใช้')).toBeVisible();
  expect(sent).toBe(0);
  await page.getByTestId('login-email').fill('kru_bee@');
  await expect(page.getByText('ใช้อีเมลที่สมัครไว้นะ ไม่ใช่ชื่อผู้ใช้')).toHaveCount(0);
});

for (const total of [1, 3]) {
  test(`the free ranking with ${total} player${total > 1 ? 's' : ''}`, async ({ page }) => {
    const rows = ['ครูหนึ่ง', 'ครูสอง', 'ครูสาม'].slice(0, total).map((nickname, i) => ({ rank: i + 1, nickname, score: 9 - i, ms: 180_000 + i, me: i === 0 }));
    await page.route('**/api/free-round/rank?*', async (r) => {
      const { round } = (await (await r.fetch()).json()) as { round: number };
      const me = { ...rows[0], beatPct: Math.floor(((total - 1) / total) * 100), questions: 10, answers: Array(10).fill(1) };
      await r.fulfill({ json: { round, total, minPlayers: 1, open: true, me, gainForOneMore: 0, top: rows } });
    });
    await page.route('**/api/free-round/grade', (r) =>
      r.fulfill({ json: { results: (r.request().postDataJSON() as { answers: number[] }).answers.map((_, i) => ({ questionId: `q${i}`, correct: true, answerIndex: 1 })) } }),
    );
    await page.goto('/free');
    const you = page.getByTestId('free-rank-you');
    await expect(you).toBeVisible();
    // One player: just their place, no podium and no "better than 0%". From three, the full board.
    await expect(you).toContainText(total === 1 ? 'คุณคือคนแรกของวันนี้!' : 'เก่งกว่า 66% ของคนวันนี้');
    await expect(you).not.toContainText('0%');
    await expect(page.getByTestId('free-rank-all')).toHaveCount(total === 1 ? 0 : 1);
  });
}
