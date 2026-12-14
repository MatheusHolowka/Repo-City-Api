import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, inArray } from 'drizzle-orm';
import type { AppUser } from '../auth/auth.types.js';
import { UserTokenService } from '../auth/user-token.service.js';
import type { Database } from '../database/database.js';
import { cityPlots, users } from '../database/schema.js';
import { GithubMetricsService } from './github-metrics.service.js';
import type { GithubRepoSummary } from './github.types.js';

export interface GithubRepoListItem extends GithubRepoSummary {
  /** Set when the repository is already a property in the city (by anyone). */
  plot: { id: number; ownerUsername: string; isMine: boolean } | null;
}

@Controller('github')
export class GithubController {
  constructor(
    private readonly tokens: UserTokenService,
    private readonly metrics: GithubMetricsService,
    @InjectDrizzle() private readonly db: Database,
  ) {}

  /** The signed-in user's real GitHub repositories, flagged when already built. */
  @Get('repos')
  async repos(
    @CurrentUser() user: AppUser,
  ): Promise<{ repos: GithubRepoListItem[] }> {
    const token = await this.tokens.getAccessToken(user.id);
    const repos = await this.metrics.listUserRepos(token);
    if (repos.length === 0) return { repos: [] };

    const built = await this.db
      .select({
        id: cityPlots.id,
        githubRepoId: cityPlots.githubRepoId,
        userId: cityPlots.userId,
        username: users.username,
      })
      .from(cityPlots)
      .innerJoin(users, eq(users.id, cityPlots.userId))
      .where(
        inArray(
          cityPlots.githubRepoId,
          repos.map((r) => r.githubRepoId),
        ),
      );
    const byRepoId = new Map(built.map((b) => [b.githubRepoId, b]));

    return {
      repos: repos.map((repo) => {
        const plot = byRepoId.get(repo.githubRepoId);
        return {
          ...repo,
          plot: plot
            ? {
                id: plot.id,
                ownerUsername: plot.username,
                isMine: plot.userId === user.id,
              }
            : null,
        };
      }),
    };
  }
}
