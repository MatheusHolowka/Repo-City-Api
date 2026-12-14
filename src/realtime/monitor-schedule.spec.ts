import {
  isCheckDue,
  isFullRefreshDue,
  vitalityOf,
} from './monitor-schedule.js';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 14);
const plot = (id: number, daysAgo: number | null) => ({
  id,
  lastCommitAt: daysAgo === null ? null : new Date(now - daysAgo * DAY),
  lastPushAt: null,
});

describe('vitalityOf', () => {
  it.each([
    [0, 'hot'],
    [7, 'hot'],
    [8, 'warm'],
    [60, 'warm'],
    [61, 'dormant'],
    [null, 'dormant'],
  ] as const)(
    'a repository last committed %s days ago is %s',
    (days, vitality) => {
      expect(vitalityOf(plot(1, days), now)).toBe(vitality);
    },
  );

  it('uses the latest of the last commit and the last push', () => {
    expect(
      vitalityOf(
        {
          lastCommitAt: new Date(now - 90 * DAY),
          lastPushAt: new Date(now - DAY),
        },
        now,
      ),
    ).toBe('hot');
  });
});

describe('isCheckDue', () => {
  const countDue = (p: ReturnType<typeof plot>) =>
    Array.from({ length: 12 }, (_, i) => i + 1).filter((tick) =>
      isCheckDue(p, tick, now),
    ).length;

  it('checks hot repositories every tick, warm every 2nd, dormant every 6th', () => {
    expect(countDue(plot(1, 1))).toBe(12);
    expect(countDue(plot(1, 30))).toBe(6);
    expect(countDue(plot(1, 365))).toBe(2);
  });

  it('spreads dormant repositories over different ticks', () => {
    const firstTick = (id: number) =>
      [1, 2, 3, 4, 5, 6].find((t) => isCheckDue(plot(id, 365), t, now));
    expect(new Set([1, 2, 3, 4, 5, 6].map(firstTick)).size).toBe(6);
  });
});

describe('isFullRefreshDue', () => {
  it('is due for a plot never synced, or synced longer ago than the interval', () => {
    expect(isFullRefreshDue({ lastSyncedAt: null }, now, 60_000)).toBe(true);
    expect(
      isFullRefreshDue({ lastSyncedAt: new Date(now - 60_000) }, now, 60_000),
    ).toBe(true);
    expect(
      isFullRefreshDue({ lastSyncedAt: new Date(now - 59_000) }, now, 60_000),
    ).toBe(false);
  });
});
