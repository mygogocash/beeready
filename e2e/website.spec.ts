import { mkdirSync, writeFileSync } from 'node:fs';

import { type Page, type Request, expect, test } from '@playwright/test';

/**
 * The public website: the landing page (/), /faq, /contact, the routing between them and the app,
 * the contact form, and the SEO files. Runs at 360x800 and 820x1180 like the smoke test.
 * SHOTS_DIR=<dir> saves screenshots of each page.
 */

const id = (page: Page, testId: string) => page.getByTestId(testId);
const isLocal = !process.env.BASE_URL || /localhost|127\.0\.0\.1/.test(process.env.BASE_URL);

/**
 * A full-length screenshot of a public page. The page scrolls inside React Native Web's ScrollView,
 * so Playwright's fullPage capture sees only the first screen; growing the viewport to the content
 * height instead gave tiled, cropped images under the phone's mobile emulation at 2x. So this
 * scrolls the ScrollView one screen at a time at the normal viewport size, then joins the captures
 * on a canvas (in the page, not attached to it) and writes one PNG.
 */
async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  const scroller = await page.evaluateHandle(() => {
    const scrolling = [...document.querySelectorAll('div')].filter(
      (d) => d.scrollHeight > d.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(d).overflowY),
    );
    return scrolling.sort((a, b) => b.scrollHeight - a.scrollHeight)[0] ?? null;
  });
  const element = scroller.asElement();
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/${test.info().project.name}-${name}.png`;
  if (!element) {
    await page.screenshot({ path: file });
    return;
  }
  const box = (await element.boundingBox())!;
  const { total, view, start } = await element.evaluate((el: HTMLElement) => ({ total: el.scrollHeight, view: el.clientHeight, start: el.scrollTop }));
  const slices: { data: string; skip: number; height: number }[] = [];
  for (let offset = 0; offset < total; offset += view) {
    const actual = await element.evaluate(async (el: HTMLElement, y: number) => {
      el.scrollTop = y;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return el.scrollTop;
    }, offset);
    const png = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: view }, animations: 'disabled' });
    // The last screen cannot scroll a full view further: keep only the part not captured yet.
    slices.push({ data: png.toString('base64'), skip: offset - actual, height: Math.min(view, total - offset) });
  }
  await element.evaluate((el: HTMLElement, y: number) => (el.scrollTop = y), start);
  const joined = await page.evaluate(
    async ({ slices, width, total }) => {
      const dpr = window.devicePixelRatio;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(total * dpr);
      const ctx = canvas.getContext('2d')!;
      let y = 0;
      for (const s of slices) {
        const img = new Image();
        img.src = `data:image/png;base64,${s.data}`;
        await img.decode();
        ctx.drawImage(img, 0, s.skip * dpr, canvas.width, s.height * dpr, 0, y * dpr, canvas.width, s.height * dpr);
        y += s.height;
      }
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    { slices, width: box.width, total },
  );
  writeFileSync(file, Buffer.from(joined, 'base64'));
}

/**
 * Horizontal overflow at the current viewport: the document must not be wider than the window,
 * and no visible element may reach past either edge (React Native Web's ScrollView would clip
 * such an element instead of widening the page, so the document width alone would miss it).
 * The honeypot is off screen on purpose and hidden from everyone, so aria-hidden is skipped.
 */
async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const width = window.innerWidth;
    const wide: string[] = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[aria-hidden="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > width + 0.5 || r.left < -0.5) {
        const label = el.getAttribute('data-testid') ?? el.tagName.toLowerCase();
        wide.push(`${label} [${Math.round(r.left)}, ${Math.round(r.right)}] "${(el.textContent ?? '').trim().slice(0, 30)}"`);
      }
    }
    return { width, documentWidth: document.documentElement.scrollWidth, wide: wide.slice(0, 10) };
  });
}

/** Collects page errors and guest sign-ups (the public pages must not create guests). */
function watch(page: Page) {
  const errors: string[] = [];
  const signUps: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r: Request) => {
    if (r.url().includes('/api/auth/sign-in/anonymous')) signUps.push(new URL(page.url()).pathname);
  });
  return { errors, signUps };
}

/**
 * A fresh client IP for a test that posts the contact form, so re-running the suite locally never
 * meets the per-IP limits. Only a local Worker honours it: Cloudflare sets CF-Connecting-IP itself.
 */
async function freshIp(page: Page) {
  const n = () => Math.floor(Math.random() * 250) + 1;
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `198.18.${n()}.${n()}` });
}

async function onboard(page: Page) {
  await page.goto('/welcome');
  await id(page, 'onboarding-next').click();
  await id(page, 'exam-option-ocsc-a-bachelor').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'date-unknown').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'start-scratch').click();
  await id(page, 'onboarding-next').click();
  await id(page, 'goal-10').click();
  await id(page, 'onboarding-next').click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(id(page, 'home')).toBeVisible();
}

test.describe('landing page and routing', () => {
  test('a first visit shows the landing page, and its button opens onboarding', async ({ page }) => {
    const { errors, signUps } = watch(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);
    await expect(id(page, 'landing-hero')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('เตรียมสอบ ก.พ. ภาค ก ฟรี');
    // Features: the five that exist, and the two that do not yet marked "เร็ว ๆ นี้".
    for (const f of ['path', 'practice', 'mock', 'results', 'review']) {
      await expect(id(page, `feature-${f}`)).toBeVisible();
      await expect(id(page, `feature-${f}-soon`)).toHaveCount(0);
    }
    for (const f of ['ranking', 'tutor']) await expect(id(page, `feature-${f}-soon`)).toHaveText('เร็ว ๆ นี้');
    // The exam facts come from the catalog, with the OCSC source.
    await expect(id(page, 'exam-subject-analytic')).toContainText('100');
    await expect(id(page, 'exam-subject-analytic')).toContainText('60%');
    await expect(id(page, 'exam-hours')).toHaveText('สอบรอบละ 3 ชั่วโมง');
    await expect(id(page, 'exam-source').getByRole('link')).toHaveAttribute('href', /ocsc/);
    await expect(id(page, 'site-footer')).toBeVisible();
    await shot(page, 'landing');

    await id(page, 'cta-start').click();
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(id(page, 'onboarding-next')).toBeVisible();
    // The browser's back button returns to the landing page.
    await page.goBack();
    await expect(id(page, 'landing-hero')).toBeVisible();

    // Only the app screen created a guest session, not the landing page.
    expect(signUps.every((p) => p !== '/')).toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('the landing page creates no guest session', async ({ page }) => {
    const { signUps } = watch(page);
    await page.goto('/');
    await expect(id(page, 'landing-hero')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(signUps).toEqual([]);
    const me = await page.request.get('/api/me');
    expect((await me.json()).user).toBeNull();
  });

  test('"ทำข้อสอบจำลอง" opens the mock exam without onboarding, and a reload keeps it', async ({ page }) => {
    await page.goto('/');
    await id(page, 'cta-mock').click();
    await expect(page).toHaveURL(/\/exam\?id=mock-1$/);
    await expect(id(page, 'exam-start')).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/exam\?id=mock-1$/);
    await expect(id(page, 'exam-start')).toBeVisible();
  });

  test('a visitor who took the mock from the landing page is sent to onboarding before practice', async ({ page }) => {
    await page.goto('/');
    await id(page, 'cta-mock').click();
    await id(page, 'exam-start').click();
    await id(page, 'exam-submit').click();
    await id(page, 'submit-confirm').click();
    await expect(page).toHaveURL(/\/results\?id=/);
    // A blank mock: every topic is weak. Practice needs a profile, so this opens onboarding.
    await id(page, 'practise-weak').click();
    await expect(page).toHaveURL(/\/welcome$/);
  });

  test('a returning learner skips the landing page and goes home', async ({ page }) => {
    await onboard(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await expect(id(page, 'home')).toBeVisible();
    // Query strings survive the redirect (e.g. a sign-in result).
    await page.goto('/?signin=error');
    await expect(page).toHaveURL(/\/home\?signin=error$/);
    // The public pages stay reachable and point a learner back to their home.
    await page.goto('/faq');
    await expect(id(page, 'faq-page')).toBeVisible();
    await expect(id(page, 'header-cta')).toHaveText('ไปหน้าเรียน');
    await id(page, 'header-cta').click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('app screens still send a first-time visitor to onboarding', async ({ page }) => {
    for (const path of ['/home', '/practice', '/me']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/welcome$/);
    }
  });
});

test.describe('FAQ and contact pages', () => {
  test('/faq: an accordion of questions, with FAQPage structured data', async ({ page }) => {
    const { errors } = watch(page);
    await page.goto('/faq');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('คำถามที่พบบ่อย');
    const items = page.locator('details[data-testid^="faq-"]');
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(10);
    expect(count).toBeLessThanOrEqual(15);

    // Closed at first; the toggle opens and closes one item.
    await expect(id(page, 'faq-official-body')).toBeHidden();
    await id(page, 'faq-official-toggle').click();
    await expect(id(page, 'faq-official-body')).toBeVisible();
    await expect(id(page, 'faq-official-body')).toContainText('ไม่ใช่');
    await id(page, 'faq-official-toggle').click();
    await expect(id(page, 'faq-official-body')).toBeHidden();
    // Keyboard: the summary is focusable and Enter toggles it.
    await id(page, 'faq-free-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(id(page, 'faq-free-body')).toBeVisible();

    const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}');
    expect(ld['@type']).toBe('FAQPage');
    expect(ld.mainEntity).toHaveLength(count);
    expect(ld.mainEntity[0]).toMatchObject({ '@type': 'Question', acceptedAnswer: { '@type': 'Answer' } });

    await expect(id(page, 'footer-privacy')).toHaveAttribute('href', '/privacy');
    await expect(id(page, 'footer-terms')).toHaveAttribute('href', '/terms');
    await shot(page, 'faq');
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('/contact: help, the support channels and the form', async ({ page }) => {
    const { errors, signUps } = watch(page);
    await page.goto('/contact');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ช่วยเหลือและติดต่อเรา');
    await expect(id(page, 'help-faq')).toHaveAttribute('href', '/faq');
    await expect(id(page, 'contact-channel-email')).toBeVisible();
    await expect(id(page, 'contact-channel-line')).toBeVisible();
    await expect(id(page, 'contact-form')).toBeVisible();
    await shot(page, 'contact');
    expect(signUps).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('the contact form validates before sending', async ({ page }) => {
    const posts: string[] = [];
    page.on('request', (r) => r.url().endsWith('/api/contact') && posts.push(r.postData() ?? ''));
    await page.goto('/contact');

    await id(page, 'contact-submit').click();
    await expect(id(page, 'contact-email-error')).toHaveText('กรอกอีเมลสำหรับตอบกลับ');
    await expect(id(page, 'contact-topic-error')).toBeVisible();
    await expect(id(page, 'contact-message-error')).toBeVisible();
    await expect(id(page, 'contact-name-error')).toHaveCount(0);
    // Each error is tied to its control, so a screen reader reads it when the field gets focus.
    for (const field of ['email', 'message']) {
      await expect(id(page, `contact-${field}`)).toHaveAttribute('aria-describedby', `contact-${field}-error`);
      await expect(id(page, `contact-${field}-error`)).toHaveAttribute('id', `contact-${field}-error`);
      await expect(id(page, `contact-${field}`)).toHaveAttribute('aria-invalid', 'true');
    }
    await expect(page.getByRole('radiogroup')).toHaveAttribute('aria-describedby', 'contact-topic-error');
    await expect(id(page, 'contact-name')).not.toHaveAttribute('aria-describedby');

    await id(page, 'contact-email').fill('not-an-email');
    await id(page, 'contact-topic-usage').click();
    await id(page, 'contact-message').fill('สั้นไป');
    await id(page, 'contact-submit').click();
    await expect(id(page, 'contact-email-error')).toHaveText('รูปแบบอีเมลไม่ถูกต้อง ลองตรวจอีกครั้ง');
    await expect(id(page, 'contact-topic-error')).toHaveCount(0);
    await expect(id(page, 'contact-message-error')).toContainText('ข้อความสั้นไป');
    await expect(id(page, 'contact-topic-usage')).toHaveAttribute('aria-checked', 'true');
    await shot(page, 'contact-errors');

    // Fixing a field clears its error.
    await id(page, 'contact-email').fill('learner@example.com');
    await expect(id(page, 'contact-email-error')).toHaveCount(0);
    await expect(id(page, 'contact-email')).not.toHaveAttribute('aria-describedby');
    expect(posts).toEqual([]);
  });

  test('while sending, the form is locked and the confirmation names the address that was sent', async ({ page }) => {
    // The request is held and answered here, so nothing is stored.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/contact', async (route) => {
      await held;
      await route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto('/contact');
    await id(page, 'contact-email').fill('first@example.com');
    await id(page, 'contact-topic-usage').click();
    await id(page, 'contact-message').fill('ข้อความทดสอบระหว่างส่ง');
    await id(page, 'contact-submit').click();

    await expect(id(page, 'contact-email')).toHaveAttribute('readonly', '');
    await expect(id(page, 'contact-message')).toHaveAttribute('readonly', '');
    await expect(id(page, 'contact-topic-other')).toHaveAttribute('aria-disabled', 'true');
    await id(page, 'contact-topic-other').click({ force: true });
    await expect(id(page, 'contact-topic-usage')).toHaveAttribute('aria-checked', 'true');

    release();
    await expect(id(page, 'contact-sent')).toContainText('first@example.com');
  });

  test('the honeypot: a bot that fills the hidden field is told it worked, and its post is flagged', async ({ page }) => {
    await freshIp(page);
    await page.goto('/contact');
    // People never see or reach the field.
    const trap = id(page, 'contact-website');
    await expect(trap).toHaveAttribute('tabindex', '-1');
    await expect(page.locator('[aria-hidden="true"]').filter({ has: trap })).toHaveCount(1);

    await id(page, 'contact-email').fill('bot@example.com');
    await id(page, 'contact-topic-other').click();
    await id(page, 'contact-message').fill('ข้อความจากบอตที่กรอกทุกช่อง');
    await trap.fill('https://spam.example', { force: true });
    const [request] = await Promise.all([page.waitForRequest((r) => r.url().endsWith('/api/contact')), id(page, 'contact-submit').click()]);
    expect(JSON.parse(request.postData() ?? '{}')).toMatchObject({ website: 'https://spam.example', email: 'bot@example.com' });
    const response = await request.response();
    expect(response?.status()).toBe(201);
    await expect(id(page, 'contact-sent')).toBeVisible();
  });

  test('a real message is sent and acknowledged', async ({ page }) => {
    // Posts a stored message: local Worker only, never a shared environment's inbox.
    test.skip(!isLocal, 'sends a real message');
    await freshIp(page);
    await page.goto('/contact');
    await id(page, 'contact-name').fill('ทดสอบ e2e');
    await id(page, 'contact-email').fill('e2e@example.com');
    await id(page, 'contact-topic-feedback').click();
    await id(page, 'contact-message').fill('ข้อความทดสอบจาก Playwright ครับ');
    const [response] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/contact')), id(page, 'contact-submit').click()]);
    expect(response.status()).toBe(201);
    await expect(id(page, 'contact-sent')).toContainText('ได้รับข้อความแล้ว');
    await expect(id(page, 'contact-sent')).toContainText('e2e@example.com');
    await shot(page, 'contact-sent');
  });
});

test.describe('phone layout', () => {
  test('/, /faq and /contact have no horizontal overflow at 360x800', async ({ page }) => {
    test.skip(page.viewportSize()!.width !== 360, 'phone size only');
    for (const path of ['/', '/faq', '/contact']) {
      await page.goto(path);
      await expect(id(page, 'site-footer')).toBeVisible();
      // Open every accordion, so long answers are measured too.
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      const result = await horizontalOverflow(page);
      expect(result.documentWidth, path).toBeLessThanOrEqual(result.width);
      expect(result.wide, path).toEqual([]);
    }
  });
});

test.describe('SEO', () => {
  const head = async (page: Page, path: string) => {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
    return (await res.text()).split('</head>')[0]!;
  };
  const meta = (html: string, attr: string, key: string) =>
    new RegExp(`<meta ${attr}="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" content="([^"]*)"`).exec(html)?.[1] ?? null;

  // Only the production build is open to search engines (EXPO_PUBLIC_ALLOW_INDEXING=true). Local,
  // CI, dev and staging builds must be closed; run with EXPECT_INDEXING=true against production.
  const production = process.env.EXPECT_INDEXING === 'true';

  test('public pages: title, description, robots, canonical and social cards in the static HTML', async ({ page }) => {
    for (const path of ['/', '/faq', '/contact']) {
      const html = await head(page, path);
      expect(html, path).toMatch(/<html lang="th"/);
      expect((html.match(/<title>/g) ?? []).length, path).toBe(1);
      expect((html.match(/<meta name="robots"/g) ?? []).length, path).toBe(1);
      expect(meta(html, 'name', 'description'), path).toBeTruthy();
      const url = new RegExp(`^https?://[^/]+${path === '/' ? '/$' : `${path}$`}`);
      const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
      if (production) {
        expect(meta(html, 'name', 'robots'), path).toBe('index, follow, max-image-preview:large');
        expect(canonical, path).toMatch(url);
      } else {
        expect(meta(html, 'name', 'robots'), path).toBe('noindex, nofollow');
        expect(canonical, path).toBeUndefined();
      }
      expect(meta(html, 'property', 'og:url'), path).toMatch(url);
      expect(meta(html, 'property', 'og:image'), path).toMatch(/^https?:\/\/[^/]+\/og\.png$/);
      expect(meta(html, 'property', 'og:image:width'), path).toBe('1200');
      expect(meta(html, 'property', 'og:image:height'), path).toBe('630');
      expect(meta(html, 'name', 'twitter:card'), path).toBe('summary_large_image');
    }
  });

  test('app screens are noindex and have no canonical URL', async ({ page }) => {
    for (const path of ['/home', '/welcome', '/exam', '/results']) {
      const html = await head(page, path);
      expect((html.match(/<meta name="robots"/g) ?? []).length, path).toBe(1);
      expect(meta(html, 'name', 'robots'), path).toBe(production ? 'noindex, follow' : 'noindex, nofollow');
      expect(html, path).not.toContain('rel="canonical"');
    }
  });

  test('robots.txt, sitemap.xml and the OG image', async ({ page }) => {
    const robots = await (await page.request.get('/robots.txt')).text();
    expect(robots).toMatch(/^User-agent: \*$/m);
    if (production) {
      // App screens stay crawlable so search engines can read their noindex tag (a blocked URL can
      // still be listed from links); they are only kept out of the sitemap.
      expect(robots.match(/^Disallow: .*$/gm)).toEqual(['Disallow: /api/']);
      expect(robots).toMatch(/^Sitemap: https:\/\/[^/]+\/sitemap\.xml$/m);
    } else {
      expect(robots.match(/^Disallow: .*$/gm)).toEqual(['Disallow: /']);
      expect(robots).not.toContain('Sitemap:');
    }

    const sitemap = await (await page.request.get('/sitemap.xml')).text();
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
    expect(locs).toEqual(expect.arrayContaining(['/', '/faq', '/contact']));
    for (const p of locs) expect(['/', '/faq', '/contact', '/privacy', '/terms']).toContain(p);

    const png = await page.request.get('/og.png');
    expect(png.headers()['content-type']).toBe('image/png');
    const body = await png.body();
    // PNG IHDR: width and height are the first two big-endian uint32s after the 16-byte header.
    expect([body.readUInt32BE(16), body.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(body.length).toBeLessThan(200_000);
  });
});
