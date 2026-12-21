-- Who finished which exam set (admin "คนทำ" column, L 2026-12-21). One row per learner and set;
-- finished_at = their latest finish. Goes with the account (user-deletion.ts).
CREATE TABLE `set_run` (
	`set_id` text NOT NULL,
	`user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`finished_at` integer NOT NULL,
	PRIMARY KEY (`set_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `set_run_finished_idx` ON `set_run` (`finished_at`);
--> statement-breakpoint
-- Who opened which lesson (admin "ผู้อ่าน" column). One row per learner and lesson; read_at = latest open.
CREATE TABLE `lesson_read` (
	`lesson_id` text NOT NULL,
	`user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`read_at` integer NOT NULL,
	PRIMARY KEY (`lesson_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `lesson_read_at_idx` ON `lesson_read` (`read_at`);
