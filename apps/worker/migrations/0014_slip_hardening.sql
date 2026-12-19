-- Immutable replay-prevention table for verified PromptPay slips (src/promptpay.ts).
-- Stores only the SHA-256 hex digest of the bank transfer reference (no user ID or PII),
-- so it survives account deletion and prevents replaying a slip on another account.
CREATE TABLE `used_slip` (
	`trans_ref_hash` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
