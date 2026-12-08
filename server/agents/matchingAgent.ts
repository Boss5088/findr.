import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { GEMINI_MODEL, getGeminiClient, withExponentialBackoff } from './geminiClient.ts';
import { loadLocalImageAsInlinePart } from './imageIntelligenceAgent.ts';
import {
  clampScore,
  computeCategoryAttributeScore,
  computeLocationProximityScore,
  computeTimeProximityScore,
  computeWeightedScore,
  getConfidenceLabel,
  normalizeWeights,
} from '../../src/shared/scoring.ts';
import type {
  AiAttributes,
  ConfidenceLabel,
  ItemCategory,
  MatchingWeights,
  ReportType,
  ScoreBreakdown,
} from '../../src/shared/types.ts';

export interface CandidateReportInput {
  id: string;
  type: ReportType;
  ownerId: string;
  campus: string;
  title: string;
  category: ItemCategory;
  publicDescription: string;
  imageUrls: string[];
  location: string;
  eventDate: string;
  eventTime?: string;
  aiAttributes?: AiAttributes;
}

const GeminiMatchItemSchema = z.object({
  candidateId: z.string().min(1),
  visualSimilarity: z.number().min(0).max(100),
  descriptionSimilarity: z.number().min(0).max(100),
  attributeSimilarity: z.number().min(0).max(100),
  matchingAttributes: z.array(z.string().max(80)).max(10),
  explanation: z.string().min(10).max(1100),
});

const GeminiBatchMatchSchema = z.object({
  evaluations: z.array(GeminiMatchItemSchema),
});

export interface ComputedMatchCandidate {
  lostReportId: string;
  foundReportId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  lostTitle: string;
  foundTitle: string;
  lostImageUrl: string;
  foundImageUrl: string;
  overallScore: number;
  confidenceLabel: ConfidenceLabel;
  scoreBreakdown: ScoreBreakdown;
  weightsUsed: MatchingWeights;
  matchingAttributes: string[];
  explanation: string;
  locationComparison: string;
  timeComparison: string;
}

export async function runMatchingAgent(params: {
  sourceReport: CandidateReportInput;
  candidates: CandidateReportInput[];
  weights: MatchingWeights;
  uploadsDir: string;
}): Promise<ComputedMatchCandidate[]> {
  if (params.candidates.length === 0) return [];

  const normalizedWeights = normalizeWeights(params.weights);
  // Pre-filter and limit to top 8 opposite-type candidates (same category prioritized) for API efficiency
  const oppositeType = params.sourceReport.type === 'lost' ? 'found' : 'lost';
  const filtered = params.candidates
    .filter((c) => c.id !== params.sourceReport.id && c.type === oppositeType)
    .sort((a, b) => {
      const catA = a.category === params.sourceReport.category ? 1 : 0;
      const catB = b.category === params.sourceReport.category ? 1 : 0;
      return catB - catA;
    })
    .slice(0, 8);

  if (filtered.length === 0) return [];

  const ai = getGeminiClient();

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  // Attach source report's primary local image if available
  const sourceImg = params.sourceReport.imageUrls[0]
    ? loadLocalImageAsInlinePart(params.sourceReport.imageUrls[0], params.uploadsDir)
    : null;
  if (sourceImg) {
    parts.push({ text: `PRIMARY SOURCE IMAGE (${params.sourceReport.type.toUpperCase()} ID: ${params.sourceReport.id}):` });
    parts.push({ inlineData: { mimeType: sourceImg.mimeType, data: sourceImg.data } });
  }

  // Attach up to 4 candidate local images for true multimodal visual comparison
  for (const cand of filtered.slice(0, 4)) {
    const cImg = cand.imageUrls[0] ? loadLocalImageAsInlinePart(cand.imageUrls[0], params.uploadsDir) : null;
    if (cImg) {
      parts.push({ text: `CANDIDATE IMAGE (${cand.type.toUpperCase()} ID: ${cand.id}):` });
      parts.push({ inlineData: { mimeType: cImg.mimeType, data: cImg.data } });
    }
  }

  const summarizeReport = (r: CandidateReportInput) => ({
    id: r.id,
    type: r.type,
    campus: r.campus,
    title: r.title,
    category: r.category,
    publicDescription: r.publicDescription,
    location: r.location,
    eventDate: r.eventDate,
    eventTime: r.eventTime || '',
    hasPhoto: r.imageUrls.length > 0,
    aiAttributes: r.aiAttributes || null,
  });

  parts.push({
    text: `You are the Matching Agent for findr., an explainable AI Lost & Found platform.
Compare the SOURCE report against every CANDIDATE report and score:
1. visualSimilarity (0-100): Visual similarity based on attached photos AND visual attributes (color, material, shape, finish). If photos are missing on either side, evaluate conservatively using described appearance and never exceed 75 solely from vague text.
2. descriptionSimilarity (0-100): Semantic overlap of item type, features, usage details, and text descriptions.
3. attributeSimilarity (0-100): Overlap of category, brand/model, primary/secondary color, material, and form factor.

CRITICAL HONESTY GUIDELINES:
- Never claim two items are identical merely because they look similar or share a category. Always state that ownership verification is required.
- Unrelated categories (e.g. leather wallet vs laptop) must receive low scores (0-20).
- Write clear, concise 2-sentence explanations citing specific shared traits AND any caveats or differences.
- Evaluate EVERY candidateId in the candidate list.

SOURCE REPORT:
${JSON.stringify(summarizeReport(params.sourceReport), null, 2)}

CANDIDATE REPORTS:
${JSON.stringify(filtered.map(summarizeReport), null, 2)}`,
  });

  const response = await withExponentialBackoff(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            evaluations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  candidateId: { type: Type.STRING },
                  visualSimilarity: { type: Type.NUMBER },
                  descriptionSimilarity: { type: Type.NUMBER },
                  attributeSimilarity: { type: Type.NUMBER },
                  matchingAttributes: { type: Type.ARRAY, items: { type: Type.STRING } },
                  explanation: { type: Type.STRING },
                },
                required: [
                  'candidateId',
                  'visualSimilarity',
                  'descriptionSimilarity',
                  'attributeSimilarity',
                  'matchingAttributes',
                  'explanation',
                ],
              },
            },
          },
          required: ['evaluations'],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty match evaluation response.');
  }

  const parsed = GeminiBatchMatchSchema.parse(JSON.parse(rawText));
  const evalMap = new Map(parsed.evaluations.map((e) => [e.candidateId, e]));

  const results: ComputedMatchCandidate[] = [];

  for (const cand of filtered) {
    const aiEval = evalMap.get(cand.id);
    if (!aiEval) continue;

    const lost = params.sourceReport.type === 'lost' ? params.sourceReport : cand;
    const found = params.sourceReport.type === 'found' ? params.sourceReport : cand;

    const loc = computeLocationProximityScore(lost.location, found.location, lost.campus, found.campus);
    const time = computeTimeProximityScore(lost.eventDate, found.eventDate, lost.eventTime, found.eventTime);
    const deterministicAttr = computeCategoryAttributeScore(lost, found);

    // Blend Gemini semantic attribute similarity with deterministic structured field comparison
    const blendedAttr = clampScore(aiEval.attributeSimilarity * 0.7 + deterministicAttr * 0.3);

    const breakdown: ScoreBreakdown = {
      visual: clampScore(aiEval.visualSimilarity),
      description: clampScore(aiEval.descriptionSimilarity),
      location: loc.score,
      time: time.score,
      attributes: blendedAttr,
    };

    const overallScore = computeWeightedScore(breakdown, normalizedWeights);
    const confidenceLabel = getConfidenceLabel(overallScore);

    results.push({
      lostReportId: lost.id,
      foundReportId: found.id,
      lostOwnerId: lost.ownerId,
      foundOwnerId: found.ownerId,
      lostTitle: lost.title,
      foundTitle: found.title,
      lostImageUrl: lost.imageUrls[0] || '',
      foundImageUrl: found.imageUrls[0] || '',
      overallScore,
      confidenceLabel,
      scoreBreakdown: breakdown,
      weightsUsed: normalizedWeights,
      matchingAttributes: aiEval.matchingAttributes.slice(0, 10),
      explanation: aiEval.explanation.slice(0, 1100),
      locationComparison: loc.comparison.slice(0, 290),
      timeComparison: time.comparison.slice(0, 290),
    });
  }

  return results.sort((a, b) => b.overallScore - a.overallScore);
}
