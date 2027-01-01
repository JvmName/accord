CREATE TABLE `user_competitors` (
	`owner_id` text NOT NULL,
	`competitor_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `user_competitors_owner_id` ON `user_competitors` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_competitors_owner_id_competitor_id` ON `user_competitors` (`owner_id`,`competitor_id`);