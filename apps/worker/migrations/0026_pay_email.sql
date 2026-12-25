-- The e-mail a learner types at checkout when the account has none (L, 2026-12-25): for the receipt and refunds.
-- Never verified and never a sign-in address, so it may equal another account's e-mail and has no unique index.
CREATE TABLE `pay_email` (
	`user_id` text PRIMARY KEY NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`email` text NOT NULL,
	`updated_at` integer NOT NULL
);
