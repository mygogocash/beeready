-- Unique usernames for the ครูผู้ช่วย app (L, 2026-12-20). One row per learner; the handle is
-- stored in lower case and is the primary key, so two learners can never hold the same one.
-- The row goes with the account (ON DELETE cascade).
CREATE TABLE `kru_username` (
	`handle` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `kru_username_user_id_unique` ON `kru_username` (`user_id`);
