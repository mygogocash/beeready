/**
 * The AI tutor behind "อธิบายเพิ่ม" (explain) and "ยกตัวอย่าง" (example), POST /api/tutor.
 *
 * - Claude writes the text through Cloudflare AI Gateway (TUTOR_GATEWAY_URL: the gateway "beeready"
 *   in the GoGoCash account), which logs each call and shows the spend. The gateway's own cache is
 *   skipped: D1 is the cache, and deleting a D1 row must really generate a new text.
 * - A text depends only on the question, its pack version, the kind and PROMPT_VERSION, so it is
 *   generated once and stored in D1 (`tutor_answers`) for every learner. The TutorGenerator Durable
 *   Object (tutor-do.ts) makes concurrent first requests for one key share a single generation.
 * - The prompt holds one question with its answer key and explanation. It is built here, on the
 *   server; the browser never sees it, and the route answers only after the user has been shown
 *   that question's answer (see UserProgress.hasRevealed).
 * - The tutor is on only when the ANTHROPIC_API_KEY secret exists (tutorEnabled), like Google sign-in.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { TutorKind } from '@beeready/shared';

import type { QuestionContext } from './content';
import type { Env } from './env';

/**
 * Bump when the prompt, the model, the effort or the output rules change. The cache key includes it,
 * so every question is generated again on its next request (old rows stay until deleted).
 */
export const PROMPT_VERSION = 1;
/** Each text is written once and read by every learner, so quality (Thai, step-by-step maths) beats price. */
export const TUTOR_MODEL = 'claude-opus-5-5';
const TUTOR_EFFORT = 'high' as const;
const MAX_TOKENS = 16_000;
/** Per attempt; the SDK retries once on a timeout, a connection error, a 429 or a 5xx. */
const TIMEOUT_MS = 45_000;
/** If Claude declines (stop_reason "refusal"), the API reruns the request on the recommended fallback model. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MIN_TEXT = 20;
const MAX_TEXT = 6_000;
const CHOICE_LETTERS = ['ก', 'ข', 'ค', 'ง', 'จ'];

export function tutorEnabled(env: Pick<Env, 'ANTHROPIC_API_KEY'>): boolean {
  return !!env.ANTHROPIC_API_KEY?.trim();
}

export interface TutorKey {
  questionId: string;
  packVersion: number;
  kind: TutorKind;
  promptVersion: number;
}

export function tutorKey(ctx: QuestionContext, kind: TutorKind): TutorKey {
  return { questionId: ctx.question.id, packVersion: ctx.packVersion, kind, promptVersion: PROMPT_VERSION };
}

/** Name of the TutorGenerator object for a key: one object per key, so one generation per key. */
export function tutorKeyName(key: TutorKey): string {
  return `${key.questionId}|v${key.packVersion}|${key.kind}|p${key.promptVersion}`;
}

export async function readTutorAnswer(db: D1Database, key: TutorKey): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT text FROM tutor_answers WHERE question_id = ? AND pack_version = ? AND kind = ? AND prompt_version = ?`,
    )
    .bind(key.questionId, key.packVersion, key.kind, key.promptVersion)
    .first<{ text: string }>();
  return row?.text ?? null;
}

export async function saveTutorAnswer(db: D1Database, key: TutorKey, gen: GeneratedAnswer, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO tutor_answers (question_id, pack_version, kind, prompt_version, text, model, agrees_with_key,
         input_tokens, output_tokens, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (question_id, pack_version, kind, prompt_version) DO NOTHING`,
    )
    .bind(
      key.questionId,
      key.packVersion,
      key.kind,
      key.promptVersion,
      gen.text,
      gen.model,
      gen.agreesWithKey ? 1 : 0,
      gen.inputTokens,
      gen.outputTokens,
      now,
    )
    .run();
}

// ---- prompt ---------------------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are ผึ้งติว, the friendly tutor inside BeeReady, an app where Thai learners practise for the ก.พ. ภาค ก exam (the Thai civil-service general exam, bachelor's level). Learners read on a phone.

The learner has just answered the question in <question> and has been shown the answer key and the short explanation. They tapped a button asking for more help; <task> says which one. In the question, **double asterisks** mark the key term.

How to write:
- Write in Thai, warm and encouraging, like a patient tutor: polite, simple words, no ครับ or ค่ะ, addressing the learner as "คุณ" only when needed. Do not greet, do not introduce yourself and do not repeat the whole question.
- Keep it short: about 120-200 Thai words, so it fits on a phone without much scrolling.
- For maths, number series, tables, conditions and logic, show the working as numbered steps, one step per line, with the actual numbers.
- For English questions, quote English words and sentences in English and explain in Thai.
- Plain text only. Separate paragraphs with one blank line. Write numbered steps as lines starting "1." "2." and so on, and short lists as lines starting "• ". You may wrap up to three key terms in **double asterisks**. No headings, tables, code blocks, links, emoji or LaTeX; write maths with plain symbols such as + − × ÷ = ² √.

Accuracy:
- <answer_key> is the official answer. Explain why it is right, and never present another choice as the correct one.
- Stay with the question, its choices, the answer key and the explanation. Do not add facts the question does not need, and never invent section numbers, dates, names or statistics. For laws and civil-service rules, rely only on what the explanation says.
- If you are not sure about a point, or you think the key or the explanation may be wrong, do not argue for another answer. Say so plainly in one short sentence at the end, for example "ส่วนนี้ผู้ช่วย AI ไม่แน่ใจ แนะนำให้ตรวจสอบกับเฉลยหรือแหล่งอ้างอิงอีกครั้ง", and set agrees_with_key to false. Otherwise set agrees_with_key to true.

Reply with JSON: "text" is your Thai answer formatted as above, and "agrees_with_key" is true or false.`;

const TASKS: Record<TutorKind, string> = {
  explain: `<task>อธิบายเพิ่ม</task>
Explain this question more deeply than the short explanation: the rule or idea it tests, how to reach the answer step by step, and briefly why the most tempting wrong choice is wrong. End with one short tip, starting "เคล็ดลับ:", for spotting or solving this type of question quickly in the exam.`,
  example: `<task>ยกตัวอย่าง</task>
Write ONE new practice question that tests the same skill at the same level, with different numbers, words or situation (not a copy of this question). Put its choices on separate lines labelled ก. ข. ค. ง., then the working as numbered steps, then the answer on its own line starting "คำตอบ:". Check your example carefully: exactly one choice must be correct. A worked example may run to about 250 Thai words. For laws and civil-service rules, build the example only from the rule stated in the explanation.`,
};

/** JSON schema of the reply (structured outputs), so the text and the flag arrive separately. */
const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'The Thai answer for the learner, formatted as the system prompt says.' },
    agrees_with_key: {
      type: 'boolean',
      description: 'False when unsure, or when the answer key or the explanation may be wrong.',
    },
  },
  required: ['text', 'agrees_with_key'],
  additionalProperties: false,
} as const;

export interface TutorPrompt {
  system: string;
  user: string;
}

/** The prompt for one question: only this question's fields, from the bundled pack. */
export function buildTutorPrompt(ctx: QuestionContext, kind: TutorKind): TutorPrompt {
  const q = ctx.question;
  const lines: string[] = ['<question>'];
  if (ctx.subjectTitle) lines.push(`วิชา: ${ctx.subjectTitle}`);
  if (ctx.topicTitle) lines.push(`หัวข้อ: ${ctx.topicTitle}`);
  if (q.passage) lines.push('<passage>', q.passage, '</passage>');
  if (q.table) {
    lines.push('<table>');
    if (q.table.caption) lines.push(q.table.caption);
    lines.push(q.table.header.join(' | '), ...q.table.rows.map((r) => r.join(' | ')), '</table>');
  }
  lines.push('<prompt>', q.prompt, '</prompt>', '<choices>');
  q.choices.forEach((c, i) => lines.push(`${CHOICE_LETTERS[i] ?? i + 1}. ${c}`));
  lines.push('</choices>', '</question>');
  lines.push(`<answer_key>${CHOICE_LETTERS[q.answerIndex] ?? q.answerIndex + 1}. ${q.choices[q.answerIndex]}</answer_key>`);
  lines.push('<explanation>', q.explanation, '</explanation>', '', TASKS[kind]);
  return { system: SYSTEM_PROMPT, user: lines.join('\n') };
}

// ---- generation -----------------------------------------------------------------------------------

export interface GeneratedAnswer {
  text: string;
  model: string;
  agreesWithKey: boolean;
  inputTokens: number;
  outputTokens: number;
}

export type TutorFailure = 'refused' | 'truncated' | 'invalid_output' | 'upstream';

export class TutorGenerationError extends Error {
  constructor(
    readonly reason: TutorFailure,
    /** HTTP status from the API or the gateway, when there was one. */
    readonly status?: number,
  ) {
    super(`tutor generation failed: ${reason}${status ? ` (${status})` : ''}`);
    this.name = 'TutorGenerationError';
  }
}

/** Trims the model's text and drops what the app does not render (trailing spaces, heading marks, extra blank lines). */
export function cleanTutorText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, '').replace(/^#{1,6}\s+/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Asks Claude, through AI Gateway, for one tutor text. Throws TutorGenerationError. */
export async function generateTutorAnswer(env: Env, ctx: QuestionContext, kind: TutorKind): Promise<GeneratedAnswer> {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new TutorGenerationError('upstream');
  const key = tutorKey(ctx, kind);
  const gatewayHeaders: Record<string, string | null> = {
    // AI Gateway reads the Anthropic key from x-api-key only, not from the `Authorization: Bearer`
    // header this SDK sends by default (API version 2026-10-21), so send x-api-key and drop the other.
    'x-api-key': apiKey,
    Authorization: null,
    // D1 is the cache. A gateway cache hit would bring back a text an admin deleted to regenerate it.
    'cf-aig-skip-cache': 'true',
    // Shown next to each request in the gateway's logs (at most 5 fields; no user data).
    'cf-aig-metadata': JSON.stringify({
      app: 'beeready-tutor',
      questionId: key.questionId,
      kind,
      packVersion: key.packVersion,
      promptVersion: key.promptVersion,
    }),
  };
  // Only when the gateway has "Authenticated Gateway" on.
  const gatewayToken = env.AI_GATEWAY_TOKEN?.trim();
  if (gatewayToken) gatewayHeaders['cf-aig-authorization'] = `Bearer ${gatewayToken}`;

  const { default: AnthropicCtor } = await import('@anthropic-ai/sdk');
  const client = new AnthropicCtor({
    apiKey,
    baseURL: env.TUTOR_GATEWAY_URL,
    timeout: TIMEOUT_MS,
    maxRetries: 1,
    defaultHeaders: gatewayHeaders,
    // Looked up on each call (not captured once), so the global fetch is always the current one.
    fetch: (input, init) => fetch(input, init),
  });
  const prompt = buildTutorPrompt(ctx, kind);

  let response: Anthropic.Beta.Messages.BetaMessage;
  try {
    response = await client.beta.messages.create({
      model: TUTOR_MODEL,
      max_tokens: MAX_TOKENS,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      // Thinking is always on (adaptive) for this model; effort sets how much it reasons.
      output_config: { effort: TUTOR_EFFORT, format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    });
  } catch (e) {
    if (e instanceof AnthropicCtor.APIError) throw new TutorGenerationError('upstream', e.status);
    throw new TutorGenerationError('upstream');
  }

  // Check the stop reason before reading the content: a refusal (from the whole fallback chain) or a
  // cut-off reply is never stored.
  if (response.stop_reason === 'refusal') throw new TutorGenerationError('refused');
  if (response.stop_reason === 'max_tokens') throw new TutorGenerationError('truncated');
  const json = response.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new TutorGenerationError('invalid_output');
  }
  const out = parsed as { text?: unknown; agrees_with_key?: unknown };
  if (typeof out.text !== 'string' || typeof out.agrees_with_key !== 'boolean') {
    throw new TutorGenerationError('invalid_output');
  }
  const text = cleanTutorText(out.text);
  if (text.length < MIN_TEXT || text.length > MAX_TEXT) throw new TutorGenerationError('invalid_output');
  return {
    text,
    model: response.model,
    agreesWithKey: out.agrees_with_key,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}
