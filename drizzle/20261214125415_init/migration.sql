CREATE TABLE `auth_oidc_states` (
	`state` text PRIMARY KEY,
	`provider` text NOT NULL,
	`nonce` text,
	`codeVerifier` text NOT NULL,
	`redirectTo` text,
	`linkJson` text,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `auth_sessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`lastActiveAt` integer NOT NULL,
	`mfa` text,
	`metadataJson` text
);
--> statement-breakpoint
CREATE TABLE `city_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`plotId` integer NOT NULL,
	`type` text NOT NULL,
	`actorLogin` text,
	`actorAvatar` text,
	`summary` text NOT NULL,
	`metadataJson` text DEFAULT '{}' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT `fk_city_events_plotId_city_plots_id_fk` FOREIGN KEY (`plotId`) REFERENCES `city_plots`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `city_plots` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`userId` integer NOT NULL,
	`githubRepoId` integer NOT NULL UNIQUE,
	`ownerLogin` text NOT NULL,
	`repoName` text NOT NULL,
	`fullName` text NOT NULL,
	`defaultBranch` text,
	`description` text,
	`htmlUrl` text NOT NULL,
	`isPrivate` integer DEFAULT false NOT NULL,
	`primaryLanguage` text,
	`primaryLanguageColor` text,
	`codeBytes` integer DEFAULT 0 NOT NULL,
	`estimatedLines` integer DEFAULT 0 NOT NULL,
	`commitsCount` integer DEFAULT 0 NOT NULL,
	`recentCommitsCount` integer DEFAULT 0 NOT NULL,
	`contributorsCount` integer DEFAULT 0 NOT NULL,
	`forksCount` integer DEFAULT 0 NOT NULL,
	`starsCount` integer DEFAULT 0 NOT NULL,
	`openPrsCount` integer DEFAULT 0 NOT NULL,
	`openIssuesCount` integer DEFAULT 0 NOT NULL,
	`latestReleaseTag` text,
	`lastCommitSha` text,
	`lastCommitMessage` text,
	`lastCommitAuthor` text,
	`lastCommitAuthorAvatar` text,
	`lastCommitAt` integer,
	`lastPushAt` integer,
	`commitsEtag` text,
	`topContributorsJson` text DEFAULT '[]' NOT NULL,
	`cityScore` integer DEFAULT 0 NOT NULL,
	`tier` text DEFAULT 'tiny_house' NOT NULL,
	`gridX` integer NOT NULL,
	`gridY` integer NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`lastSyncedAt` integer,
	CONSTRAINT `fk_city_plots_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`githubId` integer NOT NULL UNIQUE,
	`username` text NOT NULL,
	`displayName` text,
	`avatarUrl` text,
	`encryptedAccessToken` text NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `auth_oidc_states_expires_idx` ON `auth_oidc_states` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `auth_sessions_user_idx` ON `auth_sessions` (`userId`);--> statement-breakpoint
CREATE INDEX `auth_sessions_expires_idx` ON `auth_sessions` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `city_events_plot_idx` ON `city_events` (`plotId`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `city_plots_grid_idx` ON `city_plots` (`gridX`,`gridY`);--> statement-breakpoint
CREATE INDEX `city_plots_user_idx` ON `city_plots` (`userId`);