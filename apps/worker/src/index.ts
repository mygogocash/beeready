import type { MeResponse } from '@beeready/shared';
import { Hono } from 'hono';

import { createAuth } from './auth';
import { countingD1 } from './counting-d1';
import type { Env } from './env';

/**
 * One Worker:
 * - static assets (the Expo web export in ../app/dist) are served by Workers static assets
 *   *before* this code runs, except for /api/* (see run_worker_first in wrangler.jsonc);
 * - /api/auth/* is Better Auth; /api/* is our API (Hono).
 */
const app = new Hono<{ Bindings: Env }>().basePath('/api');

// Defense in depth: Better Auth only checks Origin when cookies are present, so a cross-site page
// could POST someone else's LINE ID token (login CSRF). Browsers always send Origin on fetch POSTs.
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.env.BETTER_AUTH_URL).origin) {
      return c.json({ error: 'invalid_origin' }, 403);
    }
  }
  await next();
});

app.on(['GET', 'POST'], '/auth/*', (c) => createAuth(c.env).handler(c.req.raw));

app.get('/me', async (c) => {
  const { db, count } = countingD1(c.env.DB);
  const session = await createAuth(c.env, db).api.getSession({ headers: c.req.raw.headers });
  const body: MeResponse = session
    ? {
        user: { id: session.user.id, name: session.user.name, image: session.user.image ?? null },
        sessionSource: count() === 0 ? 'cookie-cache' : 'database',
      }
    : { user: null };
  return c.json(body, 200, { 'Cache-Control': 'private, no-store' });
});

app.get('/health', (c) => c.json({ ok: true, env: new URL(c.env.BETTER_AUTH_URL).hostname }));

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default app;
