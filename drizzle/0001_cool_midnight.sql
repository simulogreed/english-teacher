ALTER TABLE `user_vocabulary_progress` ADD `ease_factor` real DEFAULT 2.5;--> statement-breakpoint
ALTER TABLE `user_vocabulary_progress` ADD `interval_days` integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE `user_vocabulary_progress` ADD `repetitions` integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE `user_vocabulary_progress` ADD `due_at` text;