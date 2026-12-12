CREATE TABLE `account_deletion` (
	`request_id` text PRIMARY KEY NOT NULL,
	`progress_erased` integer NOT NULL,
	`created_at` integer NOT NULL
);
