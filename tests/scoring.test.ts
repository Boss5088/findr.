import { describe, expect, it } from 'vitest';
import {
  canTransitionMatchStatus,
  canTransitionRecoveryStep,
  clampScore,
  computeCategoryAttributeScore,
  computeLocationProximityScore,
  computeTimeProximityScore,
  computeWeightedScore,
  getConfidenceLabel,
  getRecoveryStepIndex,
  normalizeWeights,
} from '../src/shared/scoring.ts';
import { DEFAULT_MATCHING_WEIGHTS } from '../src/shared/types.ts';

describe('scoring engine', () => {
  it('clamps out-of-range and non-finite scores safely', () => {
    expect(clampScore(-12)).toBe(0);
    expect(clampScore(148.6)).toBe(100);
    expect(clampScore(74.6)).toBe(75);
    expect(clampScore(Number.NaN)).toBe(0);
    expect(clampScore(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('normalizes arbitrary matching weights and falls back to defaults when zero', () => {
    expect(
      normalizeWeights({ visual: 0, description: 0, location: 0, time: 0, attributes: 0 }),
    ).toEqual(DEFAULT_MATCHING_WEIGHTS);

    const normalized = normalizeWeights({
      visual: 70,
      description: 50,
      location: 30,
      time: 20,
      attributes: 30,
    });
    expect(normalized).toEqual({
      visual: 35,
      description: 25,
      location: 15,
      time: 10,
      attributes: 15,
    });

    const clampedNegative = normalizeWeights({
      visual: -10,
      description: 50,
      location: 50,
      time: 0,
      attributes: 0,
    });
    expect(clampedNegative.visual).toBe(0);
    expect(clampedNegative.description).toBe(50);
    expect(clampedNegative.location).toBe(50);
  });

  it('computes accurate explainable weighted scores with default and custom weights', () => {
    const breakdown = {
      visual: 90,
      description: 80,
      location: 100,
      time: 90,
      attributes: 70,
    };
    // 90*0.35 + 80*0.25 + 100*0.15 + 90*0.10 + 70*0.15 = 31.5 + 20 + 15 + 9 + 10.5 = 86
    expect(computeWeightedScore(breakdown)).toBe(86);

    const visualOnly = computeWeightedScore(breakdown, {
      visual: 100,
      description: 0,
      location: 0,
      time: 0,
      attributes: 0,
    });
    expect(visualOnly).toBe(90);

    expect(
      computeWeightedScore(breakdown, {
        visual: 0,
        description: 0,
        location: 0,
        time: 0,
        attributes: 0,
      }),
    ).toBe(0);
  });

  it('maps overall scores to expected confidence labels', () => {
    expect(getConfidenceLabel(92)).toBe('Strong Match');
    expect(getConfidenceLabel(76)).toBe('Strong Match');
    expect(getConfidenceLabel(75)).toBe('Possible Match');
    expect(getConfidenceLabel(52)).toBe('Possible Match');
    expect(getConfidenceLabel(51)).toBe('Low Confidence');
    expect(getConfidenceLabel(0)).toBe('Low Confidence');
  });

  it('scores location proximity accurately across exact, overlapping, same-campus, and cross-campus pairs', () => {
    const exact = computeLocationProximityScore(
      'North Science Library',
      'north science library',
      'Northgate University',
      'Northgate University',
    );
    expect(exact.score).toBe(100);

    const overlap = computeLocationProximityScore(
      'North Science Library 2nd Floor',
      'North Science Library Cafe',
      'Northgate University',
      'Northgate University',
    );
    expect(overlap.score).toBeGreaterThan(60);
    expect(overlap.score).toBeLessThan(100);

    const sameCampus = computeLocationProximityScore(
      'Engineering Hall',
      'Athletic Center',
      'Northgate University',
      'Northgate University',
    );
    expect(sameCampus.score).toBe(48);

    const differentCampus = computeLocationProximityScore(
      'Engineering Hall',
      'Athletic Center',
      'Northgate University',
      'Westfield College',
    );
    expect(differentCampus.score).toBe(18);
  });

  it('scores temporal proximity and penalizes found dates significantly before loss date', () => {
    expect(computeTimeProximityScore('2026-11-10', '2026-11-10', '09:00', '11:30').score).toBe(98);
    expect(computeTimeProximityScore('2026-11-10', '2026-11-11', '09:00', '07:00').score).toBe(90);
    expect(computeTimeProximityScore('2026-11-10', '2026-11-13').score).toBe(78);
    expect(computeTimeProximityScore('2026-11-10', '2026-11-16').score).toBe(62);
    expect(computeTimeProximityScore('2026-11-10', '2026-11-25').score).toBe(42);
    expect(computeTimeProximityScore('2026-11-01', '2026-12-05').score).toBe(22);

    const earlier = computeTimeProximityScore('2026-11-15', '2026-11-10');
    expect(earlier.score).toBeLessThanOrEqual(40);
    expect(earlier.comparison).toContain('earlier');

    const malformed = computeTimeProximityScore('not-a-date', '2026-11-10');
    expect(malformed.score).toBe(50);
  });

  it('scores category and extracted AI attribute overlap', () => {
    const fullMatch = computeCategoryAttributeScore(
      {
        category: 'Electronics',
        aiAttributes: {
          primaryColor: 'Silver',
          brand: 'Sony',
          material: 'Aluminum',
        },
      },
      {
        category: 'Electronics',
        aiAttributes: {
          primaryColor: 'silver',
          brand: 'SONY',
          material: 'aluminum',
        },
      },
    );
    expect(fullMatch).toBe(100);

    const unknownBrand = computeCategoryAttributeScore(
      {
        category: 'Accessories',
        aiAttributes: { brand: 'Unknown', primaryColor: 'Black' },
      },
      {
        category: 'Accessories',
        aiAttributes: { brand: 'unknown', primaryColor: 'Brown' },
      },
    );
    expect(unknownBrand).toBe(65);

    const mismatch = computeCategoryAttributeScore(
      { category: 'Electronics' },
      { category: 'Keys' },
    );
    expect(mismatch).toBe(20);
  });

  it('enforces valid match status transitions and terminal locks for non-admins', () => {
    expect(canTransitionMatchStatus('pending', 'claimed')).toBe(true);
    expect(canTransitionMatchStatus('pending', 'recovered')).toBe(false);
    expect(canTransitionMatchStatus('verified', 'recovered')).toBe(true);
    expect(canTransitionMatchStatus('recovered', 'pending')).toBe(false);
    expect(canTransitionMatchStatus('recovered', 'pending', true)).toBe(true);
  });

  it('enforces bounded forward progression on the 7-step recovery workflow', () => {
    expect(getRecoveryStepIndex('match_detected')).toBe(0);
    expect(getRecoveryStepIndex('recovery_completed')).toBe(6);

    expect(canTransitionRecoveryStep('match_detected', 'claim_submitted')).toBe(true);
    expect(canTransitionRecoveryStep('match_detected', 'ownership_verification')).toBe(true);
    expect(canTransitionRecoveryStep('match_detected', 'recovery_completed')).toBe(false);
    expect(canTransitionRecoveryStep('recovery_coordination', 'claim_submitted')).toBe(false);
    expect(canTransitionRecoveryStep('recovery_completed', 'item_handed_over')).toBe(false);
    expect(canTransitionRecoveryStep('recovery_completed', 'item_handed_over', true)).toBe(true);
  });
});
