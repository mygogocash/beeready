-- The free daily exam's ranking: one play per visitor id per daily set (resets with each set).
CREATE TABLE `free_play` (
	`round` integer NOT NULL,
	`player` text NOT NULL,
	`nickname` text NOT NULL,
	`education` text,
	`major` text,
	`attempt` text,
	`score` integer NOT NULL,
	`ms` integer NOT NULL,
	`answers` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY (`round`, `player`)
);
CREATE INDEX `free_play_rank` ON `free_play` (`round`, `score` DESC, `ms`, `created_at`);
