DROP TABLE `grammar_topics`;--> statement-breakpoint
DROP TABLE `messages`;--> statement-breakpoint
DROP TABLE `vocabulary_words`;--> statement-breakpoint
ALTER TABLE `chats` DROP COLUMN `custom_prompt`;--> statement-breakpoint
ALTER TABLE `roadmaps` DROP COLUMN `final_test_status`;--> statement-breakpoint
ALTER TABLE `roadmaps` DROP COLUMN `current_unit_index`;--> statement-breakpoint
ALTER TABLE `roadmaps` DROP COLUMN `status`;