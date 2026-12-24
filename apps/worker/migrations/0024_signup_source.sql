-- Where an account came from (the ?ref= tag of the QR code or link, and UTM tags), saved once when
-- the profile is first saved. Additive: old code ignores the table.
CREATE TABLE `signup_source` (
	`user_id` text PRIMARY KEY NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`ref` text,
	`utm_source` text,
	`utm_medium` text,
	`utm_campaign` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
-- Cookieless step counts for the sign-up funnel: one row per day, step and ref tag. No user, no
-- device and no address is stored, only how many times the step was reached.
CREATE TABLE `funnel_count` (
	`day` text NOT NULL,
	`event` text NOT NULL,
	`ref` text NOT NULL DEFAULT '',
	`n` integer NOT NULL DEFAULT 0,
	PRIMARY KEY (`day`, `event`, `ref`)
);
