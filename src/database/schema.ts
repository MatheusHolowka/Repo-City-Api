import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const createdAt = () =>
  integer({ mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

export const users = sqliteTable('users', {
  id: integer().primaryKey({ autoIncrement: true }),
  githubId: integer().notNull().unique(),
  username: text().notNull(),
  displayName: text(),
  avatarUrl: text(),
  /** AES-256-GCM, see TokenCrypto. Never leaves the server. */
  encryptedAccessToken: text().notNull(),
  createdAt: createdAt(),
  updatedAt: createdAt(),
});

export const cityPlots = sqliteTable(
  'city_plots',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    githubRepoId: integer().notNull().unique(),
    ownerLogin: text().notNull(),
    repoName: text().notNull(),
    fullName: text().notNull(),
    defaultBranch: text(),
    description: text(),
    htmlUrl: text().notNull(),
    isPrivate: integer({ mode: 'boolean' }).notNull().default(false),
    primaryLanguage: text(),
    primaryLanguageColor: text(),
    codeBytes: integer().notNull().default(0),
    estimatedLines: integer().notNull().default(0),
    commitsCount: integer().notNull().default(0),
    recentCommitsCount: integer().notNull().default(0),
    contributorsCount: integer().notNull().default(0),
    forksCount: integer().notNull().default(0),
    starsCount: integer().notNull().default(0),
    openPrsCount: integer().notNull().default(0),
    openIssuesCount: integer().notNull().default(0),
    latestReleaseTag: text(),
    lastCommitSha: text(),
    lastCommitMessage: text(),
    lastCommitAuthor: text(),
    lastCommitAuthorAvatar: text(),
    lastCommitAt: integer({ mode: 'timestamp_ms' }),
    lastPushAt: integer({ mode: 'timestamp_ms' }),
    commitsEtag: text(),
    /** JSON: TopContributor[] */
    topContributorsJson: text().notNull().default('[]'),
    cityScore: integer().notNull().default(0),
    tier: text({
      enum: [
        'tiny_house',
        'middle_house',
        'mansion',
        'office_building',
        'corporate_tower',
        'megacorp_hq',
      ],
    })
      .notNull()
      .default('tiny_house'),
    gridX: integer().notNull(),
    gridY: integer().notNull(),
    createdAt: createdAt(),
    lastSyncedAt: integer({ mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('city_plots_grid_idx').on(t.gridX, t.gridY),
    index('city_plots_user_idx').on(t.userId),
  ],
);

/**
 * Where a demolished plot stood: a crater that says which repository it was,
 * until a new building takes the same cell.
 */
export const cityRuins = sqliteTable(
  'city_ruins',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    gridX: integer().notNull(),
    gridY: integer().notNull(),
    fullName: text().notNull(),
    /** RepoCity username of who had built it. */
    builderUsername: text().notNull(),
    primaryLanguage: text(),
    primaryLanguageColor: text(),
    tier: text().notNull(),
    demolishedAt: createdAt(),
  },
  (t) => [uniqueIndex('city_ruins_grid_idx').on(t.gridX, t.gridY)],
);

export const cityEvents = sqliteTable(
  'city_events',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    plotId: integer()
      .notNull()
      .references(() => cityPlots.id, { onDelete: 'cascade' }),
    type: text({
      enum: [
        'plot_created',
        'commit_burst',
        'tier_upgraded',
        'release_published',
        'pr_activity',
      ],
    }).notNull(),
    actorLogin: text(),
    actorAvatar: text(),
    summary: text().notNull(),
    /** JSON object, shape depends on `type`. */
    metadataJson: text().notNull().default('{}'),
    createdAt: createdAt(),
  },
  (t) => [index('city_events_plot_idx').on(t.plotId, t.id)],
);

/** Server-side sessions of @nestjs/authentication (cookie `__Host-sid`). */
export const authSessions = sqliteTable(
  'auth_sessions',
  {
    /** SHA-256 of the cookie token. */
    id: text().primaryKey(),
    /** users.id as text, the package's user id type. */
    userId: text().notNull(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
    lastActiveAt: integer({ mode: 'timestamp_ms' }).notNull(),
    mfa: text({ enum: ['pending', 'verified'] }),
    metadataJson: text(),
  },
  (t) => [
    index('auth_sessions_user_idx').on(t.userId),
    index('auth_sessions_expires_idx').on(t.expiresAt),
  ],
);

/** GitHub logins in progress (state → PKCE verifier), consumed once by the callback. */
export const authOidcStates = sqliteTable(
  'auth_oidc_states',
  {
    state: text().primaryKey(),
    provider: text().notNull(),
    nonce: text(),
    codeVerifier: text().notNull(),
    redirectTo: text(),
    linkJson: text(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('auth_oidc_states_expires_idx').on(t.expiresAt)],
);

export type UserRow = typeof users.$inferSelect;
export type PlotRow = typeof cityPlots.$inferSelect;
export type NewPlotRow = typeof cityPlots.$inferInsert;
export type EventRow = typeof cityEvents.$inferSelect;
export type RuinRow = typeof cityRuins.$inferSelect;
export type Tier = PlotRow['tier'];
export type CityEventType = EventRow['type'];
