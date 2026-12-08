import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { auth, storage } from './firebase.ts';
import type {
  HandoverMethod,
  ImageAnalysisResult,
  ItemReport,
  MatchingWeights,
  NotificationType,
  RecoveryStep,
  ReportType,
  VerificationAnswer,
  VerificationEvaluation,
  VerificationQuestion,
} from '../shared/types.ts';

async function getAuthHeaders(required = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  } else if (required) {
    throw new Error('Please sign in to perform this action.');
  }
  return headers;
}

async function postJson<T>(url: string, body: unknown, requireAuth = true): Promise<T> {
  const headers = await getAuthHeaders(requireAuth);
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

export async function fetchServerHealth(): Promise<{ status: string; aiConfigured: boolean }> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    return { status: 'degraded', aiConfigured: false };
  }
  return (await res.json()) as { status: string; aiConfigured: boolean };
}

/**
 * Resize & compress an uploaded image client-side (max 1280px, JPEG 0.85)
 * for fast upload, low bandwidth, and snappy Gemini vision analysis.
 */
export async function compressImageFile(
  file: File,
  maxDimension = 1280,
  quality = 0.84,
): Promise<{ blob: Blob; base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Unsupported file type. Please choose a JPEG, PNG, or WebP image.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image is too large (max 12 MB before compression).');
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          const scale = maxDimension / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Browser canvas unavailable for image compression.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outMime = 'image/jpeg' as const;
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              reject(new Error('Failed to encode image.'));
              return;
            }
            const reader = new FileReader();
            reader.onloadend = () => {
              const dataUrl = String(reader.result || '');
              const base64 = dataUrl.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
              resolve({ blob, base64, mimeType: outMime });
            };
            reader.onerror = () => reject(new Error('Failed to read compressed image.'));
            reader.readAsDataURL(blob);
          },
          outMime,
          quality,
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image file.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Attempts Firebase Storage upload first (with real progress updates);
 * falls back gracefully to server-validated /api/uploads if Firebase Storage rules
 * haven't been provisioned in the preview bucket yet.
 */
export async function uploadItemImage(
  file: File,
  onProgress: (pct: number) => void,
): Promise<{ url: string; base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in before uploading photos.');

  onProgress(12);
  const compressed = await compressImageFile(file);
  onProgress(30);

  // Try Firebase Storage with a short timeout so blocked buckets fail fast cleanly
  try {
    const safeName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
    const storageRef = ref(storage, `reports/${user.uid}/${safeName}`);
    const url = await new Promise<string>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, compressed.blob, {
        contentType: compressed.mimeType,
      });
      const timer = setTimeout(() => {
        task.cancel();
        reject(new Error('storage-timeout'));
      }, 4500);

      task.on(
        'state_changed',
        (snap) => {
          const pct = Math.round(30 + (snap.bytesTransferred / Math.max(1, snap.totalBytes)) * 65);
          onProgress(Math.min(95, pct));
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
        async () => {
          clearTimeout(timer);
          try {
            const dl = await getDownloadURL(task.snapshot.ref);
            resolve(dl);
          } catch (e) {
            reject(e);
          }
        },
      );
    });
    onProgress(100);
    return { url, base64: compressed.base64, mimeType: compressed.mimeType };
  } catch {
    // Graceful server-side upload fallback (magic-byte validated, path-confined)
    onProgress(55);
    const data = await postJson<{ url: string }>('/api/uploads', {
      dataBase64: compressed.base64,
    });
    onProgress(100);
    return { url: data.url, base64: compressed.base64, mimeType: compressed.mimeType };
  }
}

export async function analyzeItemWithAI(payload: {
  reportType: ReportType;
  title?: string;
  description?: string;
  category?: string;
  inlineImages?: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }>;
  imageUrls?: string[];
}): Promise<ImageAnalysisResult> {
  const res = await postJson<{ analysis: ImageAnalysisResult }>('/api/ai/analyze-item', payload);
  return res.analysis;
}

export interface ServerMatchResult {
  lostReportId: string;
  foundReportId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  lostTitle: string;
  foundTitle: string;
  lostImageUrl: string;
  foundImageUrl: string;
  overallScore: number;
  confidenceLabel: 'Strong Match' | 'Possible Match' | 'Low Confidence';
  scoreBreakdown: {
    visual: number;
    description: number;
    location: number;
    time: number;
    attributes: number;
  };
  weightsUsed: MatchingWeights;
  matchingAttributes: string[];
  explanation: string;
  locationComparison: string;
  timeComparison: string;
}

function toCandidatePayload(r: ItemReport) {
  return {
    id: r.id,
    type: r.type,
    ownerId: r.ownerId,
    campus: r.campus,
    title: r.title,
    category: r.category,
    publicDescription: r.publicDescription,
    imageUrls: r.imageUrls,
    location: r.location,
    eventDate: r.eventDate,
    eventTime: r.eventTime || '',
    aiAttributes: r.aiAttributes,
  };
}

export async function matchReportsWithAI(params: {
  sourceReport: ItemReport;
  candidates: ItemReport[];
  weights?: MatchingWeights;
}): Promise<ServerMatchResult[]> {
  const res = await postJson<{ matches: ServerMatchResult[] }>('/api/ai/match-reports', {
    sourceReport: toCandidatePayload(params.sourceReport),
    candidates: params.candidates.map(toCandidatePayload),
    weights: params.weights,
  });
  return res.matches;
}

export async function sealReportPrivateFeatures(params: {
  reportId: string;
  privateFeatures: string;
}): Promise<{ sealedPrivateFeatures: string; encrypted: boolean }> {
  return postJson('/api/reports/private/seal', params);
}

export async function unsealReportPrivateDetails(reportId: string): Promise<{
  ownerId: string;
  reportId: string;
  privateFeatures: string;
  privateContact: string;
  encrypted: boolean;
} | null> {
  const headers = await getAuthHeaders(true);
  const res = await fetch('/api/reports/private/unseal', {
    method: 'POST',
    headers,
    body: JSON.stringify({ reportId }),
  });
  if (res.status === 404) {
    return null;
  }
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    details?: {
      ownerId: string;
      reportId: string;
      privateFeatures: string;
      privateContact: string;
      encrypted: boolean;
    };
  };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data.details ?? null;
}

export async function prepareVerificationWithAI(params: {
  sessionId: string;
  matchId: string;
  foundReportId: string;
  lostReportId?: string;
  extraPrivateFeatures?: string;
}): Promise<{ questions: VerificationQuestion[]; sealedRubric: string }> {
  return postJson('/api/ai/verification/prepare', params);
}

export async function evaluateVerificationWithAI(params: {
  sessionId: string;
  isDemo?: boolean;
  questions?: VerificationQuestion[];
  answers: VerificationAnswer[];
}): Promise<VerificationEvaluation> {
  const payload = params.isDemo
    ? {
        sessionId: params.sessionId,
        isDemo: true,
        questions: params.questions,
        answers: params.answers,
      }
    : {
        sessionId: params.sessionId,
        answers: params.answers,
      };
  const res = await postJson<{ evaluation: VerificationEvaluation }>(
    '/api/ai/verification/evaluate',
    payload,
    !params.isDemo,
  );
  return res.evaluation;
}

export async function planNotificationsWithAgent(params: {
  event:
    | 'match_created'
    | 'claim_submitted'
    | 'verification_ready'
    | 'verification_submitted'
    | 'verification_approved'
    | 'verification_rejected'
    | 'handover_scheduled'
    | 'item_recovered';
  lostOwnerId: string;
  foundOwnerId: string;
  itemTitle: string;
  entityId: string;
  score?: number;
  location?: string;
}): Promise<
  Array<{
    recipientId: string;
    type: NotificationType;
    title: string;
    body: string;
    linkView: string;
    entityId: string;
  }>
> {
  const res = await postJson<{
    notifications: Array<{
      recipientId: string;
      type: NotificationType;
      title: string;
      body: string;
      linkView: string;
      entityId: string;
    }>;
  }>('/api/ai/notifications/plan', params);
  return res.notifications;
}

export async function recommendRecoveryWithAI(params: {
  itemTitle: string;
  category?: string;
  currentStep: RecoveryStep;
  handoverMethod: HandoverMethod;
  handoverLocation?: string;
  campus?: string;
  approxValue?: number | null;
  claimantConfirmed: boolean;
  finderConfirmed: boolean;
}): Promise<{
  nextAction: string;
  safetyChecklist: string[];
  recommendedMethod: HandoverMethod;
}> {
  const res = await postJson<{
    recommendation: {
      nextAction: string;
      safetyChecklist: string[];
      recommendedMethod: HandoverMethod;
    };
  }>('/api/ai/recovery/recommend', params);
  return res.recommendation;
}
