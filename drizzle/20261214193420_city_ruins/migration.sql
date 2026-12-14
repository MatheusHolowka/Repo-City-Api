CREATE TABLE `city_ruins` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`gridX` integer NOT NULL,
	`gridY` integer NOT NULL,
	`fullName` text NOT NULL,
	`builderUsername` text NOT NULL,
	`primaryLanguage` text,
	`primaryLanguageColor` text,
	`tier` text NOT NULL,
	`demolishedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `city_ruins_grid_idx` ON `city_ruins` (`gridX`,`gridY`);