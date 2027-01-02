/**
 * Independent validator for ภาค ก question-logic catalogues (docs/question-logic/*.json).
 *
 * Implements automated checks for Issue #67 rules:
 * - Schema integrity & required per-catalogue method/question coverage
 * - 4 unique choices (ก/ข/ค/ง) per question
 * - Named real mistake (`mistakeType` + `mistakeReason`) for every wrong choice
 * - Balanced answer-position rotation across ก/ข/ค/ง (`max - min <= 1`)
 * - Uniqueness check (IDs, normalized prompts, template clones, variant stems)
 * - Leftover tool-marker hygiene (`TODO`, `FIXME`, `PLACEHOLDER`, `TBD`, `{{...}}`, etc.)
 * - Independent arithmetic verification via a safe recursive-descent parser (no eval/Function)
 * - Official reference + concise summary dual view for laws-ethics.json
 *
 * CLI: bun run scripts/verify-question-catalogues.ts
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const EXPECTED_CATALOGUE_FILES = [
  'maths-series.json',
  'maths-word-problems.json',
  'reasoning.json',
  'thai.json',
  'english.json',
  'laws-ethics.json',
] as const;

export const ANSWER_LABELS = ['ก', 'ข', 'ค', 'ง'] as const;

const VALID_KINDS = new Set(['single', 'combined', 'chained', 'reskin']);
const VALID_ANGLES = new Set(['number', 'domain', 'match', 'which-is-wrong', 'scenario']);
const VALID_OFFICIAL_SOURCES = new Set(['royal-gazette', 'ksp', 'obec', 'ocsc', 'opdc']);

const TOOL_MARKER_REGEX =
  /\b(TODO|FIXME|PLACEHOLDER|TBD|XXX|LOREM IPSUM|INSERT HERE|SAMPLE TEXT)\b|<<<|>>>|\{\{[^}]*\}\}/i;

export interface DistractorSpec {
  choiceIndex: number;
  mistakeType: string;
  mistakeReason: string;
}

export interface VariantSpec {
  variantNumber: number;
  kind: string;
  rule: string;
  exampleStem: string;
}

export interface OfficialRef {
  lawTitle: string;
  section: string;
  source: string;
  url?: string;
  summaryNote: string;
}

export interface VerifySpec {
  type: 'expr' | 'sequence' | 'fraction' | 'letter-sequence';
  expr?: string;
  sequence?: number[];
  blankIndex?: number;
  expectedNumber?: number;
  tolerance?: number;
  expectedText?: string;
  formulaNote: string;
  distractorExprs?: Record<string, string>;
}

export interface QuestionItem {
  id: string;
  kind: string;
  methodIds: string[];
  subjectId: string;
  topicId: string;
  lessonIds: string[];
  questionAngle?: string;
  prompt: string;
  choices: string[];
  answerIndex: number;
  distractors: DistractorSpec[];
  explanation: string;
  steps: string[];
  calc?: string[];
  chain?: {
    step1: { lessonId: string; methodId: string; intermediate: string; note: string };
    step2: { lessonId: string; methodId: string; finalAnswer: string; note: string };
  };
  verify?: VerifySpec;
  reskin?: {
    seedId: string;
    keptStructure: string;
    changedElements: string[];
  };
  variants?: VariantSpec[];
  fullOfficialRef?: OfficialRef;
  summary?: string;
}

export interface MethodEntry {
  id: string;
  name: string;
  nameEn?: string;
  category: string;
  pattern: string;
  whenToUse: string;
  commonMistakes: string[];
}

export interface CatalogueFile {
  schemaVersion: number;
  catalogueId: string;
  title: string;
  subjectId: string;
  partId: string;
  description: string;
  sourcePolicy: string;
  rulesCovered: number[];
  setSlicingRule?: {
    fullSetSource: string;
    perSubjectNote: string;
  };
  methods: MethodEntry[];
  questions: QuestionItem[];
}

export interface ValidationIssue {
  catalogueId: string;
  questionId?: string;
  code: string;
  message: string;
}

export interface CatalogueSummary {
  catalogueId: string;
  methods: number;
  questions: number;
  chained: number;
  combined: number;
  reskin: number;
  verifiedMath: number;
  answerCounts: [number, number, number, number];
}

export interface ValidationResult {
  issues: ValidationIssue[];
  summaries: CatalogueSummary[];
}

/**
 * Safe recursive-descent arithmetic parser supporting:
 * numbers (int/decimal), unary +/-, binary + - * / ^ (right-assoc), parentheses.
 * Rejects any unexpected character or division by zero. Never uses eval/Function.
 */
export function evalSafeArithmetic(expr: string): number {
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      let dots = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dots++;
        if (dots > 1) throw new Error(`Invalid number literal in expression: "${expr}"`);
        num += expr[i++];
      }
      tokens.push(num);
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    throw new Error(`Unsupported token "${ch}" in expression: "${expr}"`);
  }

  const MAX_DEPTH = 64;
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];
  const checkDepth = (depth: number) => {
    if (depth > MAX_DEPTH) {
      throw new Error(`Expression nesting exceeds max depth (${MAX_DEPTH}): "${expr}"`);
    }
  };

  function parseExpression(depth: number): number {
    checkDepth(depth);
    let left = parseTerm(depth);
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm(depth);
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(depth: number): number {
    let left = parsePower(depth);
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parsePower(depth);
      if (op === '/') {
        if (Math.abs(right) < 1e-15) throw new Error(`Division by zero in expression: "${expr}"`);
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower(depth: number): number {
    const base = parseUnary(depth);
    if (peek() === '^') {
      consume();
      checkDepth(depth + 1);
      const exp = parsePower(depth + 1); // right-associative
      return base ** exp;
    }
    return base;
  }

  function parseUnary(depth: number): number {
    if (peek() === '+') {
      consume();
      checkDepth(depth + 1);
      return parseUnary(depth + 1);
    }
    if (peek() === '-') {
      consume();
      checkDepth(depth + 1);
      return -parseUnary(depth + 1);
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth: number): number {
    const tok = peek();
    if (tok === undefined) throw new Error(`Unexpected end of expression: "${expr}"`);
    if (tok === '(') {
      consume();
      const val = parseExpression(depth + 1);
      if (consume() !== ')') throw new Error(`Missing closing parenthesis in expression: "${expr}"`);
      return val;
    }
    if (/^[0-9.]+$/.test(tok)) {
      consume();
      const val = Number(tok);
      if (!Number.isFinite(val)) throw new Error(`Non-finite number "${tok}" in expression: "${expr}"`);
      return val;
    }
    throw new Error(`Unexpected token "${tok}" in expression: "${expr}"`);
  }

  const value = parseExpression(0);
  if (pos !== tokens.length) {
    throw new Error(`Trailing token "${tokens[pos]}" in expression: "${expr}"`);
  }
  if (!Number.isFinite(value)) {
    throw new Error(`Expression evaluated to non-finite value: "${expr}"`);
  }
  return value;
}

export function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function extractChoiceNumber(choice: string): number | null {
  const cleaned = choice.replace(/,/g, '').trim();
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)(?:\s|$|[^\d./])/);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

export function parseFractionText(text: string): number | null {
  const match = text.trim().match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (!match) return null;
  const den = Number(match[2]);
  if (den === 0) return null;
  return Number(match[1]) / den;
}

export function promptSkeleton(prompt: string): string {
  return normalizeText(prompt).replace(/-?\d+(?:[.,]\d+)?/g, '#');
}

function scanToolMarkers(
  value: unknown,
  path: string,
  catalogueId: string,
  issues: ValidationIssue[],
  questionId?: string,
): void {
  if (typeof value === 'string') {
    const match = value.match(TOOL_MARKER_REGEX);
    if (match) {
      issues.push({
        catalogueId,
        questionId,
        code: 'tool-marker',
        message: `Leftover tool marker "${match[0]}" found at ${path}`,
      });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      const nextQid =
        path === `${catalogueId}.questions` &&
        item &&
        typeof item === 'object' &&
        typeof (item as { id?: unknown }).id === 'string'
          ? (item as { id: string }).id
          : questionId;
      scanToolMarkers(item, `${path}[${i}]`, catalogueId, issues, nextQid);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      scanToolMarkers(v, `${path}.${k}`, catalogueId, issues, questionId);
    }
  }
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function verifyDistractorExprs(
  catalogueId: string,
  q: QuestionItem,
  distractorExprs: Record<string, string>,
  tol: number,
  issues: ValidationIssue[],
): void {
  for (const [idxStr, dExpr] of Object.entries(distractorExprs)) {
    const dIdx = Number(idxStr);
    if (!Number.isInteger(dIdx) || dIdx < 0 || dIdx > 3 || dIdx === q.answerIndex) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-bad-distractor-key',
        message: `distractorExprs key "${idxStr}" must be a wrong choice index`,
      });
      continue;
    }
    try {
      const dComputed = evalSafeArithmetic(dExpr);
      const dChoiceNum = extractChoiceNumber(q.choices[dIdx] ?? '');
      if (dChoiceNum === null || Math.abs(dChoiceNum - dComputed) > tol) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-distractor-mismatch',
          message: `Distractor [${dIdx}] "${q.choices[dIdx]}" does not match distractorExpr "${dExpr}" = ${dComputed}`,
        });
      }
    } catch (err) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-bad-distractor-expr',
        message: `Failed to evaluate distractorExpr "${dExpr}": ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
}

function verifyQuestionMath(
  catalogueId: string,
  q: QuestionItem,
  issues: ValidationIssue[],
): boolean {
  const v = q.verify;
  if (!v) return false;
  const tol = v.tolerance ?? 1e-9;
  const ansChoice = q.choices[q.answerIndex] ?? '';

  if (!isNonEmptyString(v.formulaNote)) {
    issues.push({
      catalogueId,
      questionId: q.id,
      code: 'verify-missing-note',
      message: 'verify.formulaNote must be non-empty',
    });
  }

  if (v.type === 'expr') {
    if (!isNonEmptyString(v.expr)) {
      issues.push({ catalogueId, questionId: q.id, code: 'verify-missing-expr', message: 'verify.expr required for type "expr"' });
      return false;
    }
    let computed: number;
    try {
      computed = evalSafeArithmetic(v.expr);
    } catch (err) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-bad-expr',
        message: `Failed to evaluate verify.expr "${v.expr}": ${err instanceof Error ? err.message : String(err)}`,
      });
      return false;
    }
    if (typeof v.expectedNumber !== 'number' || Math.abs(computed - v.expectedNumber) > tol) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-math-mismatch',
        message: `verify.expr "${v.expr}" evaluated to ${computed}, expected ${String(v.expectedNumber)}`,
      });
      return false;
    }
    const choiceNum = extractChoiceNumber(ansChoice);
    if (choiceNum === null || Math.abs(choiceNum - computed) > tol) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-choice-mismatch',
        message: `Answer choice "${ansChoice}" (parsed ${String(choiceNum)}) does not match computed ${computed}`,
      });
      return false;
    }
    if (Array.isArray(v.sequence) && v.sequence.length > 0) {
      const idx = v.blankIndex ?? v.sequence.length - 1;
      if (idx < 0 || idx >= v.sequence.length || Math.abs(v.sequence[idx] - computed) > tol) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-sequence-mismatch',
          message: `verify.sequence[${idx}] does not match computed ${computed}`,
        });
        return false;
      }
    }
    if (v.distractorExprs) {
      verifyDistractorExprs(catalogueId, q, v.distractorExprs, tol, issues);
    }
    return true;
  }

  if (v.type === 'sequence') {
    if (!Array.isArray(v.sequence) || v.sequence.length === 0 || v.sequence.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-missing-sequence',
        message: 'sequence verify requires a non-empty array of finite numbers',
      });
      return false;
    }
    const idx = v.blankIndex ?? v.sequence.length - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= v.sequence.length) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-sequence-mismatch',
        message: `verify.blankIndex ${String(idx)} out of range for sequence length ${v.sequence.length}`,
      });
      return false;
    }
    const target = v.sequence[idx];
    if (isNonEmptyString(v.expr)) {
      let computed: number;
      try {
        computed = evalSafeArithmetic(v.expr);
      } catch (err) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-bad-expr',
          message: `Failed to evaluate sequence expr "${v.expr}": ${err instanceof Error ? err.message : String(err)}`,
        });
        return false;
      }
      if (Math.abs(computed - target) > tol) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-sequence-mismatch',
          message: `verify.expr "${v.expr}" (${computed}) does not match verify.sequence[${idx}] (${target})`,
        });
        return false;
      }
    }
    if (v.expectedNumber !== undefined && (typeof v.expectedNumber !== 'number' || !Number.isFinite(v.expectedNumber) || Math.abs(v.expectedNumber - target) > tol)) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-sequence-mismatch',
        message: `verify.expectedNumber (${String(v.expectedNumber)}) does not match verify.sequence[${idx}] (${target})`,
      });
      return false;
    }
    const choiceNum = extractChoiceNumber(ansChoice);
    if (choiceNum === null || Math.abs(choiceNum - target) > tol) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-choice-mismatch',
        message: `Answer choice "${ansChoice}" (parsed ${String(choiceNum)}) does not match verify.sequence[${idx}] (${target})`,
      });
      return false;
    }
    if (v.distractorExprs) {
      verifyDistractorExprs(catalogueId, q, v.distractorExprs, tol, issues);
    }
    return true;
  }

  if (v.type === 'fraction') {
    if (!isNonEmptyString(v.expr) || !isNonEmptyString(v.expectedText)) {
      issues.push({ catalogueId, questionId: q.id, code: 'verify-missing-fraction', message: 'fraction verify requires expr and expectedText' });
      return false;
    }
    try {
      const computed = evalSafeArithmetic(v.expr);
      const fracVal = parseFractionText(v.expectedText);
      if (fracVal === null || Math.abs(computed - fracVal) > tol) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-fraction-mismatch',
          message: `verify.expr "${v.expr}" (${computed}) != expectedText "${v.expectedText}"`,
        });
        return false;
      }
      if (ansChoice.trim() !== v.expectedText.trim()) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-choice-mismatch',
          message: `Answer choice "${ansChoice}" != expectedText "${v.expectedText}"`,
        });
        return false;
      }
    } catch (err) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-bad-expr',
        message: `Failed to evaluate fraction expr "${v.expr}": ${err instanceof Error ? err.message : String(err)}`,
      });
      return false;
    }
    return true;
  }

  if (v.type === 'letter-sequence') {
    if (!isNonEmptyString(v.expr) || !isNonEmptyString(v.expectedText)) {
      issues.push({ catalogueId, questionId: q.id, code: 'verify-missing-letter', message: 'letter-sequence verify requires expr and expectedText' });
      return false;
    }
    try {
      const pos = evalSafeArithmetic(v.expr);
      if (!Number.isInteger(pos) || pos < 1 || pos > 26) {
        issues.push({ catalogueId, questionId: q.id, code: 'verify-letter-range', message: `Letter position ${pos} out of 1..26` });
        return false;
      }
      const expectedLetter = String.fromCharCode(64 + pos);
      if (expectedLetter !== v.expectedText.trim().toUpperCase() || ansChoice.trim().toUpperCase() !== expectedLetter) {
        issues.push({
          catalogueId,
          questionId: q.id,
          code: 'verify-letter-mismatch',
          message: `Computed letter "${expectedLetter}" (pos ${pos}) does not match "${v.expectedText}" / "${ansChoice}"`,
        });
        return false;
      }
    } catch (err) {
      issues.push({
        catalogueId,
        questionId: q.id,
        code: 'verify-bad-expr',
        message: `Failed to evaluate letter expr "${v.expr}": ${err instanceof Error ? err.message : String(err)}`,
      });
      return false;
    }
    return true;
  }

  issues.push({
    catalogueId,
    questionId: q.id,
    code: 'verify-unsupported-type',
    message: `Unsupported verify.type "${String((v as { type?: unknown }).type)}"`,
  });
  return false;
}

export function validateAllCatalogues(catalogues: CatalogueFile[]): ValidationResult {
  const issues: ValidationIssue[] = [];
  const summaries: CatalogueSummary[] = [];

  const globalIds = new Set<string>();
  const globalMethodIds = new Set<string>();
  const globalPrompts = new Map<string, string>();

  // Pre-collect all method IDs across catalogues (for cross-lesson chained questions).
  for (const cat of catalogues) {
    if (Array.isArray(cat.methods)) {
      for (const m of cat.methods) {
        if (isNonEmptyString(m?.id)) globalMethodIds.add(m.id);
      }
    }
  }

  for (const cat of catalogues) {
    const cid = isNonEmptyString(cat?.catalogueId) ? cat.catalogueId : '<unknown>';

    if (cat.schemaVersion !== 1) {
      issues.push({ catalogueId: cid, code: 'schema-version', message: `Expected schemaVersion 1, got ${String(cat.schemaVersion)}` });
    }
    for (const field of ['catalogueId', 'title', 'subjectId', 'sourcePolicy', 'description'] as const) {
      if (!isNonEmptyString(cat[field])) {
        issues.push({ catalogueId: cid, code: 'missing-field', message: `Missing or empty catalogue field "${field}"` });
      }
    }
    if (cat.partId !== 'a') {
      issues.push({ catalogueId: cid, code: 'invalid-part', message: `Expected partId "a", got "${String(cat.partId)}"` });
    }
    if (!Array.isArray(cat.methods) || cat.methods.length === 0) {
      issues.push({ catalogueId: cid, code: 'missing-methods', message: 'Catalogue must contain at least one method' });
    }
    if (!Array.isArray(cat.questions) || cat.questions.length === 0) {
      issues.push({ catalogueId: cid, code: 'missing-questions', message: 'Catalogue must contain at least one question' });
    }

    // Tool marker hygiene check across whole file.
    scanToolMarkers(cat, cid, cid, issues);

    // Methods validation & uniqueness.
    const localMethodIds = new Set<string>();
    const coveredMethods = new Set<string>();
    for (const m of cat.methods ?? []) {
      if (!isNonEmptyString(m.id)) {
        issues.push({ catalogueId: cid, code: 'invalid-method', message: 'Method missing id' });
        continue;
      }
      if (localMethodIds.has(m.id)) {
        issues.push({ catalogueId: cid, code: 'duplicate-method-id', message: `Duplicate method id "${m.id}"` });
      }
      localMethodIds.add(m.id);
      for (const f of ['name', 'category', 'pattern', 'whenToUse'] as const) {
        if (!isNonEmptyString(m[f])) {
          issues.push({ catalogueId: cid, code: 'invalid-method', message: `Method "${m.id}" missing "${f}"` });
        }
      }
      if (!Array.isArray(m.commonMistakes) || m.commonMistakes.length === 0) {
        issues.push({ catalogueId: cid, code: 'invalid-method', message: `Method "${m.id}" must list commonMistakes` });
      }
    }

    // Per-catalogue required minimums.
    if (cid === 'maths-series' && (cat.methods?.length ?? 0) < 26) {
      issues.push({ catalogueId: cid, code: 'insufficient-methods', message: `maths-series requires >= 26 methods, got ${cat.methods?.length ?? 0}` });
    }

    const answerCounts: [number, number, number, number] = [0, 0, 0, 0];
    const skeletonMap = new Map<string, string>();
    const variantStems = new Set<string>();
    const angleSet = new Set<string>();
    const questionsById = new Map<string, QuestionItem>();
    let chained = 0;
    let combined = 0;
    let reskin = 0;
    let verifiedMath = 0;

    for (const q of cat.questions ?? []) {
      if (isNonEmptyString(q?.id) && !questionsById.has(q.id)) {
        questionsById.set(q.id, q);
      }
    }

    for (const q of cat.questions ?? []) {
      if (!isNonEmptyString(q.id)) {
        issues.push({ catalogueId: cid, code: 'invalid-question-id', message: 'Question missing id' });
        continue;
      }
      if (globalIds.has(q.id)) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'duplicate-question-id', message: `Duplicate question id "${q.id}"` });
      }
      globalIds.add(q.id);

      if (!VALID_KINDS.has(q.kind)) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-kind', message: `Invalid kind "${q.kind}"` });
      }
      if (q.kind === 'chained') chained++;
      if (q.kind === 'combined') combined++;
      if (q.kind === 'reskin') reskin++;

      if (!Array.isArray(q.methodIds) || q.methodIds.length === 0) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-method-ref', message: 'Question must reference at least one methodId' });
      } else {
        for (const mid of q.methodIds) {
          if (!globalMethodIds.has(mid)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'unknown-method-ref', message: `Unknown methodId "${mid}"` });
          }
          if (localMethodIds.has(mid)) coveredMethods.add(mid);
        }
        if ((q.kind === 'combined' || q.kind === 'chained') && new Set(q.methodIds).size < 2) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'insufficient-combined-methods', message: `kind "${q.kind}" requires >= 2 distinct methodIds` });
        }
      }

      if (!isNonEmptyString(q.prompt)) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'empty-prompt', message: 'Prompt must be non-empty' });
      } else {
        const normP = normalizeText(q.prompt);
        const existingId = globalPrompts.get(normP);
        if (existingId) {
          issues.push({
            catalogueId: cid,
            questionId: q.id,
            code: 'duplicate-prompt',
            message: `Duplicate prompt matches "${existingId}"`,
          });
        } else {
          globalPrompts.set(normP, q.id);
        }

        // Template clone check (skip pure numeric series that intentionally share the same Thai lead-in).
        const isNumericSeriesLead = cid === 'maths-series' && normP.startsWith('จงหาจำนวนถัดไปของอนุกรม');
        if (q.kind !== 'reskin' && !isNumericSeriesLead && normP.length >= 40) {
          const skel = promptSkeleton(q.prompt);
          const cloneOf = skeletonMap.get(skel);
          if (cloneOf) {
            issues.push({
              catalogueId: cid,
              questionId: q.id,
              code: 'template-clone',
              message: `Prompt skeleton duplicates "${cloneOf}" without being marked as reskin`,
            });
          } else {
            skeletonMap.set(skel, q.id);
          }
        }
      }

      // 4 unique choices.
      if (!Array.isArray(q.choices) || q.choices.length !== 4) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'choices-count', message: `Expected 4 choices, got ${q.choices?.length ?? 0}` });
      } else {
        const seenChoices = new Set<string>();
        for (let i = 0; i < 4; i++) {
          const c = q.choices[i];
          if (!isNonEmptyString(c)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'empty-choice', message: `Choice ${i} is empty` });
            continue;
          }
          const nc = normalizeText(c);
          if (seenChoices.has(nc)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'duplicate-choice', message: `Duplicate choice "${c}"` });
          }
          seenChoices.add(nc);
        }
      }

      // Answer index validation.
      const validAnswerIdx = Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex <= 3;
      if (!validAnswerIdx) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-answer-index', message: `answerIndex must be 0..3, got ${String(q.answerIndex)}` });
      } else {
        answerCounts[q.answerIndex]++;
      }

      // Distractors: every wrong choice MUST have a named mistake & reason (Rule 7).
      if (!Array.isArray(q.distractors) || q.distractors.length !== 3) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'distractors-count', message: `Expected 3 distractor entries, got ${q.distractors?.length ?? 0}` });
      } else if (validAnswerIdx) {
        const expectedWrong = new Set([0, 1, 2, 3].filter((idx) => idx !== q.answerIndex));
        const seenWrong = new Set<number>();
        for (const d of q.distractors) {
          if (!Number.isInteger(d.choiceIndex) || !expectedWrong.has(d.choiceIndex)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-distractor-index', message: `Invalid distractor choiceIndex ${String(d.choiceIndex)} for answerIndex ${q.answerIndex}` });
          } else if (seenWrong.has(d.choiceIndex)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'duplicate-distractor-index', message: `Duplicate distractor entry for choiceIndex ${d.choiceIndex}` });
          } else {
            seenWrong.add(d.choiceIndex);
          }
          if (!isNonEmptyString(d.mistakeType)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-mistake-type', message: `Distractor [${d.choiceIndex}] missing mistakeType` });
          }
          if (!isNonEmptyString(d.mistakeReason)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-mistake-reason', message: `Distractor [${d.choiceIndex}] missing mistakeReason` });
          }
        }
        if (seenWrong.size !== 3) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'incomplete-distractors', message: 'Not all 3 wrong choices have named mistake entries' });
        }
      }

      // Explanation & steps.
      if (!isNonEmptyString(q.explanation)) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-explanation', message: 'explanation must be non-empty' });
      }
      if (!Array.isArray(q.steps) || q.steps.length === 0) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-steps', message: 'steps must be a non-empty array' });
      }

      // Chained question checks (Rule 4).
      if (q.kind === 'chained') {
        if (!Array.isArray(q.lessonIds) || q.lessonIds.length < 2) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'chained-lessons', message: 'chained question must list at least 2 lessonIds' });
        }
        if (!q.chain?.step1 || !q.chain?.step2) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'chained-missing-spec', message: 'chained question requires chain.step1 and chain.step2' });
        } else {
          for (const [label, step] of [['step1', q.chain.step1], ['step2', q.chain.step2]] as const) {
            if (!isNonEmptyString(step.lessonId) || !isNonEmptyString(step.methodId) || !isNonEmptyString(step.note)) {
              issues.push({ catalogueId: cid, questionId: q.id, code: 'chained-incomplete-step', message: `chain.${label} missing lessonId/methodId/note` });
            }
            if (
              isNonEmptyString(q.explanation) &&
              isNonEmptyString(step.lessonId) &&
              !q.explanation.includes(step.lessonId) &&
              !(isNonEmptyString(step.methodId) && q.explanation.includes(step.methodId))
            ) {
              issues.push({ catalogueId: cid, questionId: q.id, code: 'chained-explanation-missing-lesson', message: `explanation must name ${step.lessonId} or ${step.methodId}` });
            }
          }
        }
      }

      // Re-skin checks (Rule 5).
      if (q.kind === 'reskin') {
        if (!q.reskin || !isNonEmptyString(q.reskin.seedId) || !isNonEmptyString(q.reskin.keptStructure) || !Array.isArray(q.reskin.changedElements) || q.reskin.changedElements.length < 2) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-reskin', message: 'reskin requires seedId, keptStructure, and >= 2 changedElements' });
        } else {
          const seed = questionsById.get(q.reskin.seedId);
          if (!seed) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'unknown-reskin-seed', message: `reskin seedId "${q.reskin.seedId}" not found in catalogue` });
          } else if (isNonEmptyString(q.prompt) && isNonEmptyString(seed.prompt) && normalizeText(seed.prompt) === normalizeText(q.prompt)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'reskin-identical-prompt', message: `reskin prompt must differ from seed "${seed.id}"` });
          }
        }
      }

      // Variant checks (Rule 6).
      if (q.variants !== undefined) {
        if (!Array.isArray(q.variants) || q.variants.length !== 3) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'variants-count', message: `variants must have exactly 3 entries, got ${q.variants?.length ?? 0}` });
        } else {
          const nums = new Set<number>();
          for (const vr of q.variants) {
            nums.add(vr.variantNumber);
            if (!isNonEmptyString(vr.kind) || !isNonEmptyString(vr.rule) || !isNonEmptyString(vr.exampleStem)) {
              issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-variant', message: `variant ${String(vr.variantNumber)} missing kind/rule/exampleStem` });
            } else {
              const ns = normalizeText(vr.exampleStem);
              if (ns === normalizeText(q.prompt)) {
                issues.push({ catalogueId: cid, questionId: q.id, code: 'variant-matches-seed', message: `variant ${vr.variantNumber} exampleStem duplicates seed prompt` });
              }
              if (variantStems.has(ns)) {
                issues.push({ catalogueId: cid, questionId: q.id, code: 'duplicate-variant-stem', message: `duplicate variant exampleStem "${vr.exampleStem}"` });
              }
              variantStems.add(ns);
            }
          }
          if (!nums.has(1) || !nums.has(2) || !nums.has(3)) {
            issues.push({ catalogueId: cid, questionId: q.id, code: 'variant-numbers', message: 'variants must cover variantNumber 1, 2, and 3' });
          }
        }
      }

      // Laws & ethics dual view + 5 question angles (Rule 11).
      if (cid === 'laws-ethics') {
        if (!q.questionAngle || !VALID_ANGLES.has(q.questionAngle)) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'invalid-angle', message: `laws-ethics questionAngle must be one of ${[...VALID_ANGLES].join(', ')}` });
        } else {
          angleSet.add(q.questionAngle);
        }
        if (
          !q.fullOfficialRef ||
          !isNonEmptyString(q.fullOfficialRef.lawTitle) ||
          !isNonEmptyString(q.fullOfficialRef.section) ||
          !VALID_OFFICIAL_SOURCES.has(q.fullOfficialRef.source) ||
          !isNonEmptyString(q.fullOfficialRef.summaryNote)
        ) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-official-ref', message: 'laws-ethics items require fullOfficialRef with lawTitle, section, official source, and summaryNote' });
        }
        if (!isNonEmptyString(q.summary)) {
          issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-summary', message: 'laws-ethics items require concise summary' });
        }
      }

      // Independent math verification.
      const needsMathVerify = cid === 'maths-series' || cid === 'maths-word-problems';
      if (needsMathVerify && !q.verify) {
        issues.push({ catalogueId: cid, questionId: q.id, code: 'missing-verify-spec', message: `${cid} requires independent verify block on every question` });
      } else if (q.verify && validAnswerIdx) {
        if (verifyQuestionMath(cid, q, issues)) {
          verifiedMath++;
        }
      }
    }

    // Rule 2: every method must have at least 1 own example question.
    for (const mid of localMethodIds) {
      if (!coveredMethods.has(mid)) {
        issues.push({ catalogueId: cid, code: 'uncovered-method', message: `Method "${mid}" has no example question` });
      }
    }

    // Rule 4: maths-word-problems requires >= 2 chained questions.
    if (cid === 'maths-word-problems' && chained < 2) {
      issues.push({ catalogueId: cid, code: 'insufficient-chained', message: `maths-word-problems requires >= 2 chained questions, got ${chained}` });
    }

    // Rule 11: laws-ethics must cover all 5 question angles.
    if (cid === 'laws-ethics') {
      for (const a of VALID_ANGLES) {
        if (!angleSet.has(a)) {
          issues.push({ catalogueId: cid, code: 'missing-angle', message: `laws-ethics missing questionAngle "${a}"` });
        }
      }
    }

    // Rule 8: balanced answer position rotation across ก/ข/ค/ง.
    const maxCount = Math.max(...answerCounts);
    const minCount = Math.min(...answerCounts);
    if (maxCount - minCount > 1) {
      issues.push({
        catalogueId: cid,
        code: 'unbalanced-answers',
        message: `Unbalanced answer positions ก=${answerCounts[0]}, ข=${answerCounts[1]}, ค=${answerCounts[2]}, ง=${answerCounts[3]} (spread ${maxCount - minCount} > 1)`,
      });
    }

    summaries.push({
      catalogueId: cid,
      methods: cat.methods?.length ?? 0,
      questions: cat.questions?.length ?? 0,
      chained,
      combined,
      reskin,
      verifiedMath,
      answerCounts,
    });
  }

  return { issues, summaries };
}

export function loadCataloguesFromDir(dir: string): CatalogueFile[] {
  return EXPECTED_CATALOGUE_FILES.map((file) => {
    const fullPath = resolve(dir, file);
    return JSON.parse(readFileSync(fullPath, 'utf8')) as CatalogueFile;
  });
}

function main() {
  const dirArgIndex = process.argv.indexOf('--dir');
  const dir =
    dirArgIndex >= 0 && process.argv[dirArgIndex + 1]
      ? resolve(process.argv[dirArgIndex + 1])
      : resolve(process.cwd(), 'docs/question-logic');

  const catalogues = loadCataloguesFromDir(dir);
  const result = validateAllCatalogues(catalogues);

  console.log('Question-Logic Catalogue Verification');
  console.log('-------------------------------------');
  let totalQuestions = 0;
  let totalMethods = 0;
  for (const s of result.summaries) {
    totalQuestions += s.questions;
    totalMethods += s.methods;
    const dist = ANSWER_LABELS.map((lbl, i) => `${lbl}=${s.answerCounts[i]}`).join(' ');
    console.log(
      `  ${s.catalogueId.padEnd(20)} methods=${String(s.methods).padStart(2)}  questions=${String(s.questions).padStart(2)}  ` +
        `combined=${s.combined}  chained=${s.chained}  reskin=${s.reskin}  mathVerified=${String(s.verifiedMath).padStart(2)}  [${dist}]`,
    );
  }
  console.log(`Total: ${result.summaries.length} catalogues, ${totalMethods} methods, ${totalQuestions} questions`);

  if (result.issues.length > 0) {
    console.error(`\nFAILED with ${result.issues.length} issue(s):`);
    for (const issue of result.issues) {
      const loc = issue.questionId ? `${issue.catalogueId}/${issue.questionId}` : issue.catalogueId;
      console.error(`  [${issue.code}] ${loc}: ${issue.message}`);
    }
    process.exit(1);
  }

  console.log('\nPASS (0 errors)');
}

if (import.meta.main) {
  main();
}
