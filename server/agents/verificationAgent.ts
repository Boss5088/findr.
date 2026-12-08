import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { GEMINI_MODEL, getGeminiClient, withExponentialBackoff } from './geminiClient.ts';
import {
  sealVerificationRubric,
  unsealVerificationRubric,
} from '../security.ts';
import type { SealedRubricPayload } from '../security.ts';
import type {
  VerificationAnswer,
  VerificationEvaluation,
  VerificationQuestion,
} from '../../src/shared/types.ts';

// Server-only private reference rubrics for clearly labelled DEMO matches.
// Expected answers NEVER leave the server or enter client bundles.
const DEMO_PRIVATE_RUBRICS: Record<string, SealedRubricPayload> = {
  'demo-vs-headphones': {
    foundTitle: 'Brushed Silver Wireless Headphones (Found)',
    foundPublicDescription:
      'Over-ear brushed silver wireless noise-cancelling headphones left on a study table in the Main Library 2nd Floor Reading Room.',
    privateFeatures:
      'Small curved hairline scratch near the left ear-cup hinge; tiny blue botanical vinyl sticker tucked inside the right inner headband adjuster; Bluetooth pairing name is "Maya-Studio-ANC"; USB-C port has faint brass-colored wear ring.',
    expectedPoints: [
      {
        questionId: 'q1',
        expectedFact: 'Small curved scratch near the left ear-cup hinge (accept scratch on left cup/hinge).',
      },
      {
        questionId: 'q2',
        expectedFact: 'Tiny blue sticker (botanical/leaf) inside the right headband adjuster.',
      },
      {
        questionId: 'q3',
        expectedFact: 'Bluetooth pairing name includes "Maya" or "Maya-Studio-ANC".',
      },
    ],
    issuedAt: 1765152000000,
  },
  'demo-vs-wallet': {
    foundTitle: 'Cognac Leather Bifold Wallet (Found)',
    foundPublicDescription:
      'Slim cognac brown vegetable-tanned leather bifold wallet found on an outdoor travertine table at Commons Coffee House.',
    privateFeatures:
      'Blind-debossed initials "D.K." on the lower right inside flap; folded yellow campus transit punch-card with 3 punches left; green library locker receipt from Nov 29; no cash bills, two brass quarters in side slit.',
    expectedPoints: [
      {
        questionId: 'q1',
        expectedFact: 'Initials "D.K." embossed/stamped inside the lower right flap.',
      },
      {
        questionId: 'q2',
        expectedFact: 'Yellow campus transit punch-card / bus pass (and/or green library locker receipt).',
      },
      {
        questionId: 'q3',
        expectedFact: 'No paper cash bills (only two coins/quarters in the pocket).',
      },
    ],
    issuedAt: 1765152000000,
  },
};

export function hasDemoRubric(sessionId: string): boolean {
  return Object.prototype.hasOwnProperty.call(DEMO_PRIVATE_RUBRICS, sessionId);
}

const GenerateQuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        prompt: z.string().min(8).max(260),
        focusArea: z.string().min(2).max(60),
        expectedFact: z.string().min(2).max(400),
      }),
    )
    .min(2)
    .max(4),
});

const EvaluationOutputSchema = z.object({
  overallScore: z.number().min(0).max(100),
  verdict: z.enum(['sufficient', 'needs_manual_review', 'insufficient']),
  recommendedAction: z.string().min(5).max(300),
  summary: z.string().min(10).max(600),
  perQuestionFeedback: z
    .array(
      z.object({
        questionId: z.string().min(1).max(20),
        status: z.enum(['matched', 'partial', 'unmatched']),
        note: z.string().min(3).max(240),
      }),
    )
    .min(1)
    .max(6),
});

export async function generateVerificationChallenge(params: {
  sessionId: string;
  foundTitle: string;
  foundCategory: string;
  foundPublicDescription: string;
  foundPrivateFeatures: string;
  lostPublicDescription?: string;
}): Promise<{ questions: VerificationQuestion[]; sealedRubric: string }> {
  const ai = getGeminiClient();

  const prompt = `You are the Ownership Verification Agent for findr., a privacy-first Lost & Found platform.
Your task is to create 3 targeted ownership-verification questions for a claimant attempting to prove they own this found item.

ITEM TITLE: ${params.foundTitle}
CATEGORY: ${params.foundCategory}
PUBLIC DESCRIPTION (already visible to claimant — DO NOT ask about facts already stated here):
${params.foundPublicDescription}

CLAIMANT'S PUBLIC LOST DESCRIPTION (if available):
${params.lostPublicDescription || '(none)'}

PRIVATE FINDER DETAILS (STRICTLY SECRET — NEVER reveal, hint at, or quote these secrets in the question prompts!):
${params.foundPrivateFeatures || 'No extra private details recorded — ask specific questions about distinguishing wear marks, hidden contents, accessories, or purchase/personalization marks that a finder can manually verify.'}

SECURITY RULES:
1. Every question prompt MUST be completely neutral and open-ended so an impostor cannot guess the answer from the wording (e.g., "Can you describe any marks, scratches, or wear on the item and where they are located?" instead of "Is there a scratch on the left hinge?").
2. NEVER reveal expected values, colors, initials, stickers, numbers, or item contents inside \`prompt\`.
3. Put the private verification answer strictly inside \`expectedFact\`, which will be encrypted on the server with AES-256-GCM and never shown to the claimant.
4. Use question IDs "q1", "q2", "q3".`;

  const response = await withExponentialBackoff(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  focusArea: { type: Type.STRING },
                  expectedFact: { type: Type.STRING },
                },
                required: ['id', 'prompt', 'focusArea', 'expectedFact'],
              },
            },
          },
          required: ['questions'],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty verification question payload.');
  }

  const parsed = GenerateQuestionsSchema.parse(JSON.parse(rawText));

  const publicQuestions: VerificationQuestion[] = parsed.questions.map((q, idx) => ({
    id: `q${idx + 1}`,
    prompt: q.prompt,
    focusArea: q.focusArea,
  }));

  const rubricPayload: SealedRubricPayload = {
    foundTitle: params.foundTitle,
    foundPublicDescription: params.foundPublicDescription,
    privateFeatures: params.foundPrivateFeatures,
    expectedPoints: parsed.questions.map((q, idx) => ({
      questionId: `q${idx + 1}`,
      expectedFact: q.expectedFact,
    })),
    issuedAt: Date.now(),
  };

  const sealedRubric = sealVerificationRubric(params.sessionId, rubricPayload);

  return { questions: publicQuestions, sealedRubric };
}

export async function evaluateVerificationAnswers(params: {
  sessionId: string;
  sealedRubric?: string;
  isDemo?: boolean;
  questions: VerificationQuestion[];
  answers: VerificationAnswer[];
}): Promise<VerificationEvaluation> {
  let rubric: SealedRubricPayload | null = null;

  if (params.isDemo && hasDemoRubric(params.sessionId)) {
    rubric = DEMO_PRIVATE_RUBRICS[params.sessionId];
  } else if (params.sealedRubric) {
    rubric = unsealVerificationRubric(params.sessionId, params.sealedRubric);
  }

  if (!rubric) {
    const err = new Error(
      'Verification rubric could not be unsealed. The finder or an admin must refresh the verification challenge.',
    );
    (err as Error & { statusCode?: number }).statusCode = 422;
    throw err;
  }

  const ai = getGeminiClient();

  const answerMap = new Map(params.answers.map((a) => [a.questionId, a.answer.trim()]));
  const combined = params.questions.map((q) => {
    const expected = rubric!.expectedPoints.find((e) => e.questionId === q.id);
    return {
      questionId: q.id,
      questionPrompt: q.prompt,
      secretExpectedFact: expected?.expectedFact || 'Compare against privateFeatures below.',
      claimantAnswer: answerMap.get(q.id) || '(no answer provided)',
    };
  });

  const prompt = `You are the Ownership Verification Evaluator Agent for findr.
Compare the claimant's submitted answers against the confidential finder report below.

ITEM: ${rubric.foundTitle}
CONFIDENTIAL FINDER PRIVATE NOTES:
${rubric.privateFeatures}

QUESTIONS, SECRET EXPECTED FACTS, AND CLAIMANT ANSWERS:
${JSON.stringify(combined, null, 2)}

CRITICAL SECURITY & FAIRNESS RULES:
1. NEVER reveal, quote, paraphrase, or hint at any expected answer or private detail in \`summary\`, \`recommendedAction\`, or \`perQuestionFeedback[].note\`!
   - BAD note: "Expected a blue sticker on the right side, not red." (FORBIDDEN — leaks secret!)
   - GOOD note: "Submitted detail did not align with the recorded interior mark."
2. Accept reasonable phrasing differences and minor spelling variations (humans describe their own belongings naturally).
3. Vague guesses ("it has a scratch somewhere", "maybe a receipt", "I forgot") MUST be marked "unmatched" or low partial.
4. Scoring & verdicts:
   - overallScore >= 75 AND at least 2 concrete details matched -> verdict = "sufficient" (still requires finder or admin confirmation — never claim ownership is irreversibly granted!).
   - overallScore 45..74 OR incomplete private reference details -> verdict = "needs_manual_review".
   - overallScore < 45 -> verdict = "insufficient".
5. Recommended action must state that final handover approval rests with the finder or campus admin.`;

  const response = await withExponentialBackoff(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overallScore: { type: Type.NUMBER },
            verdict: { type: Type.STRING, enum: ['sufficient', 'needs_manual_review', 'insufficient'] },
            recommendedAction: { type: Type.STRING },
            summary: { type: Type.STRING },
            perQuestionFeedback: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionId: { type: Type.STRING },
                  status: { type: Type.STRING, enum: ['matched', 'partial', 'unmatched'] },
                  note: { type: Type.STRING },
                },
                required: ['questionId', 'status', 'note'],
              },
            },
          },
          required: ['overallScore', 'verdict', 'recommendedAction', 'summary', 'perQuestionFeedback'],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty verification evaluation.');
  }

  const parsed = EvaluationOutputSchema.parse(JSON.parse(rawText));
  const score = Math.round(Math.max(0, Math.min(100, parsed.overallScore)));

  // Rule-based guard so AI cannot bypass score thresholds
  const enforcedVerdict =
    score >= 75 && parsed.verdict === 'sufficient'
      ? 'sufficient'
      : score >= 45
        ? 'needs_manual_review'
        : 'insufficient';

  return {
    ...parsed,
    overallScore: score,
    verdict: enforcedVerdict,
  };
}
