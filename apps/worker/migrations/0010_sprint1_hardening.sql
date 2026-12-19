ALTER TABLE `pass` ADD `payment_intent_id` text;--> statement-breakpoint
ALTER TABLE `pass` ADD `revoked_at` integer;--> statement-breakpoint
CREATE INDEX `pass_payment_intent_idx` ON `pass` (`payment_intent_id`);--> statement-breakpoint
CREATE INDEX `promo_claim_kind_idx` ON `promo_claim` (`kind`);--> statement-breakpoint
CREATE INDEX `user_anon_updated_idx` ON `user` (`is_anonymous`, `updated_at`);--> statement-breakpoint
CREATE TABLE `email_verify_binding` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `email_verify_binding_user_idx` ON `email_verify_binding` (`user_id`);--> statement-breakpoint
CREATE TABLE `session_eviction` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`evicted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `session_eviction_at_idx` ON `session_eviction` (`evicted_at`);
