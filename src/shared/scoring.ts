import type {
  ConfidenceLabel,
  ItemReport,
  MatchingWeights,
  MatchStatus,
  RecoveryStep,
  ScoreBreakdown,
} from './types.ts';
import { DEFAULT_MATCHING_WEIGHTS, RECOVERY_STEPS } from './types.ts';

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)));
}

export function normalizeWeights(weights: MatchingWeights): MatchingWeights {
  const safe = {
    visual: Math.max(0, Number(weights.visual) || 0),
    description: Math.max(0, Number(weights.description) || 0),
    location: Math.max(0, Number(weights.location) || 0),
    time: Math.max(0, Number(weights.time) || 0),
    attributes: Math.max(0, Number(weights.attributes) || 0),
  };

  const sum = safe.visual + safe.description + safe.location + safe.time + safe.attributes;
  if (sum <= 0) {
    return { ...DEFAULT_MATCHING_WEIGHTS };
  }

  return {
    visual: Math.round((safe.visual / sum) * 100),
    description: Math.round((safe.description / sum) * 100),
    location: Math.round((safe.location / sum) * 100),
    time: Math.round((safe.time / sum) * 100),
    attributes: Math.round((safe.attributes / sum) * 100),
  };
}

export function computeWeightedScore(
  breakdown: ScoreBreakdown,
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS,
): number {
  const totalWeight =
    Math.max(0, weights.visual) +
    Math.max(0, weights.description) +
    Math.max(0, weights.location) +
    Math.max(0, weights.time) +
    Math.max(0, weights.attributes);

  if (totalWeight <= 0) return 0;

  const weighted =
    (clampScore(breakdown.visual) * Math.max(0, weights.visual) +
      clampScore(breakdown.description) * Math.max(0, weights.description) +
      clampScore(breakdown.location) * Math.max(0, weights.location) +
      clampScore(breakdown.time) * Math.max(0, weights.time) +
      clampScore(breakdown.attributes) * Math.max(0, weights.attributes)) /
    totalWeight;

  return clampScore(weighted);
}

export function getConfidenceLabel(score: number): ConfidenceLabel {
  if (score >= 76) return 'Strong Match';
  if (score >= 52) return 'Possible Match';
  return 'Low Confidence';
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !['the', 'and', 'near', 'floor', 'room', 'at', 'in', 'of'].includes(t)),
  );
}

export function computeLocationProximityScore(
  lostLocation: string,
  foundLocation: string,
  lostCampus?: string,
  foundCampus?: string,
): { score: number; comparison: string } {
  const a = lostLocation.trim().toLowerCase();
  const b = foundLocation.trim().toLowerCase();

  if (a && a === b) {
    return { score: 100, comparison: `Same reported location (${lostLocation})` };
  }

  const sameCampus =
    !lostCampus || !foundCampus || lostCampus.trim().toLowerCase() === foundCampus.trim().toLowerCase();
  const tokensA = tokenize(lostLocation);
  const tokensB = tokenize(foundLocation);

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;

  if (overlap > 0 && union > 0) {
    const base = Math.round(58 + (overlap / union) * 37);
    const score = sameCampus ? clampScore(base) : clampScore(base - 25);
    return {
      score,
      comparison: `Adjacent / overlapping building zone (${lostLocation} vs ${foundLocation})`,
    };
  }

  if (sameCampus) {
    return {
      score: 48,
      comparison: `Different areas within same campus (${lostLocation} vs ${foundLocation})`,
    };
  }

  return {
    score: 18,
    comparison: `Different campuses (${lostLocation} vs ${foundLocation})`,
  };
}

export function computeTimeProximityScore(
  lostDate: string,
  foundDate: string,
  lostTime?: string,
  foundTime?: string,
): { score: number; comparison: string } {
  const lostMs = Date.parse(`${lostDate}T${lostTime && /^\d{2}:\d{2}/.test(lostTime) ? lostTime : '12:00'}:00Z`);
  const foundMs = Date.parse(`${foundDate}T${foundTime && /^\d{2}:\d{2}/.test(foundTime) ? foundTime : '12:00'}:00Z`);

  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) {
    return { score: 50, comparison: `Reported lost ${lostDate}, found ${foundDate}` };
  }

  const diffHours = (foundMs - lostMs) / (1000 * 60 * 60);
  const absHours = Math.abs(diffHours);

  // If found significantly before reported lost date (> 36h), lower likelihood (may be user date typo)
  if (diffHours < -36) {
    const days = Math.round(absHours / 24);
    return {
      score: clampScore(Math.max(10, 40 - days * 5)),
      comparison: `Found date is ~${days} day${days === 1 ? '' : 's'} earlier than reported loss (verify dates)`,
    };
  }

  if (absHours <= 4) {
    return { score: 98, comparison: `Found within ${Math.max(1, Math.round(absHours))} hour(s) of loss` };
  }
  if (absHours <= 24) {
    return { score: 90, comparison: `Same 24-hour window (~${Math.round(absHours)}h apart)` };
  }
  const days = Math.round(absHours / 24);
  if (days <= 3) {
    return { score: 78, comparison: `Found ${days} day${days === 1 ? '' : 's'} after reported loss` };
  }
  if (days <= 7) {
    return { score: 62, comparison: `Found ${days} days apart` };
  }
  if (days <= 21) {
    return { score: 42, comparison: `Found ${days} days apart` };
  }
  return { score: 22, comparison: `Found ${days} days apart` };
}

export function computeCategoryAttributeScore(lost: Pick<ItemReport, 'category' | 'aiAttributes'>, found: Pick<ItemReport, 'category' | 'aiAttributes'>): number {
  let score = lost.category === found.category ? 65 : 20;

  const la = lost.aiAttributes;
  const fa = found.aiAttributes;
  if (la && fa) {
    if (la.primaryColor && fa.primaryColor && la.primaryColor.toLowerCase() === fa.primaryColor.toLowerCase()) {
      score += 15;
    }
    if (la.brand && fa.brand && la.brand.toLowerCase() !== 'unknown' && la.brand.toLowerCase() === fa.brand.toLowerCase()) {
      score += 12;
    }
    if (la.material && fa.material && la.material.toLowerCase() === fa.material.toLowerCase()) {
      score += 8;
    }
  }
  return clampScore(score);
}

const MATCH_TRANSITIONS: Record<MatchStatus, MatchStatus[]> = {
  pending: ['claimed', 'verifying', 'manual_review', 'rejected'],
  claimed: ['verifying', 'manual_review', 'rejected'],
  verifying: ['verified', 'manual_review', 'rejected'],
  manual_review: ['verified', 'verifying', 'rejected'],
  verified: ['recovered', 'manual_review'],
  rejected: ['pending'], // admin reopen
  recovered: [], // terminal
};

export function canTransitionMatchStatus(current: MatchStatus, next: MatchStatus, isAdmin = false): boolean {
  if (current === next) return true;
  if (isAdmin) return true;
  return MATCH_TRANSITIONS[current]?.includes(next) ?? false;
}

export function getRecoveryStepIndex(step: RecoveryStep): number {
  return RECOVERY_STEPS.findIndex((s) => s.key === step);
}

export function canTransitionRecoveryStep(current: RecoveryStep, next: RecoveryStep, isAdmin = false): boolean {
  if (current === next) return true;
  if (isAdmin) return true;
  if (current === 'recovery_completed') return false;
  const currIdx = getRecoveryStepIndex(current);
  const nextIdx = getRecoveryStepIndex(next);
  return currIdx !== -1 && nextIdx !== -1 && nextIdx >= currIdx && nextIdx <= currIdx + 2;
}
