CREATE TABLE `revoked_payment_intent` (
	`payment_intent_id` text PRIMARY KEY NOT NULL,
	`revoked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `r2_purge` (
	`key` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL,
	`retry_at` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `r2_purge_retry_at_idx` ON `r2_purge` (`retry_at`);
