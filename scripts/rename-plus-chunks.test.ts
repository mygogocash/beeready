import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { renamePlusChunks } from './rename-plus-chunks';

describe('renamePlusChunks', () => {
  it('renames a "+" chunk and the references to it, and leaves route names alone', () => {
    const dist = mkdtempSync(join(tmpdir(), 'plus-'));
    try {
      const js = join(dist, '_expo/static/js/web');
      mkdirSync(js, { recursive: true });
      writeFileSync(join(js, '+not-found-abc.js'), 'x');
      writeFileSync(join(js, 'entry-1.js'), 'load("+not-found-abc.js");route("+not-found")');
      writeFileSync(join(dist, '404.html'), '<script src="/_expo/static/js/web/+not-found-abc.js"></script>');
      expect(renamePlusChunks(dist)).toEqual([['+not-found-abc.js', '_not-found-abc.js']]);
      expect(existsSync(join(js, '_not-found-abc.js'))).toBe(true);
      expect(existsSync(join(js, '+not-found-abc.js'))).toBe(false);
      expect(readFileSync(join(js, 'entry-1.js'), 'utf8')).toBe('load("_not-found-abc.js");route("+not-found")');
      expect(readFileSync(join(dist, '404.html'), 'utf8')).toContain('/web/_not-found-abc.js');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('does not follow symlinks when walking dist', () => {
    const dist = mkdtempSync(join(tmpdir(), 'plus-sym-'));
    const outside = mkdtempSync(join(tmpdir(), 'plus-out-'));
    try {
      const js = join(dist, '_expo/static/js/web');
      mkdirSync(js, { recursive: true });
      writeFileSync(join(outside, '+outside.js'), 'secret');
      symlinkSync(outside, join(js, 'linked-dir'));
      symlinkSync(join(outside, '+outside.js'), join(js, '+linked.js'));

      expect(renamePlusChunks(dist)).toEqual([]);
      expect(existsSync(join(outside, '+outside.js'))).toBe(true);
      expect(existsSync(join(outside, '_outside.js'))).toBe(false);
    } finally {
      rmSync(dist, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite an existing file on rename collision', () => {
    const dist = mkdtempSync(join(tmpdir(), 'plus-col-'));
    try {
      const js = join(dist, '_expo/static/js/web');
      mkdirSync(js, { recursive: true });
      writeFileSync(join(js, '+foo.js'), 'plus');
      writeFileSync(join(js, '_foo.js'), 'existing');

      expect(() => renamePlusChunks(dist)).toThrow(/overwrite/i);
      expect(readFileSync(join(js, '+foo.js'), 'utf8')).toBe('plus');
      expect(readFileSync(join(js, '_foo.js'), 'utf8')).toBe('existing');
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
