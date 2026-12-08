import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

// Load Firebase project/database config for strict JWT audience/issuer checks
// and authoritative server-side Firestore REST reads.
const CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');
let FIREBASE_PROJECT_ID = '';
let FIREBASE_DATABASE_ID = '(default)';
try {
  if (fs.existsSync(CONFIG_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (typeof parsed.projectId === 'string') {
      FIREBASE_PROJECT_ID = parsed.projectId;
    }
    if (typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
      FIREBASE_DATABASE_ID = parsed.firestoreDatabaseId.trim();
    }
  }
} catch {
  FIREBASE_PROJECT_ID = '';
  FIREBASE_DATABASE_ID = '(default)';
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'manidharr07@gmail.com';

export function getFirebaseServerConfig(): { projectId: string; databaseId: string } {
  return {
    projectId: FIREBASE_PROJECT_ID,
    databaseId: FIREBASE_DATABASE_ID,
  };
}

// =========================================================================
// HKDF-SHA256 KEY DERIVATION & AES-256-GCM ENCRYPTION
// =========================================================================
// Derives independent 256-bit symmetric keys from VERIFICATION_SECRET so that
// privateFeatures at-rest encryption and verification rubric sealing are
// cryptographically domain-separated.
const rawSecret = process.env.VERIFICATION_SECRET?.trim();
const MASTER_KEY_MATERIAL: Buffer = rawSecret
  ? Buffer.from(rawSecret, 'utf8')
  : crypto.randomBytes(32);

export const IS_VERIFICATION_SECRET_PERSISTENT = Boolean(rawSecret && rawSecret.length >= 16);

const HKDF_SALT = Buffer.from('findr-hkdf-salt-2026-v1', 'utf8');

function deriveSubkey(masterMaterial: Buffer, info: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', masterMaterial, HKDF_SALT, Buffer.from(info, 'utf8'), 32),
  );
}

const RUBRIC_SEAL_KEY: Buffer = deriveSubkey(MASTER_KEY_MATERIAL, 'findr:verification-rubric:v1');
const PRIVATE_FEATURES_KEY: Buffer = deriveSubkey(MASTER_KEY_MATERIAL, 'findr:private-features:v1');
// Legacy key kept strictly for read-only unsealing of existing v1 rubric tokens created
// before HKDF domain separation when VERIFICATION_SECRET is unchanged.
const LEGACY_SHA256_RUBRIC_KEY: Buffer | null = rawSecret
  ? crypto.createHash('sha256').update(rawSecret).digest()
  : null;

const ENCRYPTED_PRIVATE_PREFIX = 'enc:v1.';
const SAFE_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

function aes256GcmEncrypt(key: Buffer, aad: string, plaintext: Buffer): {
  iv: string;
  tag: string;
  ciphertext: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ciphertext: encrypted.toString('base64url'),
  };
}

function aes256GcmDecrypt(
  key: Buffer,
  aad: string,
  ivB64: string,
  tagB64: string,
  ciphertextB64: string,
): Buffer | null {
  if (
    !SAFE_SEGMENT_RE.test(ivB64) ||
    !SAFE_SEGMENT_RE.test(tagB64) ||
    !SAFE_SEGMENT_RE.test(ciphertextB64)
  ) {
    return null;
  }
  try {
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const ciphertext = Buffer.from(ciphertextB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

function buildPrivateFeaturesAad(reportId: string, ownerId: string): string {
  return `report:${reportId}:owner:${ownerId}`;
}

export function isEncryptedPrivateFeatures(value: string): boolean {
  if (!value.startsWith(ENCRYPTED_PRIVATE_PREFIX)) return false;
  const parts = value.slice(ENCRYPTED_PRIVATE_PREFIX.length).split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0 && SAFE_SEGMENT_RE.test(p));
}

/**
 * Encrypts private distinguishing features for at-rest storage inside
 * `reports/{reportId}/private/details`. Bound via AAD to both `reportId`
 * and `ownerId` to prevent cross-report or cross-user ciphertext replay.
 */
export function encryptPrivateFeatures(
  reportId: string,
  ownerId: string,
  plaintext: string,
): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return '';
  const aad = buildPrivateFeaturesAad(reportId, ownerId);
  const { iv, tag, ciphertext } = aes256GcmEncrypt(
    PRIVATE_FEATURES_KEY,
    aad,
    Buffer.from(trimmed, 'utf8'),
  );
  return `${ENCRYPTED_PRIVATE_PREFIX}${iv}.${tag}.${ciphertext}`;
}

/**
 * Decrypts AES-256-GCM encrypted `privateFeatures`. Returns `null` if tampered,
 * malformed, or bound to a different `reportId`/`ownerId` (or unsealed after an
 * ephemeral-key restart).
 */
export function decryptPrivateFeatures(
  reportId: string,
  ownerId: string,
  sealed: string,
): string | null {
  if (!sealed) return '';
  if (!sealed.startsWith(ENCRYPTED_PRIVATE_PREFIX)) return null;
  const parts = sealed.slice(ENCRYPTED_PRIVATE_PREFIX.length).split('.');
  if (parts.length !== 3) return null;
  const aad = buildPrivateFeaturesAad(reportId, ownerId);
  const decrypted = aes256GcmDecrypt(PRIVATE_FEATURES_KEY, aad, parts[0], parts[1], parts[2]);
  return decrypted ? decrypted.toString('utf8') : null;
}

export interface SealedRubricPayload {
  foundTitle: string;
  foundPublicDescription: string;
  privateFeatures: string;
  lostPrivateFeatures?: string;
  expectedPoints: Array<{ questionId: string; expectedFact: string }>;
  issuedAt: number;
}

export function sealVerificationRubric(sessionId: string, payload: SealedRubricPayload): string {
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const { iv, tag, ciphertext } = aes256GcmEncrypt(RUBRIC_SEAL_KEY, sessionId, plaintext);
  return `v1.${iv}.${tag}.${ciphertext}`;
}

export function unsealVerificationRubric(sessionId: string, sealed: string): SealedRubricPayload | null {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;

  let decrypted = aes256GcmDecrypt(RUBRIC_SEAL_KEY, sessionId, parts[1], parts[2], parts[3]);
  if (!decrypted && LEGACY_SHA256_RUBRIC_KEY) {
    decrypted = aes256GcmDecrypt(LEGACY_SHA256_RUBRIC_KEY, sessionId, parts[1], parts[2], parts[3]);
  }
  if (!decrypted) return null;

  try {
    return JSON.parse(decrypted.toString('utf8')) as SealedRubricPayload;
  } catch {
    return null;
  }
}

// =========================================================================
// FIREBASE ID TOKEN VERIFICATION (Google X.509 Certs, RS256, zero IAM needed)
// =========================================================================
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase auth certificates (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.max(300, maxAgeSec) * 1000;
  return cachedCerts;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export type TokenVerifier = (token: string) => Promise<VerifiedFirebaseUser>;

export interface AuthenticatedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
  firebaseIdToken?: string;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm');
  }

  const certs = await getGooglePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    // Refresh once on key rotation
    certsExpiresAt = 0;
    const refreshed = await getGooglePublicCerts();
    certPem = refreshed[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(signatureB64, 'base64url');
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error('Invalid token signature');
  }

  const payload = decodeBase64UrlJson<{
    exp?: number;
    iat?: number;
    aud?: string;
    iss?: string;
    sub?: string;
    user_id?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issued-at time');
  }
  if (FIREBASE_PROJECT_ID) {
    if (payload.aud !== FIREBASE_PROJECT_ID) {
      throw new Error('Token audience mismatch');
    }
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      throw new Error('Token issuer mismatch');
    }
  }
  const uid = payload.sub || payload.user_id;
  if (!uid || typeof uid !== 'string' || uid.length > 128) {
    throw new Error('Missing token subject');
  }

  return {
    uid,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name : undefined,
  };
}

export function createRequireFirebaseAuth(verifier: TokenVerifier = verifyFirebaseIdToken) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Missing authentication token.' });
      return;
    }
    try {
      const user = await verifier(token);
      if (!user.emailVerified) {
        res.status(403).json({
          error: 'Please verify your email address before using AI analysis, matching, or uploads.',
        });
        return;
      }
      req.firebaseUser = user;
      req.firebaseIdToken = token;
      next();
    } catch {
      res.status(401).json({ error: 'Session verification failed. Please sign in again.' });
    }
  };
}

export function createOptionalFirebaseAuth(verifier: TokenVerifier = verifyFirebaseIdToken) {
  return async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        try {
          req.firebaseUser = await verifier(token);
          req.firebaseIdToken = token;
        } catch {
          // Ignore invalid optional token
        }
      }
    }
    next();
  };
}

export const requireFirebaseAuth = createRequireFirebaseAuth(verifyFirebaseIdToken);
export const optionalFirebaseAuth = createOptionalFirebaseAuth(verifyFirebaseIdToken);

export function isBootstrappedAdmin(user: VerifiedFirebaseUser): boolean {
  return (
    user.emailVerified === true &&
    user.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );
}

// =========================================================================
// SLIDING-WINDOW RATE LIMITER (Anti-abuse & verification guessing guard)
// =========================================================================
interface Bucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, Bucket>();

export function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const actor = req.firebaseUser?.uid || req.ip || 'anonymous';
    const key = `${options.keyPrefix}:${actor}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < options.windowMs);

    if (bucket.timestamps.length >= options.max) {
      const retrySec = Math.ceil((options.windowMs - (now - bucket.timestamps[0])) / 1000);
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retrySec} seconds before trying again.`,
      });
      return;
    }

    bucket.timestamps.push(now);
    rateBuckets.set(key, bucket);
    next();
  };
}

// =========================================================================
// SAFE IMAGE MAGIC-BYTE VALIDATION & LOCAL PATH CONFINEMENT
// =========================================================================
export function detectImageMime(buffer: Buffer): { mime: string; ext: string } | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function resolveConfinedPath(baseDir: string, fileName: string): string | null {
  const safeBase = path.resolve(baseDir);
  const resolved = path.resolve(safeBase, fileName);
  if (!resolved.startsWith(safeBase + path.sep)) {
    return null;
  }
  return resolved;
}
