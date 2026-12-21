-- Notifications (L, 2026-12-21): the learner's inbox, their settings and their phones' push tokens.
-- All go with the account (user-deletion.ts).
CREATE TABLE `notice` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`go` text,
	`href` text,
	`art` text,
	-- One notice per event ("dates:kru-2570-apply:7", "trial:2027-01-18:3"): the scheduled job and a retried event never send twice.
	`dedupe` text,
	`created_at` integer NOT NULL,
	`read_at` integer
);
--> statement-breakpoint
CREATE INDEX `notice_user_idx` ON `notice` (`user_id`, `created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `notice_dedupe_idx` ON `notice` (`user_id`, `dedupe`);
--> statement-breakpoint
CREATE TABLE `notice_pref` (
	`user_id` text PRIMARY KEY NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	-- NoticePrefs as JSON; study_on/study_min copy the study reminder so the job can find who is due.
	`prefs` text NOT NULL,
	`study_on` integer NOT NULL,
	`study_min` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notice_pref_study_idx` ON `notice_pref` (`study_on`, `study_min`);
--> statement-breakpoint
CREATE TABLE `push_token` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`platform` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `push_token_user_idx` ON `push_token` (`user_id`);
