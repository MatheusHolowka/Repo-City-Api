import type {
  CityEventType,
  EventRow,
  PlotRow,
  RuinRow,
  Tier,
} from '../database/schema.js';
import type { TopContributor } from '../github/github.types.js';
import { computeCityScore, type CityScore } from './city-scoring.service.js';

export interface PlotOwnerDto {
  id: number;
  username: string;
  avatarUrl: string | null;
}

export interface PlotDto {
  id: number;
  owner: PlotOwnerDto;
  isMine: boolean;
  githubRepoId: number;
  fullName: string;
  ownerLogin: string;
  repoName: string;
  description: string | null;
  htmlUrl: string;
  isPrivate: boolean;
  defaultBranch: string | null;
  primaryLanguage: string | null;
  primaryLanguageColor: string | null;
  metrics: {
    codeBytes: number;
    estimatedLines: number;
    commitsCount: number;
    recentCommitsCount: number;
    contributorsCount: number;
    forksCount: number;
    starsCount: number;
    openPrsCount: number;
    openIssuesCount: number;
  };
  latestReleaseTag: string | null;
  lastCommit: {
    sha: string;
    message: string | null;
    author: string | null;
    authorAvatar: string | null;
    committedAt: string | null;
  } | null;
  lastPushAt: string | null;
  topContributors: TopContributor[];
  cityScore: number;
  tier: Tier;
  progress: Pick<
    CityScore,
    'tierIndex' | 'tierLabel' | 'nextTier' | 'progressToNext' | 'pointsToNext'
  >;
  grid: { x: number; y: number };
  createdAt: string;
  lastSyncedAt: string | null;
}

export interface PlotDetailDto extends PlotDto {
  scoreBreakdown: CityScore['breakdown'];
  recentEvents: CityEventDto[];
}

export interface CityEventDto {
  id: number;
  plotId: number;
  type: CityEventType;
  actorLogin: string | null;
  actorAvatar: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  plot: { fullName: string; grid: { x: number; y: number } };
}

export function toPlotDto(
  row: PlotRow,
  owner: PlotOwnerDto,
  /** Null for a visitor without a session. */
  viewerId: number | null,
): PlotDto {
  const score = computeCityScore(row);
  return {
    id: row.id,
    owner,
    isMine: row.userId === viewerId,
    githubRepoId: row.githubRepoId,
    fullName: row.fullName,
    ownerLogin: row.ownerLogin,
    repoName: row.repoName,
    description: row.description,
    htmlUrl: row.htmlUrl,
    isPrivate: row.isPrivate,
    defaultBranch: row.defaultBranch,
    primaryLanguage: row.primaryLanguage,
    primaryLanguageColor: row.primaryLanguageColor,
    metrics: {
      codeBytes: row.codeBytes,
      estimatedLines: row.estimatedLines,
      commitsCount: row.commitsCount,
      recentCommitsCount: row.recentCommitsCount,
      contributorsCount: row.contributorsCount,
      forksCount: row.forksCount,
      starsCount: row.starsCount,
      openPrsCount: row.openPrsCount,
      openIssuesCount: row.openIssuesCount,
    },
    latestReleaseTag: row.latestReleaseTag,
    lastCommit: row.lastCommitSha
      ? {
          sha: row.lastCommitSha,
          message: row.lastCommitMessage,
          author: row.lastCommitAuthor,
          authorAvatar: row.lastCommitAuthorAvatar,
          committedAt: row.lastCommitAt?.toISOString() ?? null,
        }
      : null,
    lastPushAt: row.lastPushAt?.toISOString() ?? null,
    topContributors: parseJson<TopContributor[]>(row.topContributorsJson, []),
    cityScore: row.cityScore,
    tier: row.tier,
    progress: {
      tierIndex: score.tierIndex,
      tierLabel: score.tierLabel,
      nextTier: score.nextTier,
      progressToNext: score.progressToNext,
      pointsToNext: score.pointsToNext,
    },
    grid: { x: row.gridX, y: row.gridY },
    createdAt: row.createdAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
  };
}

/** A crater where a demolished plot stood, until a new building takes the cell. */
export interface RuinDto {
  id: number;
  fullName: string;
  builderUsername: string;
  primaryLanguage: string | null;
  primaryLanguageColor: string | null;
  tier: string;
  grid: { x: number; y: number };
  demolishedAt: string;
}

export function toRuinDto(row: RuinRow): RuinDto {
  return {
    id: row.id,
    fullName: row.fullName,
    builderUsername: row.builderUsername,
    primaryLanguage: row.primaryLanguage,
    primaryLanguageColor: row.primaryLanguageColor,
    tier: row.tier,
    grid: { x: row.gridX, y: row.gridY },
    demolishedAt: row.demolishedAt.toISOString(),
  };
}

export function toEventDto(
  row: EventRow,
  plot: Pick<PlotRow, 'fullName' | 'gridX' | 'gridY'>,
): CityEventDto {
  return {
    id: row.id,
    plotId: row.plotId,
    type: row.type,
    actorLogin: row.actorLogin,
    actorAvatar: row.actorAvatar,
    summary: row.summary,
    metadata: parseJson<Record<string, unknown>>(row.metadataJson, {}),
    createdAt: row.createdAt.toISOString(),
    plot: { fullName: plot.fullName, grid: { x: plot.gridX, y: plot.gridY } },
  };
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
