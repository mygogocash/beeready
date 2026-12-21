-- Slip queue actions (L, 2026-12-21). decided_by/at: the team member who settled the order (null =
-- the slip check settled it). Underpaid orders: the learner tops up (extra_key = their extra slip)
-- or we refund (refund_key = our refund slip). Overpaid orders: granted, then the excess refunded.
-- Refund/top-up slips are the company's own records; they go with the account (user-deletion.ts).
ALTER TABLE `pp_order` ADD `decided_by` text;
--> statement-breakpoint
ALTER TABLE `pp_order` ADD `decided_at` integer;
--> statement-breakpoint
ALTER TABLE `pp_order` ADD `extra_key` text;
--> statement-breakpoint
ALTER TABLE `pp_order` ADD `extra_thb` real;
--> statement-breakpoint
ALTER TABLE `pp_order` ADD `refund_key` text;
--> statement-breakpoint
ALTER TABLE `pp_order` ADD `refund_thb` real;
--> statement-breakpoint
-- Team notes can point at one order (the slip panel shows the order's notes).
ALTER TABLE `admin_note` ADD `ref` text;
