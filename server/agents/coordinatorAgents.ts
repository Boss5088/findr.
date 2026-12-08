import { ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { GEMINI_MODEL, getGeminiClient, isGeminiConfigured, withExponentialBackoff } from './geminiClient.ts';
import type { HandoverMethod, NotificationType, RecoveryStep } from '../../src/shared/types.ts';

// =========================================================================
// AGENT 4: NOTIFICATION AGENT (Controlled routing & concise copy)
// =========================================================================
export interface NotificationPlanItem {
  recipientId: string;
  type: NotificationType;
  title: string;
  body: string;
  linkView: string;
  entityId: string;
}

export function runNotificationAgent(params: {
  event:
    | 'match_created'
    | 'claim_submitted'
    | 'verification_ready'
    | 'verification_submitted'
    | 'verification_approved'
    | 'verification_rejected'
    | 'handover_scheduled'
    | 'item_recovered';
  actorId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  itemTitle: string;
  entityId: string;
  score?: number;
  location?: string;
}): NotificationPlanItem[] {
  const safeTitle = params.itemTitle.slice(0, 70);
  const plans: NotificationPlanItem[] = [];

  const add = (
    recipientId: string,
    type: NotificationType,
    title: string,
    body: string,
    linkView: string,
  ) => {
    if (!recipientId) return;
    plans.push({
      recipientId,
      type,
      title: title.slice(0, 140),
      body: body.slice(0, 500),
      linkView,
      entityId: params.entityId,
    });
  };

  switch (params.event) {
    case 'match_created': {
      const scoreText = typeof params.score === 'number' ? ` (${Math.round(params.score)}% confidence)` : '';
      add(
        params.lostOwnerId,
        'match_detected',
        `Potential match for ${safeTitle}`,
        `findr. detected a possible matching found item${scoreText}. Review the side-by-side breakdown in Match Centre.`,
        'matches',
      );
      if (params.foundOwnerId !== params.lostOwnerId) {
        add(
          params.foundOwnerId,
          'match_detected',
          `Possible owner report matched`,
          `A lost report may correspond to your found report "${safeTitle}"${scoreText}.`,
          'matches',
        );
      }
      break;
    }
    case 'claim_submitted': {
      add(
        params.foundOwnerId,
        'verification_requested',
        `Verification requested for ${safeTitle}`,
        `A claimant requested ownership verification. Confirm your private details so the AI can issue neutral verification questions.`,
        'verification',
      );
      break;
    }
    case 'verification_ready': {
      add(
        params.lostOwnerId,
        'verification_requested',
        `Verification questions ready`,
        `Answer 3 ownership-verification questions for "${safeTitle}". You have up to 3 attempts.`,
        'verification',
      );
      break;
    }
    case 'verification_submitted': {
      const verdictText =
        typeof params.score === 'number'
          ? ` AI evidence score: ${Math.round(params.score)}%.`
          : '';
      add(
        params.foundOwnerId,
        'verification_requested',
        `Review verification answers for ${safeTitle}`,
        `The claimant submitted ownership verification responses.${verdictText} Please review and confirm the next step.`,
        'verification',
      );
      break;
    }
    case 'verification_approved': {
      add(
        params.lostOwnerId,
        'verification_passed',
        `Ownership verified for ${safeTitle}`,
        `Your verification was approved. Open Recovery to arrange a safe campus handover.`,
        'recovery',
      );
      break;
    }
    case 'verification_rejected': {
      add(
        params.lostOwnerId,
        'recovery_updated',
        `Verification not approved`,
        `Your claim for "${safeTitle}" was not approved. If you believe this is an error, request campus admin review.`,
        'verification',
      );
      break;
    }
    case 'handover_scheduled': {
      const other = params.actorId === params.lostOwnerId ? params.foundOwnerId : params.lostOwnerId;
      add(
        other,
        'recovery_updated',
        `Handover details updated for ${safeTitle}`,
        params.location
          ? `Proposed pickup location: ${params.location}. Open Recovery to confirm or message safely in-app.`
          : `New handover schedule proposed. Open Recovery to review and confirm.`,
        'recovery',
      );
      break;
    }
    case 'item_recovered': {
      add(
        params.lostOwnerId,
        'item_recovered',
        `Recovery completed: ${safeTitle}`,
        `Both parties confirmed handover. "${safeTitle}" has been marked recovered.`,
        'recovery',
      );
      if (params.foundOwnerId !== params.lostOwnerId) {
        add(
          params.foundOwnerId,
          'item_recovered',
          `Item returned: ${safeTitle}`,
          `Thank you for helping return "${safeTitle}". The recovery case is now closed.`,
          'recovery',
        );
      }
      break;
    }
  }

  return plans;
}

// =========================================================================
// AGENT 5: RECOVERY COORDINATOR AGENT
// =========================================================================
const RecoveryAdviceSchema = z.object({
  nextAction: z.string().min(10).max(320),
  safetyChecklist: z.array(z.string().max(140)).min(2).max(4),
  recommendedMethod: z.enum(['security_desk', 'campus_hub', 'public_meetup']),
});

export interface RecoveryRecommendation {
  nextAction: string;
  safetyChecklist: string[];
  recommendedMethod: HandoverMethod;
}

export async function runRecoveryCoordinatorAgent(params: {
  itemTitle: string;
  category?: string;
  currentStep: RecoveryStep;
  handoverMethod: HandoverMethod;
  handoverLocation?: string;
  campus?: string;
  approxValue?: number | null;
  claimantConfirmed: boolean;
  finderConfirmed: boolean;
}): Promise<RecoveryRecommendation> {
  if (!isGeminiConfigured()) {
    const err = new Error('Gemini API key is not configured on the server.');
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const ai = getGeminiClient();

  const response = await withExponentialBackoff(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `You are the Recovery Coordinator Agent for findr., a campus Lost & Found platform.
Given this recovery case state, provide a single crisp next action and 3 brief safety checklist bullets for a smooth, privacy-preserving handover.
Never advise users to meet in private dorm rooms or share home addresses. For high-value electronics or wallets/IDs, prefer "security_desk".

Item: ${params.itemTitle} (${params.category || 'General'})
Campus: ${params.campus || 'Campus'}
Approximate value: ${params.approxValue ? `$${params.approxValue}` : 'Unspecified'}
Current workflow step: ${params.currentStep}
Selected handover method: ${params.handoverMethod}
Proposed location: ${params.handoverLocation || 'Not set yet'}
Claimant confirmed receipt: ${params.claimantConfirmed}
Finder confirmed return: ${params.finderConfirmed}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            nextAction: { type: Type.STRING },
            safetyChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedMethod: { type: Type.STRING, enum: ['security_desk', 'campus_hub', 'public_meetup'] },
          },
          required: ['nextAction', 'safetyChecklist', 'recommendedMethod'],
        },
      },
    }),
  );

  const raw = (response.text ?? '').trim();
  if (!raw) {
    throw new Error('Gemini returned an empty recovery recommendation.');
  }
  return RecoveryAdviceSchema.parse(JSON.parse(raw));
}
