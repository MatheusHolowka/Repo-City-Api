import {
  HttpException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { UserTokenService } from '../auth/user-token.service.js';
import { CityRepository } from '../city/city.repository.js';
import { CityService } from '../city/city.service.js';
import type { Env } from '../config/env.js';
import type { PlotRow } from '../database/schema.js';
import {
  GithubApiClient,
  GithubRateLimitException,
} from '../github/github-api.client.js';
import { isCheckDue, isFullRefreshDue } from './monitor-schedule.js';

const INTERVAL_NAME = 'repo-monitor';
/** Plots checked in parallel within one tick. */
const CONCURRENCY = 4;
/** Webhook deliveries for one repository within this window become one sync. */
const WEBHOOK_DEBOUNCE_MS = 2_000;
/** Pause after a rate limit that gave no reset time. */
const DEFAULT_RATE_LIMIT_PAUSE_MS = 60_000;

export type CheckOutcome = 'unchanged' | 'synced' | 'skipped';

export interface TickResult {
  tick: number;
  checked: number;
  synced: number;
  skipped: number;
  /** The tick did not run: a previous one was still going, or GitHub's rate limit is cooling down. */
  idle?: 'busy' | 'rate_limited';
}

/**
 * Watches every plot's default branch for new commits, so the city reacts
 * even on localhost, with no webhook. Each check sends the last ETag of the
 * commits list: while nothing changed GitHub answers 304, which does not
 * count against the rate limit. A new commit triggers a full sync, whose
 * events reach every open stream.
 */
@Injectable()
export class RepoMonitorService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RepoMonitorService.name);
  private tick = 0;
  private running = false;
  private pausedUntil = 0;
  private readonly debounced = new Map<number, NodeJS.Timeout>();
  /** Plots whose last check failed for the same reason: logged once, not every tick. */
  private readonly quietFailures = new Map<number, string>();

  constructor(
    private readonly repo: CityRepository,
    private readonly city: CityService,
    private readonly tokens: UserTokenService,
    private readonly api: GithubApiClient,
    private readonly config: ConfigService<Env, true>,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.get('REPO_MONITOR_ENABLED', { infer: true })) {
      this.logger.log('Commit monitor disabled (REPO_MONITOR_ENABLED=false)');
      return;
    }
    const every = this.config.get('REPO_POLL_INTERVAL_MS', { infer: true });
    const handle = setInterval(() => void this.runTick(), every);
    this.scheduler.addInterval(INTERVAL_NAME, handle);
    this.logger.log(
      `Commit monitor checking every ${Math.round(every / 1000)}s`,
    );
  }

  onApplicationShutdown(): void {
    if (this.scheduler.doesExist('interval', INTERVAL_NAME))
      this.scheduler.deleteInterval(INTERVAL_NAME);
    for (const timer of this.debounced.values()) clearTimeout(timer);
    this.debounced.clear();
  }

  /** One pass over the plots that are due. Never throws: a failing plot doesn't stop the others. */
  async runTick(now = Date.now()): Promise<TickResult> {
    if (this.running)
      return {
        tick: this.tick,
        checked: 0,
        synced: 0,
        skipped: 0,
        idle: 'busy',
      };
    if (now < this.pausedUntil) {
      return {
        tick: this.tick,
        checked: 0,
        synced: 0,
        skipped: 0,
        idle: 'rate_limited',
      };
    }

    this.running = true;
    const tick = ++this.tick;
    const result: TickResult = { tick, checked: 0, synced: 0, skipped: 0 };
    try {
      const due = (await this.repo.allPlotRows()).filter((plot) =>
        isCheckDue(plot, tick, now),
      );
      for (
        let i = 0;
        i < due.length && now >= this.pausedUntil;
        i += CONCURRENCY
      ) {
        const outcomes = await Promise.all(
          due
            .slice(i, i + CONCURRENCY)
            .map((plot) => this.checkPlot(plot, now)),
        );
        for (const outcome of outcomes) {
          result.checked++;
          if (outcome === 'synced') result.synced++;
          if (outcome === 'skipped') result.skipped++;
        }
      }
      if (result.synced > 0)
        this.logger.log(
          `Tick ${tick}: ${result.synced} of ${result.checked} plots changed`,
        );
      return result;
    } catch (error) {
      this.logger.error(`Tick ${tick} failed: ${describe(error)}`);
      return result;
    } finally {
      this.running = false;
    }
  }

  /**
   * Asks GitHub for the default branch's latest commit with the stored ETag.
   * Syncs when it moved, or when the periodic full refresh is due.
   */
  async checkPlot(plot: PlotRow, now = Date.now()): Promise<CheckOutcome> {
    try {
      const token = await this.tokens.getAccessToken(plot.userId);
      const branch = plot.defaultBranch
        ? `&sha=${encodeURIComponent(plot.defaultBranch)}`
        : '';
      const { status, data, headers } = await this.api.rest<
        { sha: string }[] | null
      >(
        token,
        `/repos/${plot.ownerLogin}/${plot.repoName}/commits?per_page=1${branch}`,
        { etag: plot.commitsEtag, allow: [304, 409] }, // 409: the repository is empty
      );

      const latestSha =
        status === 200
          ? (data?.[0]?.sha ?? null)
          : status === 409
            ? null
            : plot.lastCommitSha;
      const moved = status !== 304 && latestSha !== plot.lastCommitSha;
      const refreshDue = isFullRefreshDue(
        plot,
        now,
        this.config.get('REPO_FULL_REFRESH_MS', { infer: true }),
      );

      if (status !== 304) {
        const etag = headers.get('etag');
        if (etag !== plot.commitsEtag)
          await this.repo.updateCommitsEtag(plot.id, etag);
      }
      this.quietFailures.delete(plot.id);

      if (!moved && !refreshDue) return 'unchanged';
      const { events } = await this.city.syncWithToken(
        plot,
        token,
        plot.userId,
      );
      if (moved)
        this.logger.log(
          `New commits on ${plot.fullName} (${events.length} event(s))`,
        );
      return 'synced';
    } catch (error) {
      return this.handleFailure(plot, error);
    }
  }

  /** From the webhook: re-reads one repository soon, coalescing a burst of deliveries. */
  requestSync(githubRepoId: number, reason: string): void {
    clearTimeout(this.debounced.get(githubRepoId));
    this.debounced.set(
      githubRepoId,
      setTimeout(() => {
        this.debounced.delete(githubRepoId);
        void this.syncNow(githubRepoId, reason);
      }, WEBHOOK_DEBOUNCE_MS),
    );
  }

  private async syncNow(githubRepoId: number, reason: string): Promise<void> {
    const plot = await this.repo.findPlotByRepoId(githubRepoId);
    if (!plot) return;
    try {
      const token = await this.tokens.getAccessToken(plot.userId);
      const { events } = await this.city.syncWithToken(
        plot,
        token,
        plot.userId,
      );
      this.logger.log(
        `Webhook ${reason} on ${plot.fullName}: ${events.length} event(s)`,
      );
    } catch (error) {
      this.handleFailure(plot, error);
    }
  }

  private handleFailure(plot: PlotRow, error: unknown): CheckOutcome {
    if (error instanceof GithubRateLimitException) {
      const body = error.getResponse() as { resetAt?: string | null };
      const resetAt = body.resetAt
        ? Date.parse(body.resetAt)
        : Date.now() + DEFAULT_RATE_LIMIT_PAUSE_MS;
      this.pausedUntil = Math.max(this.pausedUntil, resetAt);
      this.logger.warn(
        `GitHub rate limit reached: monitor paused until ${new Date(this.pausedUntil).toISOString()}`,
      );
      return 'skipped';
    }
    // A revoked token (401), a deleted or renamed repository (404): keep the plot, say it once.
    const reason =
      error instanceof HttpException
        ? `${error.getStatus()} ${error.message}`
        : describe(error);
    if (this.quietFailures.get(plot.id) !== reason) {
      this.quietFailures.set(plot.id, reason);
      this.logger.warn(`Cannot check ${plot.fullName}: ${reason}`);
    }
    return 'skipped';
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
