CREATE TABLE `kru_learner` (
	`user_id` text PRIMARY KEY NOT NULL,
	`added_at` integer NOT NULL,
	`retry_at` integer DEFAULT 0 NOT NULL
);
