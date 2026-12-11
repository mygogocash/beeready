CREATE TABLE `guest_purge` (
	`user_id` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL
);
