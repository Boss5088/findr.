import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  sealReportPrivateFeatures,
  unsealReportPrivateDetails,
} from './api.ts';
import type {
  AdminAction,
  AdminActionType,
  AiAttributes,
  AppNotification,
  ContactPreference,
  HandoverMethod,
  ItemCategory,
  ItemReport,
  MatchingWeights,
  MatchStatus,
  NotificationType,
  PotentialMatch,
  RecoveryCase,
  RecoveryMessage,
  RecoveryStep,
  ReportPrivateDetails,
  ReportStatus,
  ReportType,
  UserProfile,
  VerificationAnswer,
  VerificationAttempt,
  VerificationEvaluation,
  VerificationQuestion,
  VerificationSession,
  VerificationStatus,
} from '../shared/types.ts';
import { FIELD_LIMITS } from '../shared/types.ts';
import type { ServerMatchResult } from './api.ts';

function makeSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${rand}`;
}

function clip(val: string | undefined | null, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function sortByCreatedDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  const toMs = (ts: unknown): number => {
    if (!ts) return 0;
    if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    if (typeof ts === 'number') return ts;
    if (typeof ts === 'string') return Date.parse(ts) || 0;
    return 0;
  };
  return [...items].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
}

function cleanAiAttributes(attrs?: AiAttributes): AiAttributes | undefined {
  if (!attrs) return undefined;
  return {
    objectType: clip(attrs.objectType, 80),
    brand: clip(attrs.brand, 80),
    primaryColor: clip(attrs.primaryColor, 40),
    secondaryColor: clip(attrs.secondaryColor, 40),
    material: clip(attrs.material, 60),
    shape: clip(attrs.shape, 60),
    summary: clip(attrs.summary, 600),
    tags: (attrs.tags ?? []).slice(0, 10).map((t) => clip(t, 40)).filter(Boolean),
    confidence: Math.round(Math.max(0, Math.min(100, Number(attrs.confidence) || 0))),
  };
}

// =========================================================================
// PUBLIC STATS & REPORTS
// =========================================================================
export async function fetchPublicPlatformCounts(): Promise<{
  totalLost: number;
  totalFound: number;
  totalRecovered: number;
}> {
  try {
    const reportsCol = collection(db, 'reports');
    const [lostSnap, foundSnap, recSnap] = await Promise.all([
      getCountFromServer(
        query(reportsCol, where('visibility', '==', 'public'), where('flagged', '==', false), where('type', '==', 'lost')),
      ),
      getCountFromServer(
        query(reportsCol, where('visibility', '==', 'public'), where('flagged', '==', false), where('type', '==', 'found')),
      ),
      getCountFromServer(
        query(reportsCol, where('visibility', '==', 'public'), where('flagged', '==', false), where('status', '==', 'recovered')),
      ),
    ]);
    return {
      totalLost: lostSnap.data().count,
      totalFound: foundSnap.data().count,
      totalRecovered: recSnap.data().count,
    };
  } catch (error) {
    console.warn('Could not load aggregate counts:', error);
    return { totalLost: 0, totalFound: 0, totalRecovered: 0 };
  }
}

export async function fetchPublicReports(maxItems = 50): Promise<ItemReport[]> {
  const path = 'reports';
  try {
    const q = query(
      collection(db, path),
      where('visibility', '==', 'public'),
      where('flagged', '==', false),
      limit(maxItems),
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ItemReport, 'id'>) }));
    return sortByCreatedDesc(list);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchUserReports(uid: string): Promise<ItemReport[]> {
  const path = 'reports';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ItemReport, 'id'>) }));
    return sortByCreatedDesc(list);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchReportById(reportId: string): Promise<ItemReport | null> {
  const path = `reports/${reportId}`;
  try {
    const snap = await getDoc(doc(db, 'reports', reportId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<ItemReport, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchReportPrivateDetails(reportId: string): Promise<ReportPrivateDetails | null> {
  // Server independently verifies report ownership / admin role via Firestore
  // and decrypts AES-256-GCM encrypted privateFeatures without exposing keys.
  const details = await unsealReportPrivateDetails(reportId);
  if (!details) return null;
  return {
    ownerId: details.ownerId,
    reportId: details.reportId,
    privateFeatures: details.privateFeatures,
    privateContact: details.privateContact,
  };
}

export interface CreateReportInput {
  type: ReportType;
  ownerName: string;
  campus: string;
  title: string;
  category: ItemCategory;
  publicDescription: string;
  privateFeatures: string;
  privateContact?: string;
  imageUrls: string[];
  location: string;
  eventDate: string;
  eventTime?: string;
  approxValue?: number | null;
  currentStorage?: string;
  contactPreference: ContactPreference;
  aiAttributes?: AiAttributes;
}

export async function createItemReport(input: CreateReportInput): Promise<ItemReport> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to submit a report.');

  const reportId = makeSafeId(input.type === 'lost' ? 'lost' : 'fnd');
  const reportPath = `reports/${reportId}`;
  const cleanedUrls = input.imageUrls.slice(0, FIELD_LIMITS.maxImages).map((u) => clip(u, 500)).filter(Boolean);
  const cleanedPrivate = clip(input.privateFeatures, FIELD_LIMITS.privateFeaturesMax);

  const reportDoc: Record<string, unknown> = {
    type: input.type,
    visibility: 'public',
    ownerId: user.uid,
    ownerName: clip(input.ownerName || user.displayName || 'Campus Member', 80),
    campus: clip(input.campus || 'Northgate University — Main Campus', FIELD_LIMITS.campusMax),
    title: clip(input.title, FIELD_LIMITS.titleMax),
    category: input.category,
    publicDescription: clip(input.publicDescription, FIELD_LIMITS.descriptionMax),
    imageUrls: cleanedUrls,
    location: clip(input.location, FIELD_LIMITS.locationMax),
    eventDate: clip(input.eventDate, 20),
    eventTime: clip(input.eventTime, 16),
    contactPreference: input.contactPreference,
    hasPrivateDetails: cleanedPrivate.length > 0,
    status: 'open',
    flagged: false,
    flagReason: '',
    isDemo: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.type === 'lost' && typeof input.approxValue === 'number' && Number.isFinite(input.approxValue)) {
    reportDoc.approxValue = Math.max(0, Math.min(1_000_000, input.approxValue));
  }
  if (input.type === 'found') {
    reportDoc.currentStorage = clip(input.currentStorage, FIELD_LIMITS.currentStorageMax);
  }
  const cleanAttrs = cleanAiAttributes(input.aiAttributes);
  if (cleanAttrs) {
    reportDoc.aiAttributes = cleanAttrs;
  }

  // Encrypt private distinguishing features server-side with AES-256-GCM (bound
  // to reportId + owner UID) BEFORE writing to Firestore so plaintext secrets are
  // never persisted in any Firestore document.
  let storedPrivateFeatures = '';
  if (cleanedPrivate.length > 0) {
    const sealed = await sealReportPrivateFeatures({
      reportId,
      privateFeatures: cleanedPrivate,
    });
    if (sealed.sealedPrivateFeatures.length > FIELD_LIMITS.privateFeaturesSealedMax) {
      throw new Error('Encrypted private details exceed storage limit. Please shorten your notes.');
    }
    storedPrivateFeatures = sealed.sealedPrivateFeatures;
  }

  try {
    await setDoc(doc(db, 'reports', reportId), reportDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, reportPath);
  }

  // Save encrypted private details in isolated owner/admin-only subcollection
  const privatePath = `reports/${reportId}/private/details`;
  try {
    await setDoc(doc(db, 'reports', reportId, 'private', 'details'), {
      ownerId: user.uid,
      reportId,
      privateFeatures: storedPrivateFeatures,
      privateContact: clip(input.privateContact || user.email || '', FIELD_LIMITS.privateContactMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, privatePath);
  }

  return {
    id: reportId,
    ...(reportDoc as Omit<ItemReport, 'id'>),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export async function updateOwnReportStatus(reportId: string, status: ReportStatus): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function flagReportForModeration(reportId: string, reason: string): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      flagged: true,
      flagReason: clip(reason, FIELD_LIMITS.flagReasonMax) || 'Flagged by community member for review',
      status: 'flagged',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReport(reportId: string): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    try {
      await deleteDoc(doc(db, 'reports', reportId, 'private', 'details'));
    } catch {
      // May not exist
    }
    await deleteDoc(doc(db, 'reports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// POTENTIAL MATCHES
// =========================================================================
export async function fetchUserMatches(uid: string): Promise<PotentialMatch[]> {
  const path = 'matches';
  try {
    const q = query(
      collection(db, path),
      where('participantIds', 'array-contains', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PotentialMatch, 'id'>) }));
    return list.sort((a, b) => b.overallScore - a.overallScore);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveComputedMatches(candidates: ServerMatchResult[]): Promise<PotentialMatch[]> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const saved: PotentialMatch[] = [];
  for (const c of candidates) {
    if (c.overallScore < 32) continue; // Only persist plausible matches
    const matchId = `m_${c.lostReportId.slice(-10)}_${c.foundReportId.slice(-10)}`.replace(/[^a-zA-Z0-9_-]/g, '');
    const path = `matches/${matchId}`;
    const payload = {
      lostReportId: c.lostReportId,
      foundReportId: c.foundReportId,
      lostOwnerId: c.lostOwnerId,
      foundOwnerId: c.foundOwnerId,
      participantIds: [c.lostOwnerId, c.foundOwnerId] as [string, string],
      lostTitle: clip(c.lostTitle, 120),
      foundTitle: clip(c.foundTitle, 120),
      lostImageUrl: clip(c.lostImageUrl, 500),
      foundImageUrl: clip(c.foundImageUrl, 500),
      overallScore: Math.round(c.overallScore),
      confidenceLabel: c.confidenceLabel,
      scoreBreakdown: c.scoreBreakdown,
      weightsUsed: c.weightsUsed,
      matchingAttributes: c.matchingAttributes.slice(0, 12).map((a) => clip(a, 80)),
      explanation: clip(c.explanation, 1200),
      locationComparison: clip(c.locationComparison, 300),
      timeComparison: clip(c.timeComparison, 300),
      status: 'pending' as MatchStatus,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      const existing = await getDoc(doc(db, 'matches', matchId));
      if (existing.exists()) {
        saved.push({ id: existing.id, ...(existing.data() as Omit<PotentialMatch, 'id'>) });
      } else {
        await setDoc(doc(db, 'matches', matchId), payload);
        saved.push({ id: matchId, ...payload, createdAt: Date.now(), updatedAt: Date.now() });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
  return saved;
}

export async function updateMatchStatus(matchId: string, status: MatchStatus): Promise<void> {
  const path = `matches/${matchId}`;
  try {
    await updateDoc(doc(db, 'matches', matchId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateMatchWeights(
  matchId: string,
  overallScore: number,
  confidenceLabel: 'Strong Match' | 'Possible Match' | 'Low Confidence',
  weightsUsed: MatchingWeights,
): Promise<void> {
  const path = `matches/${matchId}`;
  try {
    await updateDoc(doc(db, 'matches', matchId), {
      overallScore: Math.round(overallScore),
      confidenceLabel,
      weightsUsed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================================
// VERIFICATION SESSIONS & ATTEMPTS
// =========================================================================
export async function fetchUserVerificationSessions(uid: string): Promise<VerificationSession[]> {
  const path = 'verificationSessions';
  try {
    const q = query(
      collection(db, path),
      where('participantIds', 'array-contains', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VerificationSession, 'id'>) }));
    return sortByCreatedDesc(list);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createVerificationSession(params: {
  sessionId?: string;
  match: PotentialMatch;
  questions: VerificationQuestion[];
  sealedRubric: string;
  status: 'awaiting_finder' | 'ready';
}): Promise<VerificationSession> {
  const sessionId = params.sessionId || `vs_${params.match.id}`.slice(0, 120);
  const path = `verificationSessions/${sessionId}`;

  const docData = {
    matchId: params.match.id,
    lostReportId: params.match.lostReportId,
    foundReportId: params.match.foundReportId,
    claimantId: params.match.lostOwnerId,
    finderId: params.match.foundOwnerId,
    participantIds: [params.match.lostOwnerId, params.match.foundOwnerId] as [string, string],
    itemTitle: clip(params.match.foundTitle || params.match.lostTitle || 'Matched Item', 120),
    questions: params.questions.slice(0, 6),
    sealedRubric: params.sealedRubric.slice(0, 8000),
    attemptsUsed: 0,
    maxAttempts: FIELD_LIMITS.maxVerificationAttempts,
    status: params.status as VerificationStatus,
    reviewerNotes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(doc(db, 'verificationSessions', sessionId));
    if (existing.exists()) {
      return { id: existing.id, ...(existing.data() as Omit<VerificationSession, 'id'>) };
    }
    await setDoc(doc(db, 'verificationSessions', sessionId), docData);
    return { id: sessionId, ...docData, createdAt: Date.now(), updatedAt: Date.now() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function sealVerificationSessionByFinder(
  sessionId: string,
  questions: VerificationQuestion[],
  sealedRubric: string,
): Promise<void> {
  const path = `verificationSessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'verificationSessions', sessionId), {
      questions: questions.slice(0, 6),
      sealedRubric: sealedRubric.slice(0, 8000),
      status: 'ready',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordVerificationAttempt(params: {
  sessionId: string;
  attemptNumber: number;
  answers: VerificationAnswer[];
  evaluation: VerificationEvaluation;
  nextStatus: 'passed_ai' | 'manual_review' | 'failed';
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');

  const sessionPath = `verificationSessions/${params.sessionId}`;
  const attemptId = makeSafeId('att');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'verificationSessions', params.sessionId), {
      attemptsUsed: params.attemptNumber,
      latestAnswers: params.answers.slice(0, 6),
      latestEvaluation: params.evaluation,
      status: params.nextStatus,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'verificationSessions', params.sessionId, 'attempts', attemptId), {
      sessionId: params.sessionId,
      claimantId: user.uid,
      attemptNumber: params.attemptNumber,
      answers: params.answers.slice(0, 6),
      overallScore: params.evaluation.overallScore,
      verdict: params.evaluation.verdict,
      summary: clip(params.evaluation.summary, 1000),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sessionPath);
  }
}

export async function fetchVerificationAttempts(sessionId: string): Promise<VerificationAttempt[]> {
  const path = `verificationSessions/${sessionId}/attempts`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(10)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<VerificationAttempt, 'id'>) }))
      .sort((a, b) => b.attemptNumber - a.attemptNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function reviewVerificationSession(
  sessionId: string,
  status: 'approved' | 'rejected' | 'manual_review',
  reviewerNotes: string,
): Promise<void> {
  const path = `verificationSessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'verificationSessions', sessionId), {
      status,
      reviewerNotes: clip(reviewerNotes, FIELD_LIMITS.reviewerNotesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =========================================================================
// RECOVERY CASES & SAFE IN-APP MESSAGES
// =========================================================================
export async function fetchUserRecoveryCases(uid: string): Promise<RecoveryCase[]> {
  const path = 'recoveryCases';
  try {
    const q = query(
      collection(db, path),
      where('participantIds', 'array-contains', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryCase, 'id'>) }));
    return sortByCreatedDesc(list);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertRecoveryCase(params: {
  match: PotentialMatch;
  initialStep: RecoveryStep;
  handoverLocation?: string;
}): Promise<RecoveryCase> {
  const caseId = `rc_${params.match.id}`.slice(0, 120);
  const path = `recoveryCases/${caseId}`;
  try {
    const existing = await getDoc(doc(db, 'recoveryCases', caseId));
    if (existing.exists()) {
      return { id: existing.id, ...(existing.data() as Omit<RecoveryCase, 'id'>) };
    }
    const payload = {
      matchId: params.match.id,
      lostReportId: params.match.lostReportId,
      foundReportId: params.match.foundReportId,
      claimantId: params.match.lostOwnerId,
      finderId: params.match.foundOwnerId,
      participantIds: [params.match.lostOwnerId, params.match.foundOwnerId] as [string, string],
      itemTitle: clip(params.match.foundTitle || params.match.lostTitle || 'Matched Item', 120),
      currentStep: params.initialStep,
      handoverMethod: 'security_desk' as HandoverMethod,
      handoverLocation: clip(params.handoverLocation || 'Campus Security & Lost Property Desk', 200),
      handoverTime: '',
      claimantContactConsent: false,
      finderContactConsent: false,
      sharedClaimantContact: '',
      sharedFinderContact: '',
      claimantConfirmedHandover: false,
      finderConfirmedHandover: false,
      nextActionAdvice: 'Complete ownership verification before arranging handover.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'recoveryCases', caseId), payload);
    return { id: caseId, ...payload, createdAt: Date.now(), updatedAt: Date.now() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRecoveryCase(
  caseId: string,
  updates: Partial<{
    currentStep: RecoveryStep;
    handoverMethod: HandoverMethod;
    handoverLocation: string;
    handoverTime: string;
    claimantContactConsent: boolean;
    finderContactConsent: boolean;
    sharedClaimantContact: string;
    sharedFinderContact: string;
    claimantConfirmedHandover: boolean;
    finderConfirmedHandover: boolean;
    nextActionAdvice: string;
  }>,
): Promise<void> {
  const path = `recoveryCases/${caseId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.currentStep !== undefined) clean.currentStep = updates.currentStep;
  if (updates.handoverMethod !== undefined) clean.handoverMethod = updates.handoverMethod;
  if (updates.handoverLocation !== undefined) clean.handoverLocation = clip(updates.handoverLocation, 200);
  if (updates.handoverTime !== undefined) clean.handoverTime = clip(updates.handoverTime, 60);
  if (updates.claimantContactConsent !== undefined) clean.claimantContactConsent = updates.claimantContactConsent;
  if (updates.finderContactConsent !== undefined) clean.finderContactConsent = updates.finderContactConsent;
  if (updates.sharedClaimantContact !== undefined) clean.sharedClaimantContact = clip(updates.sharedClaimantContact, 200);
  if (updates.sharedFinderContact !== undefined) clean.sharedFinderContact = clip(updates.sharedFinderContact, 200);
  if (updates.claimantConfirmedHandover !== undefined) clean.claimantConfirmedHandover = updates.claimantConfirmedHandover;
  if (updates.finderConfirmedHandover !== undefined) clean.finderConfirmedHandover = updates.finderConfirmedHandover;
  if (updates.nextActionAdvice !== undefined) clean.nextActionAdvice = clip(updates.nextActionAdvice, 600);

  try {
    await updateDoc(doc(db, 'recoveryCases', caseId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchRecoveryMessages(caseId: string): Promise<RecoveryMessage[]> {
  const path = `recoveryCases/${caseId}/messages`;
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return sortByCreatedDesc(
      snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryMessage, 'id'>) })),
    ).reverse();
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function sendRecoveryMessage(
  caseId: string,
  senderName: string,
  body: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  const msgId = makeSafeId('msg');
  const path = `recoveryCases/${caseId}/messages/${msgId}`;
  try {
    await setDoc(doc(db, 'recoveryCases', caseId, 'messages', msgId), {
      caseId,
      senderId: user.uid,
      senderName: clip(senderName || 'Participant', 80),
      body: clip(body, FIELD_LIMITS.messageMax),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// =========================================================================
// NOTIFICATIONS
// =========================================================================
export async function createNotifications(
  items: Array<{
    recipientId: string;
    type: NotificationType;
    title: string;
    body: string;
    linkView?: string;
    entityId?: string;
  }>,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || items.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const n of items) {
      const id = makeSafeId('ntf');
      batch.set(doc(db, 'notifications', id), {
        recipientId: n.recipientId,
        senderId: user.uid,
        type: n.type,
        title: clip(n.title, 140),
        body: clip(n.body, 500),
        linkView: clip(n.linkView || 'dashboard', 40),
        entityId: clip(n.entityId || '', 128),
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string, read = true): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(notifications: AppNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const n of unread.slice(0, 40)) {
      batch.update(doc(db, 'notifications', n.id), {
        read: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

export async function deleteNotification(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =========================================================================
// ADMIN MODERATION & AUDIT LOG (RBAC protected in firestore.rules)
// =========================================================================
export async function fetchAdminOverview(): Promise<{
  users: UserProfile[];
  reports: ItemReport[];
  matches: PotentialMatch[];
  verifications: VerificationSession[];
  recoveryCases: RecoveryCase[];
  actions: AdminAction[];
}> {
  try {
    const [uSnap, rSnap, mSnap, vSnap, cSnap, aSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(100))),
      getDocs(query(collection(db, 'reports'), limit(100))),
      getDocs(query(collection(db, 'matches'), limit(100))),
      getDocs(query(collection(db, 'verificationSessions'), limit(100))),
      getDocs(query(collection(db, 'recoveryCases'), limit(100))),
      getDocs(query(collection(db, 'adminActions'), limit(50))),
    ]);
    return {
      users: sortByCreatedDesc(uSnap.docs.map((d) => d.data() as UserProfile)),
      reports: sortByCreatedDesc(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ItemReport, 'id'>) }))),
      matches: sortByCreatedDesc(mSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PotentialMatch, 'id'>) }))),
      verifications: sortByCreatedDesc(
        vSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VerificationSession, 'id'>) })),
      ),
      recoveryCases: sortByCreatedDesc(
        cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryCase, 'id'>) })),
      ),
      actions: sortByCreatedDesc(aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminAction, 'id'>) }))),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_overview');
  }
}

export async function logAdminAction(params: {
  actionType: AdminActionType;
  targetType: 'report' | 'match' | 'verification' | 'recovery_case' | 'user';
  targetId: string;
  notes: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error('Admin authentication required.');
  const id = makeSafeId('adm');
  const path = `adminActions/${id}`;
  try {
    await setDoc(doc(db, 'adminActions', id), {
      adminId: user.uid,
      adminEmail: user.email,
      actionType: params.actionType,
      targetType: params.targetType,
      targetId: params.targetId,
      notes: clip(params.notes, 600),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adminModerateReport(
  reportId: string,
  action: 'unflag' | 'flag' | 'recover' | 'close' | 'remove',
  notes: string,
): Promise<void> {
  const path = `reports/${reportId}`;
  try {
    if (action === 'remove') {
      await deleteReport(reportId);
      await logAdminAction({ actionType: 'remove_report', targetType: 'report', targetId: reportId, notes });
      return;
    }
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    let actionType: AdminActionType = 'unflag_report';
    if (action === 'unflag') {
      patch.flagged = false;
      patch.flagReason = '';
      patch.status = 'open';
      patch.visibility = 'public';
      actionType = 'unflag_report';
    } else if (action === 'flag') {
      patch.flagged = true;
      patch.flagReason = clip(notes || 'Flagged by admin', 400);
      patch.status = 'flagged';
      actionType = 'flag_report';
    } else if (action === 'recover') {
      patch.status = 'recovered';
      patch.flagged = false;
      actionType = 'resolve_case';
    } else {
      patch.status = 'closed';
      actionType = 'resolve_case';
    }
    await updateDoc(doc(db, 'reports', reportId), patch);
    await logAdminAction({ actionType, targetType: 'report', targetId: reportId, notes });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSetUserRole(
  targetUser: UserProfile,
  nextRole: 'user' | 'admin',
): Promise<void> {
  const admin = auth.currentUser;
  if (!admin) throw new Error('Admin sign-in required.');
  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      role: nextRole,
      updatedAt: serverTimestamp(),
    });
    if (nextRole === 'admin') {
      await setDoc(doc(db, 'admins', targetUser.uid), {
        uid: targetUser.uid,
        email: targetUser.email,
        grantedBy: admin.uid,
        createdAt: serverTimestamp(),
      });
    } else if (targetUser.uid !== admin.uid) {
      await deleteDoc(doc(db, 'admins', targetUser.uid));
    }
    await logAdminAction({
      actionType: 'update_role',
      targetType: 'user',
      targetId: targetUser.uid,
      notes: `Changed role to ${nextRole} for ${targetUser.email}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}
