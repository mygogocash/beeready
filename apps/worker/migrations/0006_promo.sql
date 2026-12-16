CREATE TABLE `promo_claim` (
	`user_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ref` text,
	`claimed_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
