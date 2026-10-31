PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_roadmaps` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`chat_id` text,
	`title` text NOT NULL,
	`units` text,
	`level` text,
	`created_at` text,
	`updated_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_roadmaps`("id", "user_id", "chat_id", "title", "units", "level", "created_at", "updated_at") SELECT "id", "user_id", "chat_id", "title", "units", "level", "created_at", "updated_at" FROM `roadmaps`;--> statement-breakpoint
DROP TABLE `roadmaps`;--> statement-breakpoint
ALTER TABLE `__new_roadmaps` RENAME TO `roadmaps`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_roadmaps_user` ON `roadmaps` (`user_id`);