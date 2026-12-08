import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import {
  createOptionalFirebaseAuth,
  createRateLimiter,
  createRequireFirebaseAuth,
  detectImageMime,
  encryptPrivateFeatures,
  resolveConfinedPath,
  verifyFirebaseIdToken,
} from './security.ts';
import type { AuthenticatedRequest, TokenVerifier } from './security.ts';
import {
  AuthorizationError,
  authorizeAndUnsealPrivateDetails,
  authorizeVerificationEvaluate,
  authorizeVerificationPrepare,
  createFirestoreRestReader,
} from './firestoreAuth.ts';
import type { FirestoreDocumentReader } from './firestoreAuth.ts';
import { formatGeminiHttpError, isGeminiConfigured } from './agents/geminiClient.ts';
import { runImageIntelligenceAgent } from './agents/imageIntelligenceAgent.ts';
import { runMatchingAgent } from './agents/matchingAgent.ts';
import {
  evaluateVerificationAnswers,
  generateVerificationChallenge,
  hasDemoRubric,
} from './agents/verificationAgent.ts';
import {
  runNotificationAgent,
  runRecoveryCoordinatorAgent,
} from './agents/coordinatorAgents.ts';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ITEM_CATEGORIES,
} from '../src/shared/types.ts';

// =========================================================================
// REQUEST VALIDATION SCHEMAS
// =========================================================================
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const UploadImageSchema = z.object({
  dataBase64: z.string().min(20).max(6_500_000),
});

const SealPrivateFeaturesSchema = z.object({
  reportId: z.string().regex(SAFE_ID_REGEX),
  privateFeatures: z.string().max(1500),
});

const UnsealPrivateFeaturesSchema = z.object({
  reportId: z.string().regex(SAFE_ID_REGEX),
});

const AnalyzeItemSchema = z.object({
  reportType: z.enum(['lost', 'found']),
  title: z.string().max(120).optional(),
  description: z.string().max(1500).optional(),
  category: z.string().max(80).optional(),
  inlineImages: z
    .array(
      z.object({
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
        data: z.string().min(10).max(6_000_000),
      }),
    )
    .max(2)
    .optional(),
  imageUrls: z.array(z.string().max(500)).max(4).optional(),
});

const CandidateSchema = z.object({
  id: z.string().min(1).max(128),
  type: z.enum(['lost', 'found']),
  ownerId: z.string().min(1).max(128),
  campus: z.string().max(120),
  title: z.string().min(1).max(120),
  category: z.enum(ITEM_CATEGORIES),
  publicDescription: z.string().min(1).max(1500),
  imageUrls: z.array(z.string().max(500)).max(4),
  location: z.string().max(140),
  eventDate: z.string().max(20),
  eventTime: z.string().max(16).optional(),
  aiAttributes: z
    .object({
      objectType: z.string().max(80).optional(),
      brand: z.string().max(80).optional(),
      primaryColor: z.string().max(40).optional(),
      secondaryColor: z.string().max(40).optional(),
      material: z.string().max(60).optional(),
      shape: z.string().max(60).optional(),
      summary: z.string().max(600).optional(),
      tags: z.array(z.string().max(40)).max(10).optional(),
      confidence: z.number().min(0).max(100).optional(),
    })
    .optional(),
});

const MatchReportsSchema = z.object({
  sourceReport: CandidateSchema,
  candidates: z.array(CandidateSchema).max(25),
  weights: z
    .object({
      visual: z.number().min(0).max(100),
      description: z.number().min(0).max(100),
      location: z.number().min(0).max(100),
      time: z.number().min(0).max(100),
      attributes: z.number().min(0).max(100),
    })
    .optional(),
});

const PrepareVerificationSchema = z.object({
  sessionId: z.string().regex(SAFE_ID_REGEX),
  matchId: z.string().regex(SAFE_ID_REGEX),
  foundReportId: z.string().regex(SAFE_ID_REGEX),
  lostReportId: z.string().regex(SAFE_ID_REGEX).optional(),
  extraPrivateFeatures: z.string().max(1500).optional(),
});

const EvaluateVerificationSchema = z.object({
  sessionId: z.string().regex(SAFE_ID_REGEX),
  isDemo: z.boolean().optional(),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        prompt: z.string().min(4).max(300),
        focusArea: z.string().min(1).max(80),
      }),
    )
    .min(1)
    .max(6)
    .optional(),
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1).max(20),
        answer: z.string().min(1).max(600),
      }),
    )
    .min(1)
    .max(6),
});

const RecoveryRecommendSchema = z.object({
  itemTitle: z.string().min(1).max(120),
  category: z.string().max(60).optional(),
  currentStep: z.enum([
    'match_detected',
    'claim_submitted',
    'ownership_verification',
    'verification_review',
    'recovery_coordination',
    'item_handed_over',
    'recovery_completed',
  ]),
  handoverMethod: z.enum(['security_desk', 'campus_hub', 'public_meetup']),
  handoverLocation: z.string().max(200).optional(),
  campus: z.string().max(120).optional(),
  approxValue: z.number().nullable().optional(),
  claimantConfirmed: z.boolean(),
  finderConfirmed: z.boolean(),
});

const NotificationPlanSchema = z.object({
  event: z.enum([
    'match_created',
    'claim_submitted',
    'verification_ready',
    'verification_submitted',
    'verification_approved',
    'verification_rejected',
    'handover_scheduled',
    'item_recovered',
  ]),
  lostOwnerId: z.string().min(1).max(128),
  foundOwnerId: z.string().min(1).max(128),
  itemTitle: z.string().min(1).max(120),
  entityId: z.string().min(1).max(128),
  score: z.number().min(0).max(100).optional(),
  location: z.string().max(200).optional(),
});

export interface CreateApiAppOptions {
  uploadsDir?: string;
  tokenVerifier?: TokenVerifier;
  firestoreReader?: FirestoreDocumentReader;
  generateChallenge?: typeof generateVerificationChallenge;
  evaluateAnswers?: typeof evaluateVerificationAnswers;
  disableRateLimit?: boolean;
}

export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const uploadsDir = options.uploadsDir ?? path.resolve(process.cwd(), 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const tokenVerifier = options.tokenVerifier ?? verifyFirebaseIdToken;
  const firestoreReader = options.firestoreReader ?? createFirestoreRestReader();
  const runGenerateChallenge = options.generateChallenge ?? generateVerificationChallenge;
  const runEvaluateAnswers = options.evaluateAnswers ?? evaluateVerificationAnswers;

  const requireAuth = createRequireFirebaseAuth(tokenVerifier);
  const optionalAuth = createOptionalFirebaseAuth(tokenVerifier);

  const noopMiddleware: express.RequestHandler = (_req, _res, next) => next();
  const aiRateLimit = options.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'ai' });
  const verifyRateLimit = options.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 6, keyPrefix: 'verify' });
  const uploadRateLimit = options.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 15, keyPrefix: 'upload' });
  const privateRateLimit = options.disableRateLimit
    ? noopMiddleware
    : createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'private' });

  const app = express();
  app.set('trust proxy', 1);

  // Security headers (preserve iframe embeddability)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '10mb' }));

  // Same-origin check for API mutations (prevents cross-site requests without wildcard CORS)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      try {
        const parsed = new URL(origin);
        if (host && parsed.host === String(host).split(',')[0].trim()) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        }
      } catch {
        // Invalid origin header ignored
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Health & capability endpoint (never exposes secrets)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'findr.',
      aiConfigured: isGeminiConfigured(),
      timestamp: new Date().toISOString(),
    });
  });

  // =========================================================================
  // PRIVATE DISTINGUISHING FEATURES — APPLICATION-LEVEL AES-256-GCM SEAL/UNSEAL
  // =========================================================================
  app.post(
    '/api/reports/private/seal',
    requireAuth,
    privateRateLimit,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = SealPrivateFeaturesSchema.safeParse(req.body);
      if (!parsed.success || !req.firebaseUser) {
        res.status(400).json({ error: 'Invalid private detail payload (max 1,500 characters).' });
        return;
      }
      // Ciphertext AAD binds strictly to the authenticated caller's own UID + reportId
      const sealedPrivateFeatures = encryptPrivateFeatures(
        parsed.data.reportId,
        req.firebaseUser.uid,
        parsed.data.privateFeatures,
      );
      if (sealedPrivateFeatures.length > 8000) {
        res.status(400).json({ error: 'Private details exceed the maximum encoded size. Please shorten your notes.' });
        return;
      }
      res.json({
        sealedPrivateFeatures,
        encrypted: sealedPrivateFeatures.length > 0,
      });
    },
  );

  app.post(
    '/api/reports/private/unseal',
    requireAuth,
    privateRateLimit,
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = UnsealPrivateFeaturesSchema.safeParse(req.body);
      if (!parsed.success || !req.firebaseUser || !req.firebaseIdToken) {
        res.status(400).json({ error: 'Invalid report identifier.' });
        return;
      }
      try {
        const details = await authorizeAndUnsealPrivateDetails({
          reportId: parsed.data.reportId,
          user: req.firebaseUser,
          idToken: req.firebaseIdToken,
          reader: firestoreReader,
        });
        if (!details) {
          res.status(404).json({ error: 'Private details not found for this report.' });
          return;
        }
        res.json({ details });
      } catch (error) {
        if (error instanceof AuthorizationError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        res.status(500).json({ error: 'Could not retrieve private report details.' });
      }
    },
  );

  // Safe image upload fallback when Firebase Storage bucket rules are not yet deployed
  app.post(
    '/api/uploads',
    requireAuth,
    uploadRateLimit,
    (req: AuthenticatedRequest, res) => {
      const parsed = UploadImageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid image payload. Maximum size is 4 MB.' });
        return;
      }

      const raw = parsed.data.dataBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      const buffer = Buffer.from(raw, 'base64');

      if (buffer.length < 32 || buffer.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Image must be between 32 bytes and 4 MB.' });
        return;
      }

      const detected = detectImageMime(buffer);
      if (!detected) {
        res.status(400).json({ error: 'Unsupported file format. Please upload JPEG, PNG, or WebP.' });
        return;
      }

      const fileName = `${crypto.randomUUID()}.${detected.ext}`;
      const targetPath = resolveConfinedPath(uploadsDir, fileName);
      if (!targetPath) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);
      res.status(201).json({
        url: `/api/uploads/${fileName}`,
        mimeType: detected.mime,
        sizeBytes: buffer.length,
      });
    },
  );

  // Serve validated uploaded images safely with path confinement
  app.get('/api/uploads/:filename', (req, res) => {
    const fileName = req.params.filename;
    if (!/^[a-f0-9-]+\.(jpg|png|webp)$/i.test(fileName)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const resolved = resolveConfinedPath(uploadsDir, fileName);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved);
  });

  // Agent 1: Image Intelligence Agent
  app.post(
    '/api/ai/analyze-item',
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      const parsed = AnalyzeItemSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide an image or a brief item description to analyse.' });
        return;
      }
      const { title, description, inlineImages, imageUrls } = parsed.data;
      if (!title?.trim() && !description?.trim() && !inlineImages?.length && !imageUrls?.length) {
        res.status(400).json({ error: 'Upload at least one photo or enter item notes before running AI analysis.' });
        return;
      }
      try {
        const result = await runImageIntelligenceAgent({
          ...parsed.data,
          uploadsDir,
        });
        res.json({ analysis: result });
      } catch (error) {
        const formatted = formatGeminiHttpError(error);
        res.status(formatted.status).json({ error: formatted.message });
      }
    },
  );

  // Agent 2: Matching Agent
  app.post(
    '/api/ai/match-reports',
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      const parsed = MatchReportsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid matching request payload.' });
        return;
      }
      try {
        const matches = await runMatchingAgent({
          sourceReport: parsed.data.sourceReport,
          candidates: parsed.data.candidates,
          weights: parsed.data.weights ?? DEFAULT_MATCHING_WEIGHTS,
          uploadsDir,
        });
        res.json({ matches });
      } catch (error) {
        const formatted = formatGeminiHttpError(error);
        res.status(formatted.status).json({ error: formatted.message });
      }
    },
  );

  // Agent 3A: Generate contextual ownership-verification questions & AES-256-GCM sealed rubric.
  // Independently verifies caller is the found report owner (match participant) or verified admin,
  // and loads & decrypts stored privateFeatures directly from Firestore on the server.
  app.post(
    '/api/ai/verification/prepare',
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = PrepareVerificationSchema.safeParse(req.body);
      if (!parsed.success || !req.firebaseUser || !req.firebaseIdToken) {
        res.status(400).json({ error: 'Invalid verification preparation request.' });
        return;
      }
      try {
        const authorized = await authorizeVerificationPrepare({
          sessionId: parsed.data.sessionId,
          matchId: parsed.data.matchId,
          foundReportId: parsed.data.foundReportId,
          lostReportId: parsed.data.lostReportId,
          extraPrivateFeatures: parsed.data.extraPrivateFeatures,
          user: req.firebaseUser,
          idToken: req.firebaseIdToken,
          reader: firestoreReader,
        });

        const challenge = await runGenerateChallenge({
          sessionId: authorized.sessionId,
          foundTitle: authorized.foundTitle,
          foundCategory: authorized.foundCategory,
          foundPublicDescription: authorized.foundPublicDescription,
          foundPrivateFeatures: authorized.foundPrivateFeatures,
          lostPublicDescription: authorized.lostPublicDescription,
        });
        res.json(challenge);
      } catch (error) {
        if (error instanceof AuthorizationError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        const formatted = formatGeminiHttpError(error);
        res.status(formatted.status).json({ error: formatted.message });
      }
    },
  );

  // Agent 3B: Evaluate claimant answers against server-sealed rubric (never leaks expected answers!).
  // For real sessions, independently verifies claimant/admin authorization, attempt cap,
  // and loads the authoritative sealedRubric & questions straight from Firestore.
  app.post(
    '/api/ai/verification/evaluate',
    optionalAuth,
    verifyRateLimit,
    async (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsed = EvaluateVerificationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please answer every verification question before submitting.' });
        return;
      }

      const isAllowedDemo = parsed.data.isDemo === true && hasDemoRubric(parsed.data.sessionId);
      try {
        if (isAllowedDemo) {
          if (!parsed.data.questions || parsed.data.questions.length === 0) {
            res.status(400).json({ error: 'Demo verification questions are required.' });
            return;
          }
          const evaluation = await runEvaluateAnswers({
            sessionId: parsed.data.sessionId,
            isDemo: true,
            questions: parsed.data.questions,
            answers: parsed.data.answers,
          });
          res.json({ evaluation });
          return;
        }

        if (!req.firebaseUser || !req.firebaseIdToken) {
          res.status(401).json({ error: 'Authentication required to verify real ownership claims.' });
          return;
        }
        if (!req.firebaseUser.emailVerified) {
          res.status(403).json({ error: 'Please verify your email address before submitting answers.' });
          return;
        }

        const authorized = await authorizeVerificationEvaluate({
          sessionId: parsed.data.sessionId,
          user: req.firebaseUser,
          idToken: req.firebaseIdToken,
          reader: firestoreReader,
        });

        const evaluation = await runEvaluateAnswers({
          sessionId: authorized.sessionId,
          sealedRubric: authorized.sealedRubric,
          isDemo: false,
          questions: authorized.questions,
          answers: parsed.data.answers,
        });
        res.json({ evaluation });
      } catch (error) {
        if (error instanceof AuthorizationError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        const formatted = formatGeminiHttpError(error);
        res.status(formatted.status).json({ error: formatted.message });
      }
    },
  );

  // Agent 4: Notification Agent
  app.post(
    '/api/ai/notifications/plan',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const parsed = NotificationPlanSchema.safeParse(req.body);
      if (!parsed.success || !req.firebaseUser) {
        res.status(400).json({ error: 'Invalid notification routing request.' });
        return;
      }
      const notifications = runNotificationAgent({
        ...parsed.data,
        actorId: req.firebaseUser.uid,
      });
      res.json({ notifications });
    },
  );

  // Agent 5: Recovery Coordinator Agent
  app.post(
    '/api/ai/recovery/recommend',
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res) => {
      const parsed = RecoveryRecommendSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid recovery case payload.' });
        return;
      }
      try {
        const recommendation = await runRecoveryCoordinatorAgent(parsed.data);
        res.json({ recommendation });
      } catch (error) {
        const formatted = formatGeminiHttpError(error);
        res.status(formatted.status).json({ error: formatted.message });
      }
    },
  );

  // 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
