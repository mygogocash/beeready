-- Direct PromptPay orders: QR to the company account, then a slip check (src/promptpay.ts).
CREATE TABLE `pp_order` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan` text NOT NULL,
	`amount_thb` integer NOT NULL,
	`created_at` integer NOT NULL,
	`qr_expires_at` integer NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`reason` text,
	`slip_amount` real,
	`trans_ref` text,
	`slip_key` text,
	`paid_at` integer,
	`checked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pp_order_trans_ref_idx` ON `pp_order` (`trans_ref`);--> statement-breakpoint
CREATE INDEX `pp_order_user_idx` ON `pp_order` (`user_id`);--> statement-breakpoint
CREATE INDEX `pp_order_status_idx` ON `pp_order` (`status`);
