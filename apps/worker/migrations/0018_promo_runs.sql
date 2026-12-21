-- Repeatable free promos (L, 2026-12-21): each claim remembers which promo it came from, so each
-- promo counts its own spots. NULL = the single launch promo used before promos were saved.
ALTER TABLE `promo_claim` ADD `promo_id` text;
--> statement-breakpoint
CREATE INDEX `promo_claim_promo_idx` ON `promo_claim` (`promo_id`);
