/**
 * TutorGenerator: one Durable Object per tutor cache key (tutorKeyName: question, pack version, kind,
 * prompt version). Every request for a key that missed the D1 cache comes here, and an object runs
 * one request at a time between awaits, so the first request starts the generation and the others
 * that arrive meanwhile wait for the same promise. Claude is asked once per key, however many
 * learners tap the button at the same moment.
 *
 * The object stores nothing itself: the text goes to D1 (tutor_answers), where the Worker reads it
 * on later requests without coming here.
 */
import { type TutorKind, isTutorKind } from '@beeready/shared';
import { DurableObject } from 'cloudflare:workers';

import { questionContext } from './content';
import type { Env } from './env';
import {
  type TutorFailure,
  TutorGenerationError,
  generateTutorAnswer,
  readTutorAnswer,
  saveTutorAnswer,
  tutorEnabled,
  tutorKey,
  tutorKeyName,
} from './tutor';

export type TutorResult =
  | { text: string; generated: boolean }
  | { error: 'unknown_question' | 'tutor_disabled' | TutorFailure };

export class TutorGenerator extends DurableObject<Env> {
  /** Generations in progress, by key name. An object serves one key, so this holds at most one. */
  private readonly inflight = new Map<string, Promise<TutorResult>>();

  async answer(questionId: string, kind: TutorKind): Promise<TutorResult> {
    const ctx = questionContext(questionId);
    if (!ctx || !isTutorKind(kind)) return { error: 'unknown_question' };
    if (!tutorEnabled(this.env)) return { error: 'tutor_disabled' };
    const key = tutorKey(ctx, kind);
    const name = tutorKeyName(key);
    let pending = this.inflight.get(name);
    if (!pending) {
      pending = this.generate(questionId, kind).finally(() => this.inflight.delete(name));
      this.inflight.set(name, pending);
    }
    return pending;
  }

  private async generate(questionId: string, kind: TutorKind): Promise<TutorResult> {
    const ctx = questionContext(questionId)!;
    const key = tutorKey(ctx, kind);
    // Another request may have finished a generation after the Worker's cache read.
    const cached = await readTutorAnswer(this.env.DB, key);
    if (cached) return { text: cached, generated: false };
    const started = Date.now();
    let gen;
    try {
      gen = await generateTutorAnswer(this.env, ctx, kind);
    } catch (e) {
      const failure = e instanceof TutorGenerationError ? e : new TutorGenerationError('upstream');
      console.log(
        JSON.stringify({ event: 'tutor_failed', ...key, reason: failure.reason, status: failure.status ?? null, ms: Date.now() - started }),
      );
      return { error: failure.reason };
    }
    let saved = true;
    try {
      await saveTutorAnswer(this.env.DB, key, gen, Date.now());
    } catch {
      // The learner still gets the text; the next request generates it again.
      saved = false;
    }
    // IDs and counts only: no user and no text. agreesWithKey false = worth an editor's look.
    console.log(
      JSON.stringify({
        event: 'tutor_generated',
        ...key,
        model: gen.model,
        agreesWithKey: gen.agreesWithKey,
        inputTokens: gen.inputTokens,
        outputTokens: gen.outputTokens,
        ms: Date.now() - started,
        saved,
      }),
    );
    return { text: gen.text, generated: true };
  }
}
