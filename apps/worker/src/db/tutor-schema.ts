import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The AI tutor's answers (src/tutor.ts), shared by every learner. A text depends only on the question,
 * its pack version, the kind (explain / example) and the prompt version, so it is generated once per
 * key and reused. Deleting a row makes the next request generate it again.
 */
export const tutorAnswers = sqliteTable(
  'tutor_answers',
  {
    questionId: text('question_id').notNull(),
    packVersion: integer('pack_version').notNull(),
    kind: text('kind').notNull(),
    promptVersion: integer('prompt_version').notNull(),
    text: text('text').notNull(),
    /** The model that wrote it (a refusal fallback can answer with another model). */
    model: text('model').notNull(),
    /** 0 when the model said it was unsure or that the key might be wrong: worth a look by an editor. */
    agreesWithKey: integer('agrees_with_key').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.questionId, t.packVersion, t.kind, t.promptVersion] })],
);
