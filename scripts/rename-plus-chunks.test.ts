import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
});
