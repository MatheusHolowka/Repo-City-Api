import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  isNull,
  lt,
  sql,
  sum,
} from 'drizzle-orm';
import type { Database } from '../database/database.js';
import {
  cityEvents,
  cityPlots,
  cityRuins,
  users,
  type EventRow,
  type NewPlotRow,
  type PlotRow,
  type RuinRow,
} from '../database/schema.js';
import type { PlotOwnerDto } from './city.dto.js';
import type { NewCityEvent } from './plot-events.js';

export interface PlotWithOwner {
  plot: PlotRow;
  owner: PlotOwnerDto;
}

export interface EventWithPlot {
  event: EventRow;
  plot: Pick<PlotRow, 'fullName' | 'gridX' | 'gridY'>;
}

const ownerColumns = {
  id: users.id,
  username: users.username,
  avatarUrl: users.avatarUrl,
};
const eventPlotColumns = {
  fullName: cityPlots.fullName,
  gridX: cityPlots.gridX,
  gridY: cityPlots.gridY,
};

@Injectable()
export class CityRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async allPlots(): Promise<PlotWithOwner[]> {
    return this.db
      .select({ plot: cityPlots, owner: ownerColumns })
      .from(cityPlots)
      .innerJoin(users, eq(users.id, cityPlots.userId))
      .orderBy(cityPlots.id);
  }

  async findPlot(id: number): Promise<PlotWithOwner | undefined> {
    const [row] = await this.db
      .select({ plot: cityPlots, owner: ownerColumns })
      .from(cityPlots)
      .innerJoin(users, eq(users.id, cityPlots.userId))
      .where(eq(cityPlots.id, id))
      .limit(1);
    return row;
  }

  /** Every plot, for the commit monitor. */
  async allPlotRows(): Promise<PlotRow[]> {
    return this.db.select().from(cityPlots).orderBy(cityPlots.id);
  }

  async findPlotByRepoId(githubRepoId: number): Promise<PlotRow | undefined> {
    const [row] = await this.db
      .select()
      .from(cityPlots)
      .where(eq(cityPlots.githubRepoId, githubRepoId))
      .limit(1);
    return row;
  }

  async findPlotRow(id: number): Promise<PlotRow | undefined> {
    const [row] = await this.db
      .select()
      .from(cityPlots)
      .where(eq(cityPlots.id, id))
      .limit(1);
    return row;
  }

  /** Remembers the commits list's ETag: the next check sends it, and a 304 is free. */
  async updateCommitsEtag(id: number, etag: string | null): Promise<void> {
    await this.db
      .update(cityPlots)
      .set({ commitsEtag: etag })
      .where(eq(cityPlots.id, id));
  }

  async existsByRepoId(githubRepoId: number): Promise<boolean> {
    return (
      (await this.db.$count(
        cityPlots,
        eq(cityPlots.githubRepoId, githubRepoId),
      )) > 0
    );
  }

  async occupiedCells(): Promise<{ x: number; y: number }[]> {
    return this.db
      .select({ x: cityPlots.gridX, y: cityPlots.gridY })
      .from(cityPlots);
  }

  /** Inserts the plot and its `plot_created` event together. Unique violations propagate to the caller. */
  async insertPlot(
    values: NewPlotRow,
    event: NewCityEvent,
  ): Promise<{ plot: PlotRow; event: EventRow }> {
    return this.db.transaction(async (tx) => {
      const [plot] = await tx.insert(cityPlots).values(values).returning();
      // A new building on a crater: the ruin is gone.
      await tx
        .delete(cityRuins)
        .where(
          and(eq(cityRuins.gridX, plot.gridX), eq(cityRuins.gridY, plot.gridY)),
        );
      const [created] = await tx
        .insert(cityEvents)
        .values(toEventValues(plot.id, event))
        .returning();
      return { plot, event: created };
    });
  }

  /**
   * Applies a sync if nobody synced the plot since `expectedSyncedAt` was read:
   * of two concurrent syncs, only one writes and records events. `undefined` when it lost.
   */
  async applySync(
    id: number,
    expectedSyncedAt: Date | null,
    changes: Partial<NewPlotRow>,
    events: NewCityEvent[],
  ): Promise<{ plot: PlotRow; events: EventRow[] } | undefined> {
    return this.db.transaction(async (tx) => {
      const [plot] = await tx
        .update(cityPlots)
        .set(changes)
        .where(
          and(
            eq(cityPlots.id, id),
            expectedSyncedAt
              ? eq(cityPlots.lastSyncedAt, expectedSyncedAt)
              : isNull(cityPlots.lastSyncedAt),
          ),
        )
        .returning();
      if (!plot) return undefined;
      const inserted = events.length
        ? await tx
            .insert(cityEvents)
            .values(events.map((e) => toEventValues(id, e)))
            .returning()
        : [];
      return { plot, events: inserted };
    });
  }

  /**
   * Deletes the plot only if `userId` owns it; its events go with it (cascade).
   * Leaves a ruin on its cell, returned; `undefined` when nothing was deleted.
   */
  async deleteOwnedPlot(
    id: number,
    userId: number,
  ): Promise<RuinRow | undefined> {
    return this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ plot: cityPlots, username: users.username })
        .from(cityPlots)
        .innerJoin(users, eq(users.id, cityPlots.userId))
        .where(and(eq(cityPlots.id, id), eq(cityPlots.userId, userId)));
      if (!found) return undefined;
      await tx.delete(cityPlots).where(eq(cityPlots.id, id));
      const ruin = {
        gridX: found.plot.gridX,
        gridY: found.plot.gridY,
        fullName: found.plot.fullName,
        builderUsername: found.username,
        primaryLanguage: found.plot.primaryLanguage,
        primaryLanguageColor: found.plot.primaryLanguageColor,
        tier: found.plot.tier,
        demolishedAt: new Date(),
      };
      const [row] = await tx
        .insert(cityRuins)
        .values(ruin)
        .onConflictDoUpdate({
          target: [cityRuins.gridX, cityRuins.gridY],
          set: ruin,
        })
        .returning();
      return row;
    });
  }

  async allRuins(): Promise<RuinRow[]> {
    return this.db.select().from(cityRuins).orderBy(cityRuins.id);
  }

  /** Newest first; `before` is the id cursor. One extra row tells whether there is a next page. */
  async events(
    limit: number,
    before?: number,
    plotId?: number,
  ): Promise<{ items: EventWithPlot[]; nextCursor: number | null }> {
    const rows = await this.db
      .select({ event: cityEvents, plot: eventPlotColumns })
      .from(cityEvents)
      .innerJoin(cityPlots, eq(cityPlots.id, cityEvents.plotId))
      .where(
        and(
          before ? lt(cityEvents.id, before) : undefined,
          plotId ? eq(cityEvents.plotId, plotId) : undefined,
        ),
      )
      .orderBy(desc(cityEvents.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? items[items.length - 1].event.id : null,
    };
  }

  async census() {
    const [totals] = await this.db
      .select({
        plots: count(cityPlots.id),
        occupants: countDistinct(cityPlots.userId),
        totalCommits: sum(cityPlots.commitsCount).mapWith(Number),
        totalLines: sum(cityPlots.estimatedLines).mapWith(Number),
        totalStars: sum(cityPlots.starsCount).mapWith(Number),
        totalForks: sum(cityPlots.forksCount).mapWith(Number),
        totalContributors: sum(cityPlots.contributorsCount).mapWith(Number),
        openPrs: sum(cityPlots.openPrsCount).mapWith(Number),
        openIssues: sum(cityPlots.openIssuesCount).mapWith(Number),
      })
      .from(cityPlots);

    const byTier = await this.db
      .select({ tier: cityPlots.tier, count: count() })
      .from(cityPlots)
      .groupBy(cityPlots.tier);

    const topOccupants = await this.db
      .select({
        id: users.id,
        username: users.username,
        avatarUrl: users.avatarUrl,
        plots: count(cityPlots.id),
        totalScore: sum(cityPlots.cityScore).mapWith(Number),
        totalCommits: sum(cityPlots.commitsCount).mapWith(Number),
      })
      .from(users)
      .innerJoin(cityPlots, eq(cityPlots.userId, users.id))
      .groupBy(users.id)
      .orderBy(desc(sql`sum(${cityPlots.cityScore})`))
      .limit(10);

    const [registered] = await this.db.select({ users: count() }).from(users);

    return { totals, byTier, topOccupants, registeredUsers: registered.users };
  }
}

function toEventValues(plotId: number, event: NewCityEvent) {
  return {
    plotId,
    type: event.type,
    actorLogin: event.actorLogin,
    actorAvatar: event.actorAvatar,
    summary: event.summary,
    metadataJson: JSON.stringify(event.metadata),
  };
}
