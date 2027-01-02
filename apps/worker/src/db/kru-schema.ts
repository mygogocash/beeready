import { desc, sql } from 'drizzle-orm';
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema';

/** Free daily exam ranking (migration 0012 + 0025). */
export const freePlay = sqliteTable(
  'free_play',
  {
    round: integer('round').notNull(),
    player: text('player').notNull(),
    nickname: text('nickname').notNull(),
    education: text('education'),
    major: text('major'),
    attempt: text('attempt'),
    score: integer('score').notNull(),
    ms: integer('ms').notNull(),
    answers: text('answers').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.round, t.player] }),
    index('free_play_rank').on(t.round, desc(t.score), t.ms, t.createdAt),
    index('free_play_round_major_rank_idx').on(t.round, t.major, desc(t.score), t.ms, t.createdAt),
    index('free_play_created_at_idx').on(t.createdAt),
  ],
);

/** Unique usernames for the ครูผู้ช่วย app (migration 0015). */
export const kruUsername = sqliteTable(
  'kru_username',
  {
    handle: text('handle').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('kru_username_user_id_unique').on(t.userId)],
);

/** Device sign-in history (migration 0016). */
export const deviceLog = sqliteTable(
  'device_log',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    device: text('device').notNull(),
    city: text('city'),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
    endedBy: text('ended_by'),
  },
  (t) => [
    index('device_log_user_idx').on(t.userId, t.createdAt),
    index('device_log_ended_at_idx').on(t.endedAt).where(sql`${t.endedAt} IS NOT NULL`),
  ],
);

/** Team notes on a learner (migrations 0016 + 0017). */
export const adminNote = sqliteTable(
  'admin_note',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    author: text('author').notNull(),
    body: text('body').notNull(),
    createdAt: integer('created_at').notNull(),
    ref: text('ref'),
  },
  (t) => [
    index('admin_note_user_idx').on(t.userId, t.createdAt),
    index('admin_note_user_ref_created_idx').on(t.userId, t.ref, t.createdAt),
  ],
);

/** Support day grants (migration 0016). */
export const dayGrant = sqliteTable(
  'day_grant',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    days: integer('days').notNull(),
    reason: text('reason').notNull(),
    message: text('message'),
    author: text('author').notNull(),
    createdAt: integer('created_at').notNull(),
    until: integer('until').notNull(),
    seenAt: integer('seen_at'),
  },
  (t) => [index('day_grant_user_idx').on(t.userId, t.createdAt)],
);

/** Exam-set completion counts for admin analytics (migrations 0019 + 0025 + 0027). */
export const setRun = sqliteTable(
  'set_run',
  {
    setId: text('set_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    finishedAt: integer('finished_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.setId, t.userId] }),
    index('set_run_finished_set_idx').on(t.finishedAt, t.setId, t.userId),
    index('set_run_user_finished_idx').on(t.userId, t.finishedAt),
  ],
);

/** Lesson open counts for admin analytics (migrations 0019 + 0025 + 0027). */
export const lessonRead = sqliteTable(
  'lesson_read',
  {
    lessonId: text('lesson_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    readAt: integer('read_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.lessonId, t.userId] }),
    index('lesson_read_at_lesson_idx').on(t.readAt, t.lessonId, t.userId),
    index('lesson_read_user_read_idx').on(t.userId, t.readAt),
  ],
);

/** Learner inbox notifications (migrations 0020 + 0025 + 0027). */
export const notice = sqliteTable(
  'notice',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    go: text('go'),
    href: text('href'),
    art: text('art'),
    dedupe: text('dedupe'),
    createdAt: integer('created_at').notNull(),
    readAt: integer('read_at'),
  },
  (t) => [
    index('notice_user_idx').on(t.userId, t.createdAt),
    uniqueIndex('notice_dedupe_idx').on(t.userId, t.dedupe),
    index('notice_user_unread_idx').on(t.userId).where(sql`${t.readAt} IS NULL`),
    index('notice_user_kind_created_idx').on(t.userId, t.kind, t.createdAt),
    index('notice_created_at_idx').on(t.createdAt),
  ],
);

/** Learner notification preferences (migrations 0020 + 0025 + 0027). */
export const noticePref = sqliteTable(
  'notice_pref',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    prefs: text('prefs').notNull(),
    studyOn: integer('study_on').notNull(),
    studyMin: integer('study_min').notNull(),
    quietOn: integer('quiet_on').notNull().default(1),
    quietFromMin: integer('quiet_from_min').notNull().default(1320),
    quietToMin: integer('quiet_to_min').notNull().default(420),
    nudgeOn: integer('nudge_on').notNull().default(1),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('notice_pref_study_idx').on(t.studyOn, t.studyMin)],
);

/** Expo push notification tokens (migration 0020). */
export const pushToken = sqliteTable(
  'push_token',
  {
    token: text('token').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('push_token_user_idx').on(t.userId)],
);

/** Acquisition attribution saved once when profile is first saved (migration 0024). */
export const signupSource = sqliteTable('signup_source', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  ref: text('ref'),
  utmSource: text('utm_source'),
  utmMedium: text('utm_medium'),
  utmCampaign: text('utm_campaign'),
  createdAt: integer('created_at').notNull(),
});

/** Cookieless sign-up funnel step counts per day, event, and ref tag (migration 0024). */
export const funnelCount = sqliteTable(
  'funnel_count',
  {
    day: text('day').notNull(),
    event: text('event').notNull(),
    ref: text('ref').notNull().default(''),
    n: integer('n').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.event, t.ref] })],
);

