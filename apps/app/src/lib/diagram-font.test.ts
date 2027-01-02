// @ts-nocheck: bun:test types are not installed for the Expo app tsc; this file only runs under `bun test`.
import { afterEach, expect, test } from 'bun:test';

import { diagramFontCss, toBase64, withFont } from './diagram-font';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('the font goes right after the opening svg tag, and nothing changes without one', () => {
  expect(withFont('<svg viewBox="0 0 1 1"><text>ก</text></svg>', 'X{}')).toBe('<svg viewBox="0 0 1 1"><style>X{}</style><text>ก</text></svg>');
  expect(withFont('<svg><g/></svg>', '')).toBe('<svg><g/></svg>');
});

test('base64 is right for files longer than one chunk', () => {
  const bytes = Uint8Array.from({ length: 20_000 }, (_, i) => i % 256);
  expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
});

test('a failed load gives a plain picture and is tried again; a good one is fetched once', async () => {
  let calls = 0;
  globalThis.fetch = (async () => (calls++, new Response('no', { status: 503 }))) as unknown as typeof fetch;
  expect(await diagramFontCss()).toBe('');
  globalThis.fetch = (async () => (calls++, new Response(new Uint8Array([1, 2, 3])))) as unknown as typeof fetch;
  calls = 0;
  const css = await diagramFontCss();
  expect(css).toContain('font-weight:400');
  expect(css).toContain('font-weight:700');
  expect(await diagramFontCss()).toBe(css);
  expect(calls).toBe(2);
});
