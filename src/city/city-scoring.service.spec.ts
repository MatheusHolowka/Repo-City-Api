import type { Tier } from '../database/schema.js';
import {
  computeCityScore,
  MAX_SCORE,
  normalize,
  SCORE_WEIGHTS,
  TIERS,
  type ScoreInput,
} from './city-scoring.service.js';

const repo = (
  lines: number,
  commits: number,
  contributors: number,
  forks: number,
  stars: number,
): ScoreInput => ({
  estimatedLines: lines,
  commitsCount: commits,
  contributorsCount: contributors,
  forksCount: forks,
  starsCount: stars,
});

describe('computeCityScore', () => {
  it('weights add up to 1', () => {
    const total = Object.values(SCORE_WEIGHTS).reduce(
      (sum, w) => sum + w.weight,
      0,
    );
    expect(total).toBeCloseTo(1, 10);
  });

  it('scores an empty repository 0, as a tiny house', () => {
    const result = computeCityScore(repo(0, 0, 0, 0, 0));
    expect(result.score).toBe(0);
    expect(result.tier).toBe('tiny_house');
  });

  it.each<[string, ScoreInput, Tier]>([
    ['a hello world', repo(40, 2, 1, 0, 0), 'tiny_house'],
    ['a small solo project', repo(800, 15, 1, 0, 0), 'tiny_house'],
    ['a growing solo project', repo(3_000, 40, 1, 0, 2), 'tiny_house'],
    [
      'an active, consistent side project',
      repo(8_000, 150, 2, 1, 3),
      'middle_house',
    ],
    ['a maintained personal tool', repo(20_000, 300, 2, 3, 10), 'middle_house'],
    [
      'a robust project with its first forks',
      repo(30_000, 600, 4, 10, 50),
      'mansion',
    ],
    ['a small open-source library', repo(60_000, 1_200, 8, 40, 300), 'mansion'],
    [
      'a serious project with a team',
      repo(100_000, 2_000, 25, 200, 1_500),
      'office_building',
    ],
    [
      'a well-known library',
      repo(200_000, 4_000, 60, 800, 6_000),
      'office_building',
    ],
    [
      'a large, established project',
      repo(400_000, 8_000, 200, 3_000, 30_000),
      'corporate_tower',
    ],
    [
      'a framework the size of facebook/react',
      repo(900_000, 20_000, 1_700, 48_000, 235_000),
      'megacorp_hq',
    ],
    [
      'a framework the size of vercel/next.js',
      repo(1_500_000, 28_000, 3_500, 28_000, 130_000),
      'megacorp_hq',
    ],
  ])('%s is a %s', (_name, input, tier) => {
    expect(computeCityScore(input).tier).toBe(tier);
  });

  it('reaches each of the 6 tiers exactly at its floor', () => {
    expect(TIERS.map((t) => t.tier)).toEqual([
      'tiny_house',
      'middle_house',
      'mansion',
      'office_building',
      'corporate_tower',
      'megacorp_hq',
    ]);
    for (let i = 1; i < TIERS.length; i++)
      expect(TIERS[i].minScore).toBeGreaterThan(TIERS[i - 1].minScore);
  });

  it('never goes past the maximum, however big the repository', () => {
    const result = computeCityScore(repo(1e9, 1e7, 1e5, 1e7, 1e8));
    expect(result.score).toBe(MAX_SCORE);
    expect(result.tier).toBe('megacorp_hq');
    expect(result.nextTier).toBeNull();
    expect(result.progressToNext).toBe(1);
    expect(result.pointsToNext).toBe(0);
  });

  it('only grows when a metric grows', () => {
    const base = repo(10_000, 200, 3, 5, 20);
    const baseScore = computeCityScore(base).score;
    for (const key of Object.keys(base) as (keyof ScoreInput)[]) {
      expect(
        computeCityScore({ ...base, [key]: base[key] * 10 }).score,
      ).toBeGreaterThan(baseScore);
    }
  });

  it('reports progress towards the next tier', () => {
    const result = computeCityScore(repo(8_000, 150, 2, 1, 3));
    expect(result.tier).toBe('middle_house');
    expect(result.nextTier?.tier).toBe('mansion');
    expect(result.progressToNext).toBeGreaterThan(0);
    expect(result.progressToNext).toBeLessThan(1);
    expect(result.pointsToNext).toBe(480 - result.score);
  });

  it('explains the score: breakdown points sum to it', () => {
    const result = computeCityScore(repo(60_000, 1_200, 8, 40, 300));
    const sum = result.breakdown.reduce((s, b) => s + b.points, 0);
    expect(Math.abs(sum - result.score)).toBeLessThanOrEqual(1);
    expect(result.breakdown.map((b) => b.metric)).toEqual(
      Object.keys(SCORE_WEIGHTS),
    );
  });

  it('treats negative or invalid values as 0', () => {
    expect(normalize(-5, 100)).toBe(0);
    expect(normalize(Number.NaN, 100)).toBe(0);
  });
});
