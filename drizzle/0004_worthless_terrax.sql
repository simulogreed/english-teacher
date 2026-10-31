CREATE TABLE `error_events` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_id` text,
	`message_id` text,
	`category` text NOT NULL,
	`wrong` text NOT NULL,
	`correct` text NOT NULL,
	`created_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_error_events_category` ON `error_events` (`category`);