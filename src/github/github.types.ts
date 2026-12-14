export interface TopContributor {
  login: string;
  avatarUrl: string | null;
  contributions: number;
  htmlUrl: string | null;
}

export interface LastCommit {
  sha: string;
  message: string;
  authorLogin: string | null;
  authorName: string | null;
  authorAvatar: string | null;
  committedAt: Date;
}

/** Everything the city reads from GitHub about one repository. */
export interface RepoMetrics {
  githubRepoId: number;
  ownerLogin: string;
  repoName: string;
  fullName: string;
  description: string | null;
  htmlUrl: string;
  isPrivate: boolean;
  isFork: boolean;
  /** The signed-in user can push to it (WRITE, MAINTAIN or ADMIN). */
  viewerCanBuild: boolean;
  defaultBranch: string | null;
  primaryLanguage: string | null;
  primaryLanguageColor: string | null;
  codeBytes: number;
  estimatedLines: number;
  commitsCount: number;
  /** Commits on the default branch in the last 30 days. */
  recentCommitsCount: number;
  contributorsCount: number;
  topContributors: TopContributor[];
  forksCount: number;
  starsCount: number;
  openPrsCount: number;
  openIssuesCount: number;
  latestReleaseTag: string | null;
  lastCommit: LastCommit | null;
  lastPushAt: Date | null;
}

/** One entry of the "add a repository" list. */
export interface GithubRepoSummary {
  githubRepoId: number;
  fullName: string;
  ownerLogin: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  primaryLanguage: string | null;
  starsCount: number;
  forksCount: number;
  pushedAt: string | null;
  /** The user can push to it, so may build it in the city. */
  canBuild: boolean;
}
