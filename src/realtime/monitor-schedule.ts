import type { PlotRow } from '../database/schema.js';

const DAY = 86_400_000;

/** How the city shows a repository's activity: the monitor checks lively ones more often. */
export type Vitality = 'hot' | 'warm' | 'dormant';

export function vitalityOf(
  plot: Pick<PlotRow, 'lastCommitAt' | 'lastPushAt'>,
  now: number,
): Vitality {
  const last = Math.max(
    plot.lastCommitAt?.getTime() ?? 0,
    plot.lastPushAt?.getTime() ?? 0,
  );
  const age = now - last;
  if (age <= 7 * DAY) return 'hot';
  if (age <= 60 * DAY) return 'warm';
  return 'dormant';
}

/** Hot repositories every tick, warm ones every 2nd, dormant ones every 6th. */
export const TICKS_BETWEEN_CHECKS: Readonly<Record<Vitality, number>> = {
  hot: 1,
  warm: 2,
  dormant: 6,
};

/** Whether `plot` is checked on tick number `tick` (1, 2, 3, …). Plots are spread over ticks by id. */
export function isCheckDue(
  plot: Pick<PlotRow, 'id' | 'lastCommitAt' | 'lastPushAt'>,
  tick: number,
  now: number,
): boolean {
  const every = TICKS_BETWEEN_CHECKS[vitalityOf(plot, now)];
  return (tick + plot.id) % every === 0;
}

/**
 * Stars, forks, pull requests and releases change without a commit, so each
 * plot also gets a full re-read now and then, even when its commits answer 304.
 */
export function isFullRefreshDue(
  plot: Pick<PlotRow, 'lastSyncedAt'>,
  now: number,
  fullRefreshMs: number,
): boolean {
  return (
    !plot.lastSyncedAt || now - plot.lastSyncedAt.getTime() >= fullRefreshMs
  );
}
