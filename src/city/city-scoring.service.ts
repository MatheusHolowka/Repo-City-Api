import { Injectable } from '@nestjs/common';
import type { Tier } from '../database/schema.js';

export interface ScoreInput {
  estimatedLines: number;
  commitsCount: number;
  contributorsCount: number;
  forksCount: number;
  starsCount: number;
}

export type ScoreMetric = keyof ScoreInput;

/**
 * Each metric contributes `weight × log10(1 + value) / log10(1 + reference)`,
 * capped at its weight: the reference is the value at which the metric is
 * "maxed out". Logarithms keep a 10× bigger repository from being 10× taller.
 */
export const SCORE_WEIGHTS: Readonly<
  Record<ScoreMetric, { weight: number; reference: number; label: string }>
> = {
  estimatedLines: {
    weight: 0.3,
    reference: 1_000_000,
    label: 'Volume de código (linhas estimadas)',
  },
  commitsCount: { weight: 0.25, reference: 20_000, label: 'Total de commits' },
  contributorsCount: {
    weight: 0.2,
    reference: 500,
    label: 'Pessoas envolvidas',
  },
  forksCount: { weight: 0.15, reference: 20_000, label: 'Forks' },
  starsCount: { weight: 0.1, reference: 100_000, label: 'Stars' },
};

export const MAX_SCORE = 1000;

/** Lowest score of each tier, ascending. Calibrated in city-scoring.service.spec.ts. */
export const TIERS: readonly { tier: Tier; minScore: number; label: string }[] =
  [
    { tier: 'tiny_house', minScore: 0, label: 'Casinha Pequena' },
    { tier: 'middle_house', minScore: 340, label: 'Casa de Classe Média' },
    { tier: 'mansion', minScore: 480, label: 'Mansão' },
    { tier: 'office_building', minScore: 640, label: 'Prédio Comercial' },
    { tier: 'corporate_tower', minScore: 830, label: 'Torre Corporativa' },
    { tier: 'megacorp_hq', minScore: 950, label: 'Sede de Megacorporação' },
  ];

export interface ScoreBreakdownItem {
  metric: ScoreMetric;
  label: string;
  value: number;
  weight: number;
  reference: number;
  /** Points this metric adds to the score (0 … weight × 1000). */
  points: number;
}

export interface CityScore {
  score: number;
  tier: Tier;
  tierLabel: string;
  tierIndex: number;
  nextTier: { tier: Tier; label: string; minScore: number } | null;
  /** 0–1 from this tier's floor to the next tier's; 1 at the top tier. */
  progressToNext: number;
  pointsToNext: number;
  breakdown: ScoreBreakdownItem[];
}

export function normalize(value: number, reference: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1, Math.log10(1 + value) / Math.log10(1 + reference));
}

export function computeCityScore(input: ScoreInput): CityScore {
  const breakdown = (Object.keys(SCORE_WEIGHTS) as ScoreMetric[]).map(
    (metric) => {
      const { weight, reference, label } = SCORE_WEIGHTS[metric];
      const value = input[metric];
      return {
        metric,
        label,
        value,
        weight,
        reference,
        points: MAX_SCORE * weight * normalize(value, reference),
      };
    },
  );
  const score = Math.round(
    breakdown.reduce((sum, item) => sum + item.points, 0),
  );

  const tierIndex = tierIndexFor(score);
  const current = TIERS[tierIndex];
  const next = TIERS[tierIndex + 1] ?? null;
  const progressToNext = next
    ? (score - current.minScore) / (next.minScore - current.minScore)
    : 1;

  return {
    score,
    tier: current.tier,
    tierLabel: current.label,
    tierIndex,
    nextTier: next
      ? { tier: next.tier, label: next.label, minScore: next.minScore }
      : null,
    progressToNext: Math.min(1, Math.max(0, progressToNext)),
    pointsToNext: next ? Math.max(0, next.minScore - score) : 0,
    breakdown: breakdown.map((item) => ({
      ...item,
      points: Math.round(item.points * 10) / 10,
    })),
  };
}

export function tierIndexFor(score: number): number {
  let index = 0;
  for (let i = 0; i < TIERS.length; i++)
    if (score >= TIERS[i].minScore) index = i;
  return index;
}

export function tierRank(tier: Tier): number {
  return TIERS.findIndex((t) => t.tier === tier);
}

@Injectable()
export class CityScoringService {
  score(input: ScoreInput): CityScore {
    return computeCityScore(input);
  }

  /** Weights and tier floors, for the inspector's "how is this computed" panel. */
  formula() {
    return {
      maxScore: MAX_SCORE,
      description:
        'score = 1000 × Σ peso × min(1, log10(1 + valor) / log10(1 + referência)). ' +
        'A escala logarítmica faz cada ordem de grandeza valer o mesmo tanto.',
      weights: (Object.keys(SCORE_WEIGHTS) as ScoreMetric[]).map((metric) => ({
        metric,
        ...SCORE_WEIGHTS[metric],
      })),
      tiers: TIERS,
    };
  }
}
