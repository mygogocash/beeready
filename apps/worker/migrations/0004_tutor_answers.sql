CREATE TABLE `tutor_answers` (
	`question_id` text NOT NULL,
	`pack_version` integer NOT NULL,
	`kind` text NOT NULL,
	`prompt_version` integer NOT NULL,
	`text` text NOT NULL,
	`model` text NOT NULL,
	`agrees_with_key` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`question_id`, `pack_version`, `kind`, `prompt_version`)
);
