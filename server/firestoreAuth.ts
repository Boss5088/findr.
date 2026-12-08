import {
  decryptPrivateFeatures,
  getFirebaseServerConfig,
  isBootstrappedAdmin,
  isEncryptedPrivateFeatures,
} from './security.ts';
import type { VerifiedFirebaseUser } from './security.ts';
import type { VerificationQuestion } from '../src/shared/types.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const FIRESTORE_REST_ORIGIN = 'https://firestore.googleapis.com';

export type FirestoreReadResult =
  | { status: 'ok'; data: Record<string, unknown> }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'error'; code: number };

export interface FirestoreDocumentReader {
  getDocument(segments: string[], idToken: string): Promise<FirestoreReadResult>;
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

function decodeFirestoreValue(val: FirestoreRestValue): unknown {
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('arrayValue' in val) {
    return (val.arrayValue?.values ?? []).map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue?.fields ?? {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreDocument(
  fields: Record<string, FirestoreRestValue> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

/**
 * Authoritative Firestore REST reader operating under the caller's verified
 * Firebase ID token. Requires zero IAM / service account credentials and
 * honors all deployed Firestore security rules in addition to explicit server checks.
 */
export function createFirestoreRestReader(): FirestoreDocumentReader {
  return {
    async getDocument(segments: string[], idToken: string): Promise<FirestoreReadResult> {
      const { projectId, databaseId } = getFirebaseServerConfig();
      if (!projectId) {
        return { status: 'error', code: 503 };
      }
      if (segments.length < 2 || segments.length % 2 !== 0) {
        return { status: 'forbidden' };
      }
      for (const seg of segments) {
        if (!SAFE_ID_RE.test(seg)) {
          return { status: 'forbidden' };
        }
      }

      const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
      const url = `${FIRESTORE_REST_ORIGIN}/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodedPath}`;

      try {
        const resp = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${idToken}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });

        if (resp.status === 404) return { status: 'not_found' };
        if (resp.status === 401 || resp.status === 403) return { status: 'forbidden' };
        if (!resp.ok) return { status: 'error', code: resp.status };

        const body = (await resp.json()) as { fields?: Record<string, FirestoreRestValue> };
        return { status: 'ok', data: decodeFirestoreDocument(body.fields) };
      } catch {
        return { status: 'error', code: 503 };
      }
    },
  };
}

export class AuthorizationError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function isServerAdmin(
  user: VerifiedFirebaseUser,
  idToken: string,
  reader: FirestoreDocumentReader,
): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (isBootstrappedAdmin(user)) return true;
  if (!SAFE_ID_RE.test(user.uid)) return false;
  const adminDoc = await reader.getDocument(['admins', user.uid], idToken);
  return adminDoc.status === 'ok' && adminDoc.data.uid === user.uid;
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string');
}

function resolveStoredPrivateFeatures(
  reportId: string,
  ownerId: string,
  rawStored: string,
): { plaintext: string; encrypted: boolean } {
  if (!rawStored) {
    return { plaintext: '', encrypted: false };
  }
  if (isEncryptedPrivateFeatures(rawStored)) {
    const decrypted = decryptPrivateFeatures(reportId, ownerId, rawStored);
    if (decrypted === null) {
      throw new AuthorizationError(
        422,
        'Private distinguishing details could not be decrypted. Ensure VERIFICATION_SECRET is consistent or re-save the private details.',
      );
    }
    return { plaintext: decrypted, encrypted: true };
  }
  // Backward-compatible read for legacy pre-encryption records
  return { plaintext: rawStored, encrypted: false };
}

export interface AuthorizedPrivateDetails {
  ownerId: string;
  reportId: string;
  privateFeatures: string;
  privateContact: string;
  encrypted: boolean;
}

/**
 * Independently verifies that the authenticated user is the report owner or an
 * admin before reading and decrypting `reports/{reportId}/private/details`.
 */
export async function authorizeAndUnsealPrivateDetails(params: {
  reportId: string;
  user: VerifiedFirebaseUser;
  idToken: string;
  reader: FirestoreDocumentReader;
}): Promise<AuthorizedPrivateDetails | null> {
  const { reportId, user, idToken, reader } = params;
  if (!SAFE_ID_RE.test(reportId)) {
    throw new AuthorizationError(400, 'Invalid report ID.');
  }

  const reportRes = await reader.getDocument(['reports', reportId], idToken);
  if (reportRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not verify report ownership with Firestore.');
  }
  if (reportRes.status === 'not_found') {
    throw new AuthorizationError(404, 'Report not found.');
  }
  if (reportRes.status === 'forbidden') {
    throw new AuthorizationError(403, 'You are not authorized to access private details for this report.');
  }

  const reportOwnerId = asString(reportRes.data.ownerId);
  const admin = await isServerAdmin(user, idToken, reader);
  if (reportOwnerId !== user.uid && !admin) {
    throw new AuthorizationError(403, 'Only the report owner or a campus admin can view private item details.');
  }

  const privRes = await reader.getDocument(['reports', reportId, 'private', 'details'], idToken);
  if (privRes.status === 'not_found') {
    return null;
  }
  if (privRes.status === 'forbidden') {
    throw new AuthorizationError(403, 'You are not authorized to read private details for this report.');
  }
  if (privRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not load private report details from Firestore.');
  }

  const privOwnerId = asString(privRes.data.ownerId);
  const privReportId = asString(privRes.data.reportId);
  if (privOwnerId !== reportOwnerId || privReportId !== reportId) {
    throw new AuthorizationError(403, 'Private detail ownership metadata mismatch.');
  }

  const rawFeatures = asString(privRes.data.privateFeatures);
  const { plaintext, encrypted } = resolveStoredPrivateFeatures(reportId, reportOwnerId, rawFeatures);

  return {
    ownerId: privOwnerId,
    reportId,
    privateFeatures: plaintext,
    privateContact: asString(privRes.data.privateContact),
    encrypted,
  };
}

export interface AuthorizedPrepareContext {
  sessionId: string;
  matchId: string;
  foundReportId: string;
  lostReportId: string;
  foundTitle: string;
  foundCategory: string;
  foundPublicDescription: string;
  foundPrivateFeatures: string;
  lostPublicDescription?: string;
}

/**
 * Independently verifies on the server that the caller is authorized to prepare
 * an ownership-verification challenge for the target match and found report:
 * - Match exists and links `foundReportId` (and `lostReportId` if given).
 * - Caller is the found report owner (`foundOwnerId` in `participantIds`) or admin.
 * - Found report exists, has `type === 'found'`, and matches `match.foundOwnerId`.
 * - If `verificationSessions/{sessionId}` already exists, it must belong to this
 *   exact match/report and still be in `awaiting_finder` status (unless admin).
 * - Stored `privateFeatures` are fetched directly from Firestore and decrypted
 *   server-side rather than trusting client-supplied secrets.
 */
export async function authorizeVerificationPrepare(params: {
  sessionId: string;
  matchId: string;
  foundReportId: string;
  lostReportId?: string;
  extraPrivateFeatures?: string;
  user: VerifiedFirebaseUser;
  idToken: string;
  reader: FirestoreDocumentReader;
}): Promise<AuthorizedPrepareContext> {
  const { sessionId, matchId, foundReportId, lostReportId, extraPrivateFeatures, user, idToken, reader } =
    params;

  if (!SAFE_ID_RE.test(sessionId) || !SAFE_ID_RE.test(matchId) || !SAFE_ID_RE.test(foundReportId)) {
    throw new AuthorizationError(400, 'Invalid verification identifier format.');
  }
  if (lostReportId && !SAFE_ID_RE.test(lostReportId)) {
    throw new AuthorizationError(400, 'Invalid lost report identifier format.');
  }

  const admin = await isServerAdmin(user, idToken, reader);

  // 1. Verify match record & participant authorization
  const matchRes = await reader.getDocument(['matches', matchId], idToken);
  if (matchRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not verify match authorization with Firestore.');
  }
  if (matchRes.status === 'forbidden' || matchRes.status === 'not_found') {
    throw new AuthorizationError(403, 'You are not authorized to initiate verification for this match.');
  }

  const matchFoundReportId = asString(matchRes.data.foundReportId);
  const matchLostReportId = asString(matchRes.data.lostReportId);
  const matchFoundOwnerId = asString(matchRes.data.foundOwnerId);
  const participantIds = asStringArray(matchRes.data.participantIds);
  const matchStatus = asString(matchRes.data.status);

  if (matchFoundReportId !== foundReportId) {
    throw new AuthorizationError(403, 'Found report does not belong to the specified match.');
  }
  if (lostReportId && matchLostReportId !== lostReportId) {
    throw new AuthorizationError(403, 'Lost report does not belong to the specified match.');
  }
  if (matchStatus === 'recovered' || matchStatus === 'rejected') {
    throw new AuthorizationError(409, 'Verification cannot be prepared for a closed or recovered match.');
  }

  const isAuthorizedFinder =
    matchFoundOwnerId === user.uid && participantIds.includes(user.uid);
  if (!isAuthorizedFinder && !admin) {
    throw new AuthorizationError(
      403,
      'Only the owner of the found item report or a campus admin can prepare verification questions.',
    );
  }

  // 2. Independently verify the found report record and ownership
  const foundRes = await reader.getDocument(['reports', foundReportId], idToken);
  if (foundRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not verify found item report with Firestore.');
  }
  if (foundRes.status === 'forbidden' || foundRes.status === 'not_found') {
    throw new AuthorizationError(403, 'Found item report could not be authorized.');
  }

  const foundType = asString(foundRes.data.type);
  const foundOwnerId = asString(foundRes.data.ownerId);
  if (foundType !== 'found') {
    throw new AuthorizationError(400, 'Verification challenges can only be prepared from a found item report.');
  }
  if (foundOwnerId !== matchFoundOwnerId || (!admin && foundOwnerId !== user.uid)) {
    throw new AuthorizationError(403, 'Authenticated user does not own the referenced found report.');
  }

  // 3. Check existing verification session (treat 403 as DENY to prevent session collisions)
  const sessionRes = await reader.getDocument(['verificationSessions', sessionId], idToken);
  if (sessionRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not verify existing verification session state.');
  }
  if (sessionRes.status === 'forbidden') {
    throw new AuthorizationError(403, 'You are not authorized to access this verification session.');
  }
  if (sessionRes.status === 'ok') {
    const sMatchId = asString(sessionRes.data.matchId);
    const sFoundReportId = asString(sessionRes.data.foundReportId);
    const sFinderId = asString(sessionRes.data.finderId);
    const sStatus = asString(sessionRes.data.status);

    if (sMatchId !== matchId || sFoundReportId !== foundReportId || sFinderId !== foundOwnerId) {
      throw new AuthorizationError(403, 'Verification session does not match the specified report or finder.');
    }
    if (!admin && sStatus !== 'awaiting_finder') {
      throw new AuthorizationError(409, 'Verification questions have already been sealed for this session.');
    }
  }

  // 4. Authoritatively load & decrypt stored private details on the server
  let storedPlaintext = '';
  const privRes = await reader.getDocument(['reports', foundReportId, 'private', 'details'], idToken);
  if (privRes.status === 'forbidden') {
    throw new AuthorizationError(403, 'You are not authorized to read private details for this found report.');
  }
  if (privRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not load private report details from Firestore.');
  }
  if (privRes.status === 'ok') {
    const rawStored = asString(privRes.data.privateFeatures);
    if (asString(privRes.data.ownerId) !== foundOwnerId) {
      throw new AuthorizationError(403, 'Private detail ownership record is inconsistent.');
    }
    storedPlaintext = resolveStoredPrivateFeatures(foundReportId, foundOwnerId, rawStored).plaintext;
  }

  const combinedPrivate = [storedPlaintext.trim(), (extraPrivateFeatures ?? '').trim()]
    .filter(Boolean)
    .join('\n')
    .slice(0, 3000);

  // 5. Optional read of lost report public description for better non-redundant questions
  let lostPublicDescription: string | undefined;
  if (matchLostReportId && SAFE_ID_RE.test(matchLostReportId)) {
    const lostRes = await reader.getDocument(['reports', matchLostReportId], idToken);
    if (lostRes.status === 'ok') {
      const desc = asString(lostRes.data.publicDescription);
      if (desc) lostPublicDescription = desc;
    }
  }

  return {
    sessionId,
    matchId,
    foundReportId,
    lostReportId: matchLostReportId,
    foundTitle: asString(foundRes.data.title) || 'Found item',
    foundCategory: asString(foundRes.data.category) || 'Other',
    foundPublicDescription: asString(foundRes.data.publicDescription) || 'Found item report',
    foundPrivateFeatures: combinedPrivate,
    lostPublicDescription,
  };
}

export interface AuthorizedEvaluateContext {
  sessionId: string;
  sealedRubric: string;
  questions: VerificationQuestion[];
}

/**
 * Independently verifies on the server that the caller is the legitimate
 * claimant (or an admin) for a live verification session, enforces the server-side
 * attempt cap, and loads the authoritative `sealedRubric` & `questions` from Firestore.
 */
export async function authorizeVerificationEvaluate(params: {
  sessionId: string;
  user: VerifiedFirebaseUser;
  idToken: string;
  reader: FirestoreDocumentReader;
}): Promise<AuthorizedEvaluateContext> {
  const { sessionId, user, idToken, reader } = params;
  if (!SAFE_ID_RE.test(sessionId)) {
    throw new AuthorizationError(400, 'Invalid verification session ID.');
  }

  const admin = await isServerAdmin(user, idToken, reader);
  const sessionRes = await reader.getDocument(['verificationSessions', sessionId], idToken);
  if (sessionRes.status === 'error') {
    throw new AuthorizationError(503, 'Could not verify session authorization with Firestore.');
  }
  if (sessionRes.status === 'forbidden' || sessionRes.status === 'not_found') {
    throw new AuthorizationError(403, 'You are not authorized to submit verification answers for this session.');
  }

  const claimantId = asString(sessionRes.data.claimantId);
  const participantIds = asStringArray(sessionRes.data.participantIds);
  const status = asString(sessionRes.data.status);
  const attemptsUsed = Number(sessionRes.data.attemptsUsed ?? 0);
  const maxAttempts = Number(sessionRes.data.maxAttempts ?? 3);

  const isAuthorizedClaimant = claimantId === user.uid && participantIds.includes(user.uid);
  if (!isAuthorizedClaimant && !admin) {
    throw new AuthorizationError(403, 'Only the assigned claimant can submit answers for this verification session.');
  }

  if (status !== 'ready' && status !== 'manual_review') {
    throw new AuthorizationError(
      409,
      'This verification session is not currently accepting answer submissions.',
    );
  }

  if (!Number.isFinite(attemptsUsed) || !Number.isFinite(maxAttempts) || attemptsUsed >= maxAttempts) {
    throw new AuthorizationError(
      429,
      'Maximum verification attempts reached. This claim must be reviewed manually by the finder or a campus admin.',
    );
  }

  const sealedRubric = asString(sessionRes.data.sealedRubric);
  if (!sealedRubric) {
    throw new AuthorizationError(422, 'Verification challenge has not been sealed by the finder yet.');
  }

  const rawQuestions = Array.isArray(sessionRes.data.questions) ? sessionRes.data.questions : [];
  const questions: VerificationQuestion[] = [];
  for (const item of rawQuestions) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = asString(rec.id);
      const prompt = asString(rec.prompt);
      const focusArea = asString(rec.focusArea);
      if (id && prompt && focusArea) {
        questions.push({ id, prompt, focusArea });
      }
    }
  }
  if (questions.length === 0) {
    throw new AuthorizationError(422, 'Verification session has no active questions.');
  }

  return {
    sessionId,
    sealedRubric,
    questions,
  };
}
