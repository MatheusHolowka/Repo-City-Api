import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { SchedulerRegistry } from '@nestjs/schedule';
import type { UserTokenService } from '../auth/user-token.service.js';
import type { CityRepository } from '../city/city.repository.js';
import type { CityService } from '../city/city.service.js';
import type { Env } from '../config/env.js';
import type { PlotRow } from '../database/schema.js';
import {
  GithubRateLimitException,
  type GithubApiClient,
} from '../github/github-api.client.js';
import { RepoMonitorService } from './repo-monitor.service.js';

const NOW = Date.UTC(2026, 11, 14, 12);
const FULL_REFRESH_MS = 15 * 60_000;

function plot(overrides: Partial<PlotRow> = {}): PlotRow {
  return {
    id: 1,
    userId: 7,
    githubRepoId: 101,
    ownerLogin: 'alice',
    repoName: 'city',
    fullName: 'alice/city',
    defaultBranch: 'main',
    description: null,
    htmlUrl: 'https://github.com/alice/city',
    isPrivate: false,
    primaryLanguage: null,
    primaryLanguageColor: null,
    codeBytes: 0,
    estimatedLines: 0,
    commitsCount: 10,
    recentCommitsCount: 1,
    contributorsCount: 1,
    forksCount: 0,
    starsCount: 0,
    openPrsCount: 0,
    openIssuesCount: 0,
    latestReleaseTag: null,
    lastCommitSha: 'sha-1',
    lastCommitMessage: 'feat: one',
    lastCommitAuthor: 'alice',
    lastCommitAuthorAvatar: null,
    lastCommitAt: new Date(NOW - 3_600_000),
    lastPushAt: new Date(NOW - 3_600_000),
    commitsEtag: 'W/"etag-1"',
    topContributorsJson: '[]',
    cityScore: 100,
    tier: 'tiny_house',
    gridX: 0,
    gridY: 0,
    createdAt: new Date(NOW - 86_400_000),
    lastSyncedAt: new Date(NOW - 60_000),
    ...overrides,
  };
}

function githubAnswer(status: number, sha?: string, etag = 'W/"etag-2"') {
  return {
    status,
    data: sha ? [{ sha }] : null,
    headers: new Headers(status === 304 ? {} : { etag }),
  };
}

function setup() {
  const repo = {
    allPlotRows: vi.fn(),
    updateCommitsEtag: vi.fn(),
    findPlotByRepoId: vi.fn(),
  };
  const city = {
    syncWithToken: vi
      .fn()
      .mockResolvedValue({ events: [{ type: 'commit_burst' }] }),
  };
  const tokens = { getAccessToken: vi.fn().mockResolvedValue('gho_alice') };
  const api = { rest: vi.fn() };
  const settings: Record<string, unknown> = {
    REPO_MONITOR_ENABLED: true,
    REPO_POLL_INTERVAL_MS: 45_000,
    REPO_FULL_REFRESH_MS: FULL_REFRESH_MS,
  };
  const config = { get: (key: string) => settings[key] };
  const scheduler = {
    addInterval: vi.fn(),
    doesExist: vi.fn().mockReturnValue(false),
    deleteInterval: vi.fn(),
  };
  const monitor = new RepoMonitorService(
    repo as unknown as CityRepository,
    city as unknown as CityService,
    tokens as unknown as UserTokenService,
    api as unknown as GithubApiClient,
    config as unknown as ConfigService<Env, true>,
    scheduler as unknown as SchedulerRegistry,
  );
  return { monitor, repo, city, tokens, api, scheduler, settings };
}

describe('RepoMonitorService.checkPlot', () => {
  it('sends the stored ETag and does nothing on a 304', async () => {
    const { monitor, api, city, repo } = setup();
    api.rest.mockResolvedValue(githubAnswer(304));

    await expect(monitor.checkPlot(plot(), NOW)).resolves.toBe('unchanged');
    expect(api.rest).toHaveBeenCalledWith(
      'gho_alice',
      '/repos/alice/city/commits?per_page=1&sha=main',
      {
        etag: 'W/"etag-1"',
        allow: [304, 409],
      },
    );
    expect(city.syncWithToken).not.toHaveBeenCalled();
    expect(repo.updateCommitsEtag).not.toHaveBeenCalled();
  });

  it('syncs with the owner token when the branch moved, and keeps the new ETag', async () => {
    const { monitor, api, city, repo, tokens } = setup();
    api.rest.mockResolvedValue(githubAnswer(200, 'sha-2'));
    const p = plot();

    await expect(monitor.checkPlot(p, NOW)).resolves.toBe('synced');
    expect(tokens.getAccessToken).toHaveBeenCalledWith(7);
    expect(city.syncWithToken).toHaveBeenCalledWith(p, 'gho_alice', 7);
    expect(repo.updateCommitsEtag).toHaveBeenCalledWith(1, 'W/"etag-2"');
  });

  it('keeps a new ETag without syncing when the latest commit is the same', async () => {
    const { monitor, api, city, repo } = setup();
    api.rest.mockResolvedValue(githubAnswer(200, 'sha-1'));

    await expect(monitor.checkPlot(plot(), NOW)).resolves.toBe('unchanged');
    expect(repo.updateCommitsEtag).toHaveBeenCalledWith(1, 'W/"etag-2"');
    expect(city.syncWithToken).not.toHaveBeenCalled();
  });

  it('runs the periodic full refresh even when commits answer 304', async () => {
    const { monitor, api, city } = setup();
    api.rest.mockResolvedValue(githubAnswer(304));

    await expect(
      monitor.checkPlot(
        plot({ lastSyncedAt: new Date(NOW - FULL_REFRESH_MS) }),
        NOW,
      ),
    ).resolves.toBe('synced');
    expect(city.syncWithToken).toHaveBeenCalledOnce();
  });

  it('skips a plot whose owner token was revoked, without throwing', async () => {
    const { monitor, api, city } = setup();
    api.rest.mockRejectedValue(
      new UnauthorizedException('GitHub rejected the access token'),
    );

    await expect(monitor.checkPlot(plot(), NOW)).resolves.toBe('skipped');
    expect(city.syncWithToken).not.toHaveBeenCalled();
  });
});

describe('RepoMonitorService.runTick', () => {
  it('checks the due plots and counts what changed', async () => {
    const { monitor, repo, api } = setup();
    repo.allPlotRows.mockResolvedValue([
      plot({ id: 1 }),
      plot({ id: 2, lastCommitSha: 'old' }),
    ]);
    api.rest.mockResolvedValue(githubAnswer(200, 'sha-1'));

    await expect(monitor.runTick(NOW)).resolves.toEqual({
      tick: 1,
      checked: 2,
      synced: 1,
      skipped: 0,
    });
  });

  it('pauses until the rate limit resets', async () => {
    const { monitor, repo, api } = setup();
    repo.allPlotRows.mockResolvedValue([plot()]);
    api.rest.mockRejectedValue(
      new GithubRateLimitException(new Date(NOW + 600_000)),
    );

    await expect(monitor.runTick(NOW)).resolves.toMatchObject({ skipped: 1 });
    await expect(monitor.runTick(NOW + 300_000)).resolves.toMatchObject({
      idle: 'rate_limited',
    });
    api.rest.mockResolvedValue(githubAnswer(304));
    await expect(monitor.runTick(NOW + 600_000)).resolves.not.toHaveProperty(
      'idle',
    );
  });

  it('does not overlap a tick that is still running', async () => {
    const { monitor, repo } = setup();
    let release!: (rows: PlotRow[]) => void;
    repo.allPlotRows.mockReturnValue(
      new Promise<PlotRow[]>((resolve) => (release = resolve)),
    );

    const first = monitor.runTick(NOW);
    await expect(monitor.runTick(NOW)).resolves.toMatchObject({ idle: 'busy' });
    release([]);
    await expect(first).resolves.toMatchObject({ checked: 0 });
  });

  it('is not scheduled when disabled', () => {
    const { monitor, scheduler, settings } = setup();
    settings['REPO_MONITOR_ENABLED'] = false;
    monitor.onApplicationBootstrap();
    expect(scheduler.addInterval).not.toHaveBeenCalled();
  });
});

describe('RepoMonitorService.requestSync', () => {
  afterEach(() => vi.useRealTimers());

  it('coalesces a burst of webhook deliveries into one sync', async () => {
    vi.useFakeTimers();
    const { monitor, repo, city } = setup();
    repo.findPlotByRepoId.mockResolvedValue(plot());

    monitor.requestSync(101, 'push');
    monitor.requestSync(101, 'push');
    monitor.requestSync(101, 'star');
    await vi.advanceTimersByTimeAsync(2_500);

    expect(repo.findPlotByRepoId).toHaveBeenCalledOnce();
    expect(city.syncWithToken).toHaveBeenCalledOnce();
  });
});
