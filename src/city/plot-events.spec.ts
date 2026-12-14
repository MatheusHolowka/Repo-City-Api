import type { PlotRow } from '../database/schema.js';
import type { RepoMetrics } from '../github/github.types.js';
import { diffPlotEvents, plotValuesFrom, scoreMetrics } from './plot-events.js';

function metrics(overrides: Partial<RepoMetrics> = {}): RepoMetrics {
  return {
    githubRepoId: 1,
    ownerLogin: 'octo',
    repoName: 'city',
    fullName: 'octo/city',
    description: null,
    htmlUrl: 'https://github.com/octo/city',
    isPrivate: false,
    isFork: false,
    viewerCanBuild: true,
    defaultBranch: 'main',
    primaryLanguage: 'TypeScript',
    primaryLanguageColor: '#3178c6',
    codeBytes: 34_000,
    estimatedLines: 1_000,
    commitsCount: 20,
    recentCommitsCount: 5,
    contributorsCount: 1,
    topContributors: [],
    forksCount: 0,
    starsCount: 0,
    openPrsCount: 0,
    openIssuesCount: 0,
    latestReleaseTag: null,
    lastCommit: {
      sha: 'aaa',
      message: 'feat: first',
      authorLogin: 'octo',
      authorName: 'Octo',
      authorAvatar: 'https://avatars/octo',
      committedAt: new Date('2026-12-01T00:00:00Z'),
    },
    lastPushAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function plotFrom(m: RepoMetrics): PlotRow {
  return {
    id: 1,
    userId: 1,
    gridX: 0,
    gridY: 0,
    createdAt: new Date(),
    lastSyncedAt: new Date(),
    commitsEtag: null,
    ...plotValuesFrom(m, scoreMetrics(m)),
  };
}

describe('diffPlotEvents', () => {
  it('reports nothing when nothing changed', () => {
    const m = metrics();
    expect(diffPlotEvents(plotFrom(m), m, scoreMetrics(m))).toEqual([]);
  });

  it('reports new commits with the count, author and message', () => {
    const before = plotFrom(metrics());
    const after = metrics({
      commitsCount: 23,
      lastCommit: {
        ...metrics().lastCommit!,
        sha: 'bbb',
        message: 'feat: motor de construção',
      },
    });
    const [event] = diffPlotEvents(before, after, scoreMetrics(after));
    expect(event).toMatchObject({
      type: 'commit_burst',
      actorLogin: 'octo',
      summary: '+3 commits · "feat: motor de construção"',
      metadata: { count: 3, sha: 'bbb', previousSha: 'aaa' },
    });
  });

  it('counts at least one commit after a force-push or history rewrite', () => {
    const before = plotFrom(metrics());
    const after = metrics({
      commitsCount: 10,
      lastCommit: { ...metrics().lastCommit!, sha: 'ccc' },
    });
    expect(
      diffPlotEvents(before, after, scoreMetrics(after))[0].metadata['count'],
    ).toBe(1);
  });

  it('reports a new release', () => {
    const before = plotFrom(metrics({ latestReleaseTag: 'v1.0.0' }));
    const after = metrics({ latestReleaseTag: 'v1.1.0' });
    expect(diffPlotEvents(before, after, scoreMetrics(after))).toEqual([
      expect.objectContaining({
        type: 'release_published',
        metadata: { tag: 'v1.1.0', previousTag: 'v1.0.0' },
      }),
    ]);
  });

  it('reports pull request activity', () => {
    const before = plotFrom(metrics());
    const after = metrics({ openPrsCount: 2 });
    expect(diffPlotEvents(before, after, scoreMetrics(after))).toEqual([
      expect.objectContaining({
        type: 'pr_activity',
        metadata: { from: 0, to: 2 },
      }),
    ]);
  });

  it('reports a tier upgrade, but not a downgrade', () => {
    const small = metrics();
    const big = metrics({
      estimatedLines: 60_000,
      commitsCount: 20,
      contributorsCount: 8,
      forksCount: 40,
      starsCount: 300,
    });
    const up = diffPlotEvents(plotFrom(small), big, scoreMetrics(big));
    expect(up).toEqual([
      expect.objectContaining({
        type: 'tier_upgraded',
        metadata: expect.objectContaining({ from: 'tiny_house' }),
      }),
    ]);
    expect(
      diffPlotEvents(plotFrom(big), small, scoreMetrics(small)).some(
        (e) => e.type === 'tier_upgraded',
      ),
    ).toBe(false);
  });
});
