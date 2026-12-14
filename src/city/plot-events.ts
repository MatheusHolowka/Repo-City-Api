import type {
  CityEventType,
  NewPlotRow,
  PlotRow,
  Tier,
} from '../database/schema.js';
import type { RepoMetrics } from '../github/github.types.js';
import {
  computeCityScore,
  TIERS,
  tierRank,
  type CityScore,
} from './city-scoring.service.js';

export interface NewCityEvent {
  type: CityEventType;
  actorLogin: string | null;
  actorAvatar: string | null;
  summary: string;
  metadata: Record<string, unknown>;
}

/** The plot columns that come from GitHub, scored. */
export function plotValuesFrom(metrics: RepoMetrics, score: CityScore) {
  return {
    githubRepoId: metrics.githubRepoId,
    ownerLogin: metrics.ownerLogin,
    repoName: metrics.repoName,
    fullName: metrics.fullName,
    defaultBranch: metrics.defaultBranch,
    description: metrics.description,
    htmlUrl: metrics.htmlUrl,
    isPrivate: metrics.isPrivate,
    primaryLanguage: metrics.primaryLanguage,
    primaryLanguageColor: metrics.primaryLanguageColor,
    codeBytes: metrics.codeBytes,
    estimatedLines: metrics.estimatedLines,
    commitsCount: metrics.commitsCount,
    recentCommitsCount: metrics.recentCommitsCount,
    contributorsCount: metrics.contributorsCount,
    forksCount: metrics.forksCount,
    starsCount: metrics.starsCount,
    openPrsCount: metrics.openPrsCount,
    openIssuesCount: metrics.openIssuesCount,
    latestReleaseTag: metrics.latestReleaseTag,
    lastCommitSha: metrics.lastCommit?.sha ?? null,
    lastCommitMessage: metrics.lastCommit?.message ?? null,
    lastCommitAuthor:
      metrics.lastCommit?.authorLogin ?? metrics.lastCommit?.authorName ?? null,
    lastCommitAuthorAvatar: metrics.lastCommit?.authorAvatar ?? null,
    lastCommitAt: metrics.lastCommit?.committedAt ?? null,
    lastPushAt: metrics.lastPushAt,
    topContributorsJson: JSON.stringify(metrics.topContributors),
    cityScore: score.score,
    tier: score.tier,
  } satisfies Partial<NewPlotRow>;
}

export function scoreMetrics(metrics: RepoMetrics): CityScore {
  return computeCityScore(metrics);
}

const tierLabel = (tier: Tier) =>
  TIERS.find((t) => t.tier === tier)?.label ?? tier;

/** What changed between the stored plot and fresh GitHub metrics, as city events, oldest-first. */
export function diffPlotEvents(
  before: PlotRow,
  metrics: RepoMetrics,
  score: CityScore,
): NewCityEvent[] {
  const events: NewCityEvent[] = [];
  const commit = metrics.lastCommit;

  if (commit && commit.sha !== before.lastCommitSha) {
    const count = Math.max(1, metrics.commitsCount - before.commitsCount);
    events.push({
      type: 'commit_burst',
      actorLogin: commit.authorLogin ?? commit.authorName,
      actorAvatar: commit.authorAvatar,
      summary: `+${count} commit${count === 1 ? '' : 's'} · "${truncate(commit.message, 72)}"`,
      metadata: {
        count,
        sha: commit.sha,
        previousSha: before.lastCommitSha,
        message: commit.message,
        committedAt: commit.committedAt.toISOString(),
      },
    });
  }

  if (
    metrics.latestReleaseTag &&
    metrics.latestReleaseTag !== before.latestReleaseTag
  ) {
    events.push({
      type: 'release_published',
      actorLogin: null,
      actorAvatar: null,
      summary: `Nova versão ${metrics.latestReleaseTag} em ${metrics.fullName}`,
      metadata: {
        tag: metrics.latestReleaseTag,
        previousTag: before.latestReleaseTag,
      },
    });
  }

  if (metrics.openPrsCount !== before.openPrsCount) {
    events.push({
      type: 'pr_activity',
      actorLogin: null,
      actorAvatar: null,
      summary:
        metrics.openPrsCount > before.openPrsCount
          ? `Obra iniciada: ${metrics.openPrsCount} PR${metrics.openPrsCount === 1 ? '' : 's'} aberto${metrics.openPrsCount === 1 ? '' : 's'}`
          : metrics.openPrsCount === 0
            ? 'Obras concluídas: nenhum PR aberto'
            : `Obra avançando: ${metrics.openPrsCount} PR${metrics.openPrsCount === 1 ? '' : 's'} aberto${metrics.openPrsCount === 1 ? '' : 's'}`,
      metadata: { from: before.openPrsCount, to: metrics.openPrsCount },
    });
  }

  if (tierRank(score.tier) > tierRank(before.tier)) {
    events.push({
      type: 'tier_upgraded',
      actorLogin: commit?.authorLogin ?? null,
      actorAvatar: commit?.authorAvatar ?? null,
      summary: `${metrics.fullName} evoluiu: ${tierLabel(before.tier)} → ${tierLabel(score.tier)}`,
      metadata: {
        from: before.tier,
        to: score.tier,
        previousScore: before.cityScore,
        score: score.score,
      },
    });
  }

  return events;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
