/**
 * What the browser downloads from the content bucket (cloudflare.config.ts sends /packs/* to the
 * Worker before static assets):
 * - GET /packs/catalog.json: the live catalog (exam structure, units, pack paths). The app keeps a
 *   copy on the device and revalidates it on every start (ETag per catalog version).
 * - GET /packs/<exam>/<name>.v<N>.json: a public pack, read from the bucket's public/ prefix only.
 *   Versions are immutable and old ones stay, so a device on an older catalog still gets its packs.
 *   A publish names new packs after its catalog version, so a pack is served only when that
 *   version is a completed release (content.ts, isReleased).
 * Nothing here reads keyed/ objects, and a public object that carries an answer field is refused.
 */
import { answerFieldPaths, isPackPath, packPathVersion, publicPackKey } from '@beeready/shared';

import { currentContent, isContentUnavailable, isReleased, readPublicObject, requestedContent } from './content';
import type { Env } from './env';

export const CATALOG_PATH = '/packs/catalog.json';
/** Public packs: as the static files were served before the move (public/_headers). */
const PACK_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function respond(request: Request, body: string, etag: string, cacheControl: string): Response {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl, ETag: etag };
  const match = request.headers.get('If-None-Match');
  if (match && match.split(',').some((tag) => tag.trim() === etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}

export async function servePacks(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'method_not_allowed' }, { Allow: 'GET, HEAD' });
  const path = new URL(request.url).pathname;
  try {
    if (path === CATALOG_PATH) {
      const version = new URL(request.url).searchParams.get('v');
      const content = version === null ? await currentContent(env) : await requestedContent(env, version);
      if (!content) return json(404, { error: 'not_found' });
      if (answerFieldPaths(content.catalog).length) return json(503, { error: 'content_unavailable' }, { 'Retry-After': '30' });
      return respond(request, JSON.stringify(content.catalog), `"catalog-v${content.version}"`, version === null ? 'no-cache' : PACK_CACHE);
    }
    if (!isPackPath(path) || !(await isReleased(env, packPathVersion(path)!))) return json(404, { error: 'not_found' });
    const key = publicPackKey(path);
    const text = await readPublicObject(env, key);
    if (text === null) return json(404, { error: 'not_found' });
    // Defense in depth: the publish writes these through toPublicPack(), but never serve a key.
    const leaked = answerFieldPaths(JSON.parse(text));
    if (leaked.length) {
      console.error(JSON.stringify({ event: 'public_pack_has_answers', path, fields: leaked.length }));
      return json(500, { error: 'pack_unavailable' });
    }
    return respond(request, text, `"${await sha1(text)}"`, PACK_CACHE);
  } catch (e) {
    if (!isContentUnavailable(e) && !(e instanceof SyntaxError)) throw e;
    console.error(JSON.stringify({ event: 'content_unavailable', path }));
    return json(503, { error: 'content_unavailable' }, { 'Retry-After': '30' });
  }
}

async function sha1(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
