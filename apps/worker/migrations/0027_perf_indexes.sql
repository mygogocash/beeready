-- Performance indexes, redundant index removal, nudge_on column, and is_anonymous backfill.
DROP INDEX IF EXISTS `pass_plan_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `pass_user_id_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `pp_order_status_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `promo_claim_kind_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `set_run_finished_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `lesson_read_at_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `question_report_created_idx`;
--> statement-breakpoint
DROP INDEX IF EXISTS `kru_learner_added_at_idx`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_live_expires_idx` ON `pass` (`revoked_at`, `expires_at`, `user_id`, `plan`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_active_created_plan_idx` ON `pass` (`revoked_at`, `created_at`, `plan`, `amount_thb`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pass_user_created_idx` ON `pass` (`user_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pp_order_created_status_idx` ON `pp_order` (`created_at`, `status`, `amount_thb`, `decided_by`, `reason`) WHERE `status` != 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `pp_order_user_created_idx` ON `pp_order` (`user_id`, `created_at`) WHERE `status` != 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `set_run_finished_set_idx` ON `set_run` (`finished_at`, `set_id`, `user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `lesson_read_at_lesson_idx` ON `lesson_read` (`read_at`, `lesson_id`, `user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `question_report_created_q_idx` ON `question_report` (`created_at`, `question_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `user_unverified_created_idx` ON `user` (`email_verified`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `kru_learner_added_user_idx` ON `kru_learner` (`added_at`, `user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_user_updated_idx` ON `session` (`user_id`, `updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `session_user_created_idx` ON `session` (`user_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `notice_created_at_idx` ON `notice` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `device_log_ended_at_idx` ON `device_log` (`ended_at`) WHERE `ended_at` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `free_play_created_at_idx` ON `free_play` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `account_user_provider_idx` ON `account` (`user_id`, `provider_id`, `account_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `guest_purge_queued_at_idx` ON `guest_purge` (`queued_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `admin_note_user_ref_created_idx` ON `admin_note` (`user_id`, `ref`, `created_at`);
--> statement-breakpoint
ALTER TABLE `notice_pref` ADD COLUMN `nudge_on` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
UPDATE `notice_pref` SET `nudge_on` = 0 WHERE json_extract(`prefs`, '$.nudge') = 0;
--> statement-breakpoint
UPDATE `user` SET `is_anonymous` = 0 WHERE `is_anonymous` IS NULL;
