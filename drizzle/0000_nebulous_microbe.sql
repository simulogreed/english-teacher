CREATE TABLE IF NOT EXISTS `chats` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text DEFAULT 'New Chat',
	`custom_prompt` text,
	`project_id` text,
	`messages` text,
	`quiz_state` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_chats_user` ON `chats` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `exam_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`level` text NOT NULL,
	`status` text DEFAULT 'in_progress',
	`reading_score` integer,
	`reading_total` integer,
	`reading_answers` text,
	`listening_score` integer,
	`listening_total` integer,
	`listening_answers` text,
	`speaking_score` integer,
	`speaking_tasks` text,
	`writing_score` integer,
	`writing_tasks` text,
	`overall_score` integer,
	`recommendations` text,
	`duration_sec` integer,
	`completed_at` text,
	`created_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_exam_sessions_user` ON `exam_sessions` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `grammar_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text,
	`topic_name` text NOT NULL,
	`level` text NOT NULL,
	`status` text DEFAULT 'none',
	`description` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_grammar_topics_profile` ON `grammar_topics` (`profile_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_messages_chat` ON `messages` (`chat_id`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text,
	`cefr_level` text DEFAULT 'A1',
	`target_level` text DEFAULT 'B1',
	`goals` text,
	`weekly_activity` text,
	`stats` text,
	`profile_data` text,
	`onboarding_completed` integer DEFAULT false,
	`created_at` text,
	`updated_at` text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`custom_prompt` text DEFAULT '',
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_projects_user` ON `projects` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `roadmaps` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`chat_id` text,
	`title` text NOT NULL,
	`units` text,
	`level` text,
	`final_test_status` text,
	`current_unit_index` integer DEFAULT 0,
	`status` text DEFAULT 'active',
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_roadmaps_user` ON `roadmaps` (`user_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `roleplay_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`scene_id` text NOT NULL,
	`scene` text,
	`character` text NOT NULL,
	`messages` text,
	`completion_data` text,
	`status` text DEFAULT 'active',
	`score` integer,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_roleplay_user` ON `roleplay_sessions` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_roleplay_scene` ON `roleplay_sessions` (`user_id`,`scene_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_vocabulary_progress` (
	`user_id` text NOT NULL,
	`word_id` text NOT NULL,
	`mastery` integer DEFAULT 0,
	`is_favorite` integer DEFAULT false,
	`last_reviewed_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`word_id`) REFERENCES `vocabulary_entries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_vocab_progress_word` ON `user_vocabulary_progress` (`word_id`);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_vocab_progress` ON `user_vocabulary_progress` (`user_id`,`word_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `vocabulary_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`word` text NOT NULL,
	`pos` text,
	`translation` text,
	`phonetic` text,
	`definition` text,
	`examples` text,
	`synonyms` text,
	`cefr_level` text NOT NULL,
	`group_name` text,
	`created_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_vocab_entry_word_level` ON `vocabulary_entries` (`word`,`cefr_level`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `vocabulary_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`cefr_level` text,
	`description` text,
	`sort_order` integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `vocabulary_words` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`word` text NOT NULL,
	`translation` text,
	`level` text NOT NULL,
	`mastery` integer DEFAULT 0,
	`examples` text,
	`synonyms` text,
	`last_reviewed_at` text,
	`created_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_vocabulary_user` ON `vocabulary_words` (`user_id`,`level`);