-- The transfer slip a learner attaches after a Stripe PromptPay payment: a record for the team, never a condition.
ALTER TABLE `pass` ADD `slip_key` text;
--> statement-breakpoint
ALTER TABLE `pass` ADD `slip_at` integer;
