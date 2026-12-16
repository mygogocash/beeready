CREATE TABLE `pass` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan` text NOT NULL,
	`amount_thb` integer NOT NULL,
	`created_at` integer NOT NULL,
	`starts_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pass_user_id_idx` ON `pass` (`user_id`);--> statement-breakpoint
CREATE INDEX `pass_plan_idx` ON `pass` (`plan`);--> statement-breakpoint
CREATE TABLE `pass_sale` (
	`id` text PRIMARY KEY NOT NULL,
	`plan` text NOT NULL,
	`amount_thb` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
DROP TABLE `billing`;--> statement-breakpoint
DROP TABLE `stripe_event`;