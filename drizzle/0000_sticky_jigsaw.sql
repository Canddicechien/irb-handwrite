CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`source_file_id` text NOT NULL,
	`title` text NOT NULL,
	`page_count` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`source_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `files` (
	`serial` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`owner_id` text NOT NULL,
	`session_id` text,
	`kind` text NOT NULL,
	`storage_key` text NOT NULL,
	`filename` text NOT NULL,
	`bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_id_unique` ON `files` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `files_storage_key_unique` ON `files` (`storage_key`);--> statement-breakpoint
CREATE TABLE `ink_strokes` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`revision` integer NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `writing_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ink_session_revision` ON `ink_strokes` (`session_id`,`revision`);--> statement-breakpoint
CREATE TABLE `save_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`request_key` text NOT NULL,
	`revision` integer NOT NULL,
	`status` text NOT NULL,
	`file_id` text,
	`created_at` text NOT NULL,
	`error` text,
	FOREIGN KEY (`session_id`) REFERENCES `writing_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `save_session_request` ON `save_events` (`session_id`,`request_key`);--> statement-breakpoint
CREATE TABLE `writing_sessions` (
	`serial` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`owner_id` text NOT NULL,
	`document_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`output_file_id` text,
	`created_at` text NOT NULL,
	`saved_at` text,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`output_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `writing_sessions_id_unique` ON `writing_sessions` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `writing_sessions_token_hash_unique` ON `writing_sessions` (`token_hash`);