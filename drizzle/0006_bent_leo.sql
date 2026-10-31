CREATE TABLE `reader_chapters` (
	`id` text PRIMARY KEY NOT NULL,
	`reader_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`text` text NOT NULL,
	`summary` text DEFAULT '',
	`glossary` text,
	`questions` text,
	`word_count` integer DEFAULT 0,
	`created_at` text,
	FOREIGN KEY (`reader_id`) REFERENCES `readers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_reader_chapters_reader` ON `reader_chapters` (`reader_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_reader_chapter_number` ON `reader_chapters` (`reader_id`,`number`);--> statement-breakpoint
CREATE TABLE `reader_exercises` (
	`id` text PRIMARY KEY NOT NULL,
	`reader_id` text NOT NULL,
	`chapter_id` text,
	`type` text NOT NULL,
	`payload` text,
	`answer_key` text,
	`created_at` text,
	FOREIGN KEY (`reader_id`) REFERENCES `readers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chapter_id`) REFERENCES `reader_chapters`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_reader_exercises_reader` ON `reader_exercises` (`reader_id`);--> statement-breakpoint
CREATE TABLE `readers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`chat_id` text,
	`title` text NOT NULL,
	`level` text NOT NULL,
	`blurb` text DEFAULT '',
	`people` text,
	`plan` text,
	`glossary` text,
	`chapter_count` integer DEFAULT 0 NOT NULL,
	`current_chapter` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_readers_user` ON `readers` (`user_id`,`updated_at`);