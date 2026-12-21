-- Admin learner page (L, 2026-12-21). Every row goes with the account (ON DELETE cascade, and
-- user-deletion.ts PER_USER_TABLES).
-- device_log: every sign-in (one row per session), kept after sign-out so the team sees the
-- device history; the session table itself loses the row on sign-out. Only a short device label
-- and the city Cloudflare reports are kept, no IP address.
CREATE TABLE `device_log` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`device` text NOT NULL,
	`city` text,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	`ended_by` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `device_log_user_idx` ON `device_log` (`user_id`, `created_at`);
--> statement-breakpoint
-- admin_note: notes the team writes about a learner (team only).
CREATE TABLE `admin_note` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`author` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `admin_note_user_idx` ON `admin_note` (`user_id`, `created_at`);
--> statement-breakpoint
-- day_grant: days the team added (a pass row with plan 'grant' and amount 0 carries the access).
-- reason = team only; message = shown to the learner (app + email).
CREATE TABLE `day_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`days` integer NOT NULL,
	`reason` text NOT NULL,
	`message` text,
	`author` text NOT NULL,
	`created_at` integer NOT NULL,
	`until` integer NOT NULL,
	`seen_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `day_grant_user_idx` ON `day_grant` (`user_id`, `created_at`);
