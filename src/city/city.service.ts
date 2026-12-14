import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AppUser } from '../auth/auth.types.js';
import { UserTokenService } from '../auth/user-token.service.js';
import type { Env } from '../config/env.js';
import { isUniqueViolation } from '../database/database.js';
import type { PlotRow, Tier } from '../database/schema.js';
import { GithubMetricsService } from '../github/github-metrics.service.js';
import {
  CityBusEvent,
  type ActivityPayload,
  type PlotRemovedPayload,
  type PlotUpsertedPayload,
} from './city-events.js';
import { computeCityScore, TIERS } from './city-scoring.service.js';
import {
  toEventDto,
  toPlotDto,
  toRuinDto,
  type CityEventDto,
  type PlotDetailDto,
  type PlotDto,
  type RuinDto,
} from './city.dto.js';
import { CityRepository } from './city.repository.js';
import type { EventsQuery } from './city.schemas.js';
import { firstFreeCoord } from './plot-allocator.js';
import { diffPlotEvents, plotValuesFrom, scoreMetrics } from './plot-events.js';

/** Grid cells tried when another plot takes the chosen one at the same moment. */
const ALLOCATION_ATTEMPTS = 5;

export interface SyncResult {
  plot: PlotDto;
  events: CityEventDto[];
  /** Another sync of the same plot won the race: nothing was written by this one. */
  superseded: boolean;
}

@Injectable()
export class CityService {
  constructor(
    private readonly repo: CityRepository,
    private readonly tokens: UserTokenService,
    private readonly github: GithubMetricsService,
    private readonly bus: EventEmitter2,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** `viewer` is null for a visitor who is only peeking: nothing is theirs. */
  async snapshot(viewer: AppUser | null): Promise<{
    plots: PlotDto[];
    ruins: RuinDto[];
    census: Awaited<ReturnType<CityService['census']>>;
  }> {
    const [rows, ruins, census] = await Promise.all([
      this.repo.allPlots(),
      this.repo.allRuins(),
      this.census(),
    ]);
    return {
      plots: rows.map(({ plot, owner }) =>
        toPlotDto(plot, owner, viewer?.id ?? null),
      ),
      ruins: ruins.map(toRuinDto),
      census,
    };
  }

  async plotDetail(id: number, viewer: AppUser | null): Promise<PlotDetailDto> {
    const found = await this.repo.findPlot(id);
    if (!found) throw new NotFoundException('Plot not found');
    const { items } = await this.repo.events(20, undefined, id);
    return {
      ...toPlotDto(found.plot, found.owner, viewer?.id ?? null),
      scoreBreakdown: computeCityScore(found.plot).breakdown,
      recentEvents: items.map(({ event, plot }) => toEventDto(event, plot)),
    };
  }

  /** Reads the repository's real metrics with the user's token, then builds it on the next free lot. */
  async createPlot(
    user: AppUser,
    fullName: string,
  ): Promise<{ plot: PlotDto; event: CityEventDto }> {
    const [owner, name] = fullName.split('/');
    const token = await this.tokens.getAccessToken(user.id);
    const metrics = await this.github.collect(token, owner, name);

    if (metrics.isPrivate) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        error: 'Unprocessable Entity',
        errorCode: 'private_repository',
        message:
          'Repositórios privados ainda não entram na cidade compartilhada',
      });
    }
    const reference = this.config
      .get('REFERENCE_REPOSITORIES', { infer: true })
      .includes(metrics.fullName.toLowerCase());
    if (!metrics.viewerCanBuild && !reference) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        errorCode: 'not_a_maintainer',
        message:
          'Só quem tem permissão de escrita no repositório pode construí-lo',
      });
    }

    const score = scoreMetrics(metrics);
    const now = new Date();
    const values = {
      ...plotValuesFrom(metrics, score),
      userId: user.id,
      lastSyncedAt: now,
    };
    const event = {
      type: 'plot_created' as const,
      actorLogin: user.username,
      actorAvatar: user.avatarUrl,
      summary: `${user.username} construiu ${metrics.fullName}: ${tierLabel(score.tier)}`,
      metadata: { tier: score.tier, score: score.score },
    };

    const occupied = await this.repo.occupiedCells();
    for (let attempt = 0; attempt < ALLOCATION_ATTEMPTS; attempt++) {
      const cell = firstFreeCoord(occupied, attempt);
      try {
        const created = await this.repo.insertPlot(
          { ...values, gridX: cell.x, gridY: cell.y },
          event,
        );
        const owner = {
          id: user.id,
          username: user.username,
          avatarUrl: user.avatarUrl,
        };
        const createdEvent = toEventDto(created.event, created.plot);
        this.publishUpsert({ plot: created.plot, owner, reason: 'created' });
        this.publishActivity([createdEvent]);
        return {
          plot: toPlotDto(created.plot, owner, user.id),
          event: createdEvent,
        };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        if (await this.isAlreadyBuilt(metrics.githubRepoId)) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            errorCode: 'already_built',
            message: `${metrics.fullName} já está construído na cidade`,
          });
        }
        // The lot was taken concurrently: try the next free one.
      }
    }
    throw new ConflictException('The city is busy right now, try again');
  }

  /** Re-reads GitHub for a plot the user owns and records what changed. */
  async syncPlot(id: number, user: AppUser): Promise<SyncResult> {
    const found = await this.repo.findPlot(id);
    if (!found) throw new NotFoundException('Plot not found');
    if (found.plot.userId !== user.id)
      throw new ForbiddenException('Only the owner can sync this plot');
    return this.syncWithToken(
      found.plot,
      await this.tokens.getAccessToken(user.id),
      user.id,
    );
  }

  /** The sync itself, shared with the commit monitor (Marco 2), which uses the owner's token. */
  async syncWithToken(
    before: PlotRow,
    token: string,
    viewerId: number,
  ): Promise<SyncResult> {
    const metrics = await this.github.collect(
      token,
      before.ownerLogin,
      before.repoName,
    );
    const score = scoreMetrics(metrics);
    const changes = diffPlotEvents(before, metrics, score);
    const applied = await this.repo.applySync(
      before.id,
      before.lastSyncedAt,
      { ...plotValuesFrom(metrics, score), lastSyncedAt: new Date() },
      changes,
    );

    const current = await this.repo.findPlot(before.id);
    if (!current) throw new NotFoundException('Plot not found');
    const plot = toPlotDto(current.plot, current.owner, viewerId);
    if (!applied) return { plot, events: [], superseded: true };
    const events = applied.events.map((e) => toEventDto(e, applied.plot));
    this.publishUpsert({
      plot: current.plot,
      owner: current.owner,
      reason: 'synced',
    });
    this.publishActivity(events);
    return { plot, events, superseded: false };
  }

  async deletePlot(id: number, user: AppUser): Promise<void> {
    const ruin = await this.repo.deleteOwnedPlot(id, user.id);
    if (ruin) {
      this.bus.emit(CityBusEvent.PlotRemoved, {
        plotId: id,
        ownerId: user.id,
        ruin: toRuinDto(ruin),
      } satisfies PlotRemovedPayload);
      return;
    }
    const found = await this.repo.findPlot(id);
    if (!found) throw new NotFoundException('Plot not found');
    throw new ForbiddenException('Only the owner can demolish this plot');
  }

  async events(
    query: EventsQuery,
  ): Promise<{ events: CityEventDto[]; nextCursor: number | null }> {
    const { items, nextCursor } = await this.repo.events(
      query.limit,
      query.before,
      query.plotId,
    );
    return {
      events: items.map(({ event, plot }) => toEventDto(event, plot)),
      nextCursor,
    };
  }

  async census() {
    const { totals, byTier, topOccupants, registeredUsers } =
      await this.repo.census();
    const tierCounts = Object.fromEntries(
      TIERS.map((t) => [t.tier, 0]),
    ) as Record<Tier, number>;
    for (const { tier, count } of byTier) tierCounts[tier] = count;
    return {
      occupants: totals.occupants,
      registeredUsers,
      plots: totals.plots,
      totalCommits: totals.totalCommits ?? 0,
      totalLines: totals.totalLines ?? 0,
      totalStars: totals.totalStars ?? 0,
      totalForks: totals.totalForks ?? 0,
      totalContributors: totals.totalContributors ?? 0,
      openPrs: totals.openPrs ?? 0,
      openIssues: totals.openIssues ?? 0,
      byTier: tierCounts,
      topOccupants: topOccupants.map((o) => ({
        ...o,
        totalScore: o.totalScore ?? 0,
        totalCommits: o.totalCommits ?? 0,
      })),
    };
  }

  private publishUpsert(payload: PlotUpsertedPayload): void {
    this.bus.emit(CityBusEvent.PlotUpserted, payload);
  }

  /** Oldest first, so the live feed shows them in the order they happened. */
  private publishActivity(events: CityEventDto[]): void {
    for (const event of events) {
      this.bus.emit(CityBusEvent.Activity, { event } satisfies ActivityPayload);
    }
  }

  private async isAlreadyBuilt(githubRepoId: number): Promise<boolean> {
    return this.repo.existsByRepoId(githubRepoId);
  }
}

const tierLabel = (tier: Tier) =>
  TIERS.find((t) => t.tier === tier)?.label ?? tier;
