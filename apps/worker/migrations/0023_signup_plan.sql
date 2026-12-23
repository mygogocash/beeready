-- The plan an account picked on a package card before signing up (L, 2026-12-23): monthly > register > pay monthly,
-- yearly > register > pay yearly, free trial > register > done. Only used while payment is open.
-- free_at is set when the account later chooses the free trial instead.
CREATE TABLE `signup_plan` (
	`user_id` text PRIMARY KEY NOT NULL REFERENCES `user`(`id`) ON DELETE CASCADE,
	`plan` text NOT NULL,
	`created_at` integer NOT NULL,
	`free_at` integer
);
