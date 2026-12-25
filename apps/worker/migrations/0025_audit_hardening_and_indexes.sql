-- Audit hardening and secondary/partial indexes (strictly additive & safe for live Worker).
ALTER TABLE `pp_order` ADD COLUMN `slip_ref_hash` text;
--> statement-breakpoint
ALTER TABLE `notice_pref` ADD COLUMN `quiet_on` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `notice_pref` ADD COLUMN `quiet_from_min` integer DEFAULT 1320 NOT NULL;
--> statement-breakpoint
ALTER TABLE `notice_pref` ADD COLUMN `quiet_to_min` integer DEFAULT 420 NOT NULL;
--> statement-breakpoint
DELETE FROM `account` WHERE rowid NOT IN (SELECT MIN(rowid) FROM `account` GROUP BY `provider_id`, `account_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `account_provider_account_idx` ON `account` (`provider_id`, `account_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_user_revoked_expires_idx` ON `pass` (`user_id`, `revoked_at`, `expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_slip_at_idx` ON `pass` (`slip_at`) WHERE `slip_key` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_created_at_idx` ON `pass` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `set_run_user_finished_idx` ON `set_run` (`user_id`, `finished_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `lesson_read_user_read_idx` ON `lesson_read` (`user_id`, `read_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `kru_learner_added_at_idx` ON `kru_learner` (`added_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `kru_learner_retry_added_idx` ON `kru_learner` (`retry_at`, `added_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `verification_expires_at_idx` ON `verification` (`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `email_verify_binding_expires_at_idx` ON `email_verify_binding` (`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_deletion_created_at_idx` ON `account_deletion` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_expires_at_idx` ON `session` (`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_user_expires_created_idx` ON `session` (`user_id`, `expires_at`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `free_play_round_major_rank_idx` ON `free_play` (`round`, `major`, `score` DESC, `ms`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pp_order_status_created_idx` ON `pp_order` (`status`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `promo_claim_kind_promo_idx` ON `promo_claim` (`kind`, `promo_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `notice_user_unread_idx` ON `notice` (`user_id`) WHERE `read_at` IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `notice_user_kind_created_idx` ON `notice` (`user_id`, `kind`, `created_at`);
