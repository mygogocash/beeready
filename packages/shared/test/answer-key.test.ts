/**
 * The answer key stays on the server. Fails if anything the browser can download carries answers:
 * - the packs in apps/app/public (what Expo copies into the site), field by field;
 * - the built site in apps/app/dist when it exists (run after `bun run build`): its packs, and every
 *   JS/HTML file searched for the explanation text of every question.
 * Also checks that the public packs are exactly toPublicPack() of the source packs in content/packs.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ANSWER_FIELDS,
  type Catalog,
  FORBIDDEN_ANSWER_FIELDS,
  type KeyedPack,
  PUBLIC_PACK_FIELDS,
  PUBLIC_QUESTION_FIELDS,
  toPublicPack,
} from '../src';

const ROOT = join(__dirname, '../../..');
const PUBLIC = join(ROOT, 'apps/app/public');
const DIST = join(ROOT, 'apps/app/dist');
const CONTENT = join(ROOT, 'content');

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full, ext);
    return ext.test(name) ? [full] : [];
  });
}

const FORBIDDEN_HTML_FIELD_RE = /\b(?:refRule|trapNote|wrongWhy|ref_rule|trap_note)\b/;

/** Paths (like "questions[3].answerIndex") of every answer field anywhere in a JSON value. */
function answerFieldPaths(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => answerFieldPaths(v, `${path}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...((FORBIDDEN_ANSWER_FIELDS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
    ...answerFieldPaths(v, `${path}.${k}`),
  ]);
}

/** Problems with one JSON file served to the browser: answer fields, or fields outside the allow-lists. */
function packProblems(file: string): string[] {
  const json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const where = relative(ROOT, file);
  const problems = answerFieldPaths(json).map((p) => `${where}: answer field ${p}`);
  if (Array.isArray(json.questions)) {
    for (const k of Object.keys(json)) {
      if (!(PUBLIC_PACK_FIELDS as readonly string[]).includes(k)) problems.push(`${where}: pack field "${k}" is not public`);
    }
    (json.questions as Record<string, unknown>[]).forEach((q, i) => {
      for (const k of Object.keys(q)) {
        if (!(PUBLIC_QUESTION_FIELDS as readonly string[]).includes(k)) problems.push(`${where}: questions[${i}].${k} is not public`);
      }
    });
  }
  return problems;
}

const catalog = JSON.parse(readFileSync(join(PUBLIC, 'packs/catalog.v1.json'), 'utf8')) as Catalog;
const packPaths = catalog.exams.flatMap((e) => [...(e.subjects ?? []).map((s) => s.pack), ...(e.mocks ?? []).map((m) => m.pack)]);
const sources = packPaths.map((p) => JSON.parse(readFileSync(join(CONTENT, p), 'utf8')) as KeyedPack);
const kruQuestionsDir = join(CONTENT, 'kru/questions');
type RawAnswerRecord = {
  id: string;
  explanation?: string;
  refRule?: string;
  trapNote?: string;
  steps?: string[];
  calc?: string[];
};
function extractAnswerTexts(q: RawAnswerRecord): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  for (const field of ['explanation', 'refRule', 'trapNote'] as const) {
    const text = q[field];
    if (typeof text === 'string' && text.trim().length > 0) out.push({ id: `${q.id}.${field}`, text });
  }
  for (const field of ['steps', 'calc'] as const) {
    const lines = q[field];
    if (!Array.isArray(lines)) continue;
    lines.forEach((line, i) => {
      if (typeof line === 'string' && line.trim().length > 0) out.push({ id: `${q.id}.${field}[${i}]`, text: line });
    });
  }
  return out;
}
const kruExplanations = existsSync(kruQuestionsDir)
  ? files(kruQuestionsDir, /\.json$/).flatMap((f) => {
      const bank = JSON.parse(readFileSync(f, 'utf8')) as { questions?: RawAnswerRecord[] };
      return (bank.questions ?? []).flatMap(extractAnswerTexts);
    })
  : [];
const explanations = [
  ...sources.flatMap((p) => p.questions.flatMap(extractAnswerTexts)),
  ...kruExplanations,
];
const requireDist = Boolean(process.env.CI && process.env.CI !== 'false' && process.env.CI !== '0');

/** How a string can appear in a bundle: as is, JSON-escaped, or with non-ASCII as \uXXXX escapes. */
function spellings(s: string): string[] {
  const json = JSON.stringify(s).slice(1, -1);
  const ascii = json.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return [...new Set([s, json, ascii, ascii.replace(/\\u([0-9a-f]{4})/g, (_m, h: string) => `\\u${h.toUpperCase()}`)])];
}

describe('packs served to the browser', () => {
  it('carry no answers or explanations (apps/app/public)', () => {
    const served = files(PUBLIC, /\.json$/);
    expect(served.length).toBeGreaterThan(packPaths.length);
    expect(served.flatMap(packProblems)).toEqual([]);
  });

  it('detects an answer field (the check itself works)', () => {
    expect(answerFieldPaths({ questions: [{ id: 'x', choices: [], answerIndex: 1 }] })).toEqual(['.questions[0].answerIndex']);
    expect(answerFieldPaths({ a: { b: [{ explanation: 'why' }] } })).toEqual(['.a.b[0].explanation']);
    expect(answerFieldPaths({ questions: [{ refRule: 'ม.10', trapNote: 'ระวัง' }] })).toEqual([
      '.questions[0].refRule',
      '.questions[0].trapNote',
    ]);
    expect(answerFieldPaths({ questions: [{ ref_rule: 'ม.10', trap_note: 'ระวัง', wrongWhy: { 0: 'ผิด' } }] })).toEqual([
      '.questions[0].ref_rule',
      '.questions[0].trap_note',
      '.questions[0].wrongWhy',
    ]);
  });

  it('excludes refRule/trapNote/wrongWhy from PUBLIC_QUESTION_FIELDS and includes them in forbidden checks', () => {
    const pubFields = PUBLIC_QUESTION_FIELDS as readonly string[];
    const answerFields = ANSWER_FIELDS as readonly string[];
    const forbiddenFields = FORBIDDEN_ANSWER_FIELDS as readonly string[];
    for (const field of ['refRule', 'trapNote', 'wrongWhy', 'ref_rule', 'trap_note']) {
      expect(pubFields).not.toContain(field);
      expect(forbiddenFields).toContain(field);
    }
    expect(answerFields).toContain('refRule');
    expect(answerFields).toContain('trapNote');
  });

  it('extracts steps and calc texts from keyed questions', () => {
    expect(
      extractAnswerTexts({
        id: 'q-step',
        explanation: 'concept',
        steps: ['step one', '  '],
        calc: ['2 + 2 = 4'],
      }),
    ).toEqual([
      { id: 'q-step.explanation', text: 'concept' },
      { id: 'q-step.steps[0]', text: 'step one' },
      { id: 'q-step.calc[0]', text: '2 + 2 = 4' },
    ]);
  });

  it('are exactly the public copy of content/packs (run `bun run packs` after editing content)', () => {
    packPaths.forEach((path, i) => {
      const served = JSON.parse(readFileSync(join(PUBLIC, path), 'utf8'));
      expect(served, path).toEqual(toPublicPack(sources[i]!));
    });
    const listed = new Set(packPaths.map((p) => join(PUBLIC, p)));
    const extra = files(join(PUBLIC, 'packs'), /\.json$/).filter((f) => !listed.has(f) && !f.endsWith('catalog.v1.json'));
    expect(extra.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it('keep every question and choice of the source', () => {
    for (const source of sources) {
      const pub = toPublicPack(source);
      expect(pub.questions.map((q) => [q.id, q.choices])).toEqual(source.questions.map((q) => [q.id, q.choices]));
      for (const q of pub.questions) for (const f of ANSWER_FIELDS) expect(f in q, `${q.id}.${f}`).toBe(false);
    }
  });
});

if (requireDist && !existsSync(DIST)) {
  describe('built site (apps/app/dist)', () => {
    it('must exist when CI is set', () => {
      expect(existsSync(DIST), 'apps/app/dist is missing under CI; run `bun run build` before scanning').toBe(true);
    });
  });
}

describe.skipIf(!existsSync(DIST))('built site (apps/app/dist)', () => {
  it('excludes dev-only /kru/ui-kit.html from the production web export', () => {
    expect(existsSync(join(DIST, 'kru/ui-kit.html'))).toBe(false);
  });

  it('serves no pack with answers', () => {
    expect(files(DIST, /\.json$/).flatMap(packProblems)).toEqual([]);
  });

  it('contains no refRule/trapNote fields in built HTML payloads', () => {
    const htmlLeaks = files(DIST, /\.html$/).flatMap((f) => {
      const body = readFileSync(f, 'utf8');
      const match = FORBIDDEN_HTML_FIELD_RE.exec(body);
      return match ? [`${match[0]} in ${relative(ROOT, f)}`] : [];
    });
    expect(htmlLeaks).toEqual([]);
  });

  it('has no explanation text in any script or page', () => {
    expect(kruExplanations.length).toBeGreaterThan(0);
    const texts = files(DIST, /\.(js|html)$/).map((f) => ({ f, body: readFileSync(f, 'utf8') }));
    expect(texts.length).toBeGreaterThan(0);
    // Positive control: catalog text that is bundled must be found by the same search.
    const unitDescription = catalog.exams[0]!.subjects![0]!.units[0]!.description;
    expect(texts.some(({ body }) => spellings(unitDescription).some((s) => body.includes(s))), 'catalog text in the bundle').toBe(true);
    const joined = texts.map(({ body }) => body).join('\0');
    const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const allForms = [...new Set(explanations.flatMap(({ text }) => spellings(text)))];
    const leaks =
      allForms.length > 0 && new RegExp(allForms.map(escapeRegExp).join('|')).test(joined)
        ? explanations.flatMap(({ id, text }) => {
            const forms = spellings(text);
            if (!forms.some((s) => joined.includes(s))) return [];
            return texts.filter(({ body }) => forms.some((s) => body.includes(s))).map(({ f }) => `${id} in ${relative(ROOT, f)}`);
          })
        : [];
    expect(leaks).toEqual([]);
  }, 30_000);
});
