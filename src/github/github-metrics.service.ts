import {
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { GithubApiClient, lastPageFromLink } from './github-api.client.js';
import type {
  GithubRepoSummary,
  LastCommit,
  RepoMetrics,
  TopContributor,
} from './github.types.js';
import { estimateLines } from './lines-estimator.js';

const RECENT_WINDOW_DAYS = 30;
const TOP_CONTRIBUTORS = 5;
const MAX_REPO_PAGES = 5;

const REPOSITORY_QUERY = /* GraphQL */ `
  query RepoCityMetrics(
    $owner: String!
    $name: String!
    $since: GitTimestamp!
  ) {
    repository(owner: $owner, name: $name) {
      databaseId
      name
      nameWithOwner
      owner {
        login
      }
      description
      url
      isPrivate
      isFork
      pushedAt
      viewerPermission
      stargazerCount
      forkCount
      primaryLanguage {
        name
        color
      }
      languages(first: 25, orderBy: { field: SIZE, direction: DESC }) {
        totalSize
        edges {
          size
          node {
            name
          }
        }
      }
      pullRequests(states: OPEN) {
        totalCount
      }
      issues(states: OPEN) {
        totalCount
      }
      latestRelease {
        tagName
      }
      tags: refs(
        refPrefix: "refs/tags/"
        first: 1
        orderBy: { field: TAG_COMMIT_DATE, direction: DESC }
      ) {
        nodes {
          name
        }
      }
      defaultBranchRef {
        name
        target {
          ... on Commit {
            history(first: 1) {
              totalCount
              nodes {
                oid
                messageHeadline
                committedDate
                author {
                  name
                  avatarUrl
                  user {
                    login
                    avatarUrl
                  }
                }
              }
            }
            recent: history(since: $since) {
              totalCount
            }
          }
        }
      }
    }
  }
`;

interface CommitNode {
  oid: string;
  messageHeadline: string;
  committedDate: string;
  author: {
    name: string | null;
    avatarUrl: string | null;
    user: { login: string; avatarUrl: string } | null;
  } | null;
}

interface RepositoryQueryResult {
  repository: {
    databaseId: number;
    name: string;
    nameWithOwner: string;
    owner: { login: string };
    description: string | null;
    url: string;
    isPrivate: boolean;
    isFork: boolean;
    pushedAt: string | null;
    viewerPermission: ViewerPermission | null;
    stargazerCount: number;
    forkCount: number;
    primaryLanguage: { name: string; color: string | null } | null;
    languages: {
      totalSize: number;
      edges: { size: number; node: { name: string } }[];
    } | null;
    pullRequests: { totalCount: number };
    issues: { totalCount: number };
    latestRelease: { tagName: string } | null;
    tags: { nodes: { name: string }[] } | null;
    defaultBranchRef: {
      name: string;
      target: {
        history?: { totalCount: number; nodes: CommitNode[] };
        recent?: { totalCount: number };
      } | null;
    } | null;
  } | null;
}

interface RestContributor {
  login?: string;
  name?: string;
  avatar_url?: string;
  html_url?: string;
  contributions: number;
  type: string;
}

interface RestRepo {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  description: string | null;
  html_url: string;
  private: boolean;
  fork: boolean;
  archived: boolean;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  pushed_at: string | null;
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean };
}

/** Reads a repository's real metrics: one GraphQL query plus two small REST calls. */
@Injectable()
export class GithubMetricsService {
  private readonly logger = new Logger(GithubMetricsService.name);

  constructor(private readonly api: GithubApiClient) {}

  async collect(
    token: string,
    owner: string,
    name: string,
  ): Promise<RepoMetrics> {
    const since = new Date(
      Date.now() - RECENT_WINDOW_DAYS * 86_400_000,
    ).toISOString();
    const { repository: repo } = await this.api.graphql<RepositoryQueryResult>(
      token,
      REPOSITORY_QUERY,
      {
        owner,
        name,
        since,
      },
    );
    if (!repo) throw new NotFoundException('Repository not found on GitHub');

    const [contributorsCount, topContributors] = await Promise.all([
      this.countContributors(token, repo.nameWithOwner),
      this.topContributors(token, repo.nameWithOwner),
    ]);

    const history = repo.defaultBranchRef?.target?.history;
    const languages = (repo.languages?.edges ?? []).map((e) => ({
      name: e.node.name,
      bytes: e.size,
    }));

    return {
      githubRepoId: repo.databaseId,
      ownerLogin: repo.owner.login,
      repoName: repo.name,
      fullName: repo.nameWithOwner,
      description: repo.description,
      htmlUrl: repo.url,
      isPrivate: repo.isPrivate,
      isFork: repo.isFork,
      viewerCanBuild: canBuild(repo.viewerPermission),
      defaultBranch: repo.defaultBranchRef?.name ?? null,
      primaryLanguage: repo.primaryLanguage?.name ?? null,
      primaryLanguageColor: repo.primaryLanguage?.color ?? null,
      codeBytes: repo.languages?.totalSize ?? 0,
      estimatedLines: estimateLines(languages),
      commitsCount: history?.totalCount ?? 0,
      recentCommitsCount:
        repo.defaultBranchRef?.target?.recent?.totalCount ?? 0,
      contributorsCount: Math.max(contributorsCount, topContributors.length),
      topContributors,
      forksCount: repo.forkCount,
      starsCount: repo.stargazerCount,
      openPrsCount: repo.pullRequests.totalCount,
      openIssuesCount: repo.issues.totalCount,
      latestReleaseTag:
        repo.latestRelease?.tagName ?? repo.tags?.nodes[0]?.name ?? null,
      lastCommit: toLastCommit(history?.nodes[0]),
      lastPushAt: repo.pushedAt ? new Date(repo.pushedAt) : null,
    };
  }

  /** Repositories the user owns, collaborates on or reaches through an organization, most recently pushed first. */
  async listUserRepos(token: string): Promise<GithubRepoSummary[]> {
    const repos: GithubRepoSummary[] = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const { data, headers } = await this.api.rest<RestRepo[]>(
        token,
        `/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`,
      );
      repos.push(...data.map(toRepoSummary));
      if (!headers.get('link')?.includes('rel="next"')) break;
    }
    return repos;
  }

  /** Contributors, anonymous ones included, counted from the `Link` header of a one-per-page list. */
  private async countContributors(
    token: string,
    fullName: string,
  ): Promise<number> {
    try {
      const { status, data, headers } = await this.api.rest<
        RestContributor[] | null
      >(token, `/repos/${fullName}/contributors?per_page=1&anon=1`, {
        allow: [204],
      });
      if (status === 204 || !data) return 0;
      return lastPageFromLink(headers.get('link')) ?? data.length;
    } catch (error) {
      // GitHub refuses the list for repositories with a huge history: degrade, don't fail the sync.
      if (error instanceof HttpException && error.getStatus() === 429)
        throw error;
      this.logger.warn(`Contributors count unavailable for ${fullName}`);
      return 0;
    }
  }

  private async topContributors(
    token: string,
    fullName: string,
  ): Promise<TopContributor[]> {
    try {
      const { status, data } = await this.api.rest<RestContributor[] | null>(
        token,
        `/repos/${fullName}/contributors?per_page=${TOP_CONTRIBUTORS}`,
        { allow: [204] },
      );
      if (status === 204 || !data) return [];
      return data
        .filter((c) => c.login)
        .map((c) => ({
          login: c.login!,
          avatarUrl: c.avatar_url ?? null,
          contributions: c.contributions,
          htmlUrl: c.html_url ?? null,
        }));
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 429)
        throw error;
      this.logger.warn(`Top contributors unavailable for ${fullName}`);
      return [];
    }
  }
}

function toLastCommit(node: CommitNode | undefined): LastCommit | null {
  if (!node) return null;
  return {
    sha: node.oid,
    message: node.messageHeadline,
    authorLogin: node.author?.user?.login ?? null,
    authorName: node.author?.name ?? null,
    authorAvatar:
      node.author?.user?.avatarUrl ?? node.author?.avatarUrl ?? null,
    committedAt: new Date(node.committedDate),
  };
}

function toRepoSummary(repo: RestRepo): GithubRepoSummary {
  return {
    githubRepoId: repo.id,
    fullName: repo.full_name,
    ownerLogin: repo.owner.login,
    name: repo.name,
    description: repo.description,
    htmlUrl: repo.html_url,
    isPrivate: repo.private,
    isFork: repo.fork,
    isArchived: repo.archived,
    primaryLanguage: repo.language,
    starsCount: repo.stargazers_count,
    forksCount: repo.forks_count,
    pushedAt: repo.pushed_at,
    canBuild: Boolean(
      repo.permissions?.admin ||
      repo.permissions?.maintain ||
      repo.permissions?.push,
    ),
  };
}

type ViewerPermission = 'ADMIN' | 'MAINTAIN' | 'WRITE' | 'TRIAGE' | 'READ';

/** Only people who can push to a repository may build it: nobody claims someone else's project. */
function canBuild(permission: ViewerPermission | null): boolean {
  return (
    permission === 'ADMIN' ||
    permission === 'MAINTAIN' ||
    permission === 'WRITE'
  );
}
