CREATE TABLE `contact_message` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`topic` text NOT NULL,
	`name` text,
	`email` text NOT NULL,
	`message` text NOT NULL,
	`user_id` text,
	`ip_hash` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contact_message_ip_created_idx` ON `contact_message` (`ip_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `contact_message_created_idx` ON `contact_message` (`created_at`);