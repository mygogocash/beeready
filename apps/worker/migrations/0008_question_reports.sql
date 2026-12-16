CREATE TABLE `question_report` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`reason` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `question_report_question_idx` ON `question_report` (`question_id`);--> statement-breakpoint
CREATE INDEX `question_report_created_idx` ON `question_report` (`created_at`);
