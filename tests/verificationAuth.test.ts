import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/createApp.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  encryptPrivateFeatures,
  isEncryptedPrivateFeatures,
  sealVerificationRubric,
  unsealVerificationRubric,
} from '../server/security.ts';
import type { TokenVerifier, VerifiedFirebaseUser } from '../server/security.ts';
import type { FirestoreDocumentReader, FirestoreReadResult } from '../server/firestoreAuth.ts';

const USERS: Record<string, VerifiedFirebaseUser> = {
  'tok-finder': { uid: 'uid_finder', email: 'finder@campus.edu', emailVerified: true },
  'tok-claimant': { uid: 'uid_claimant', email: 'claimant@campus.edu', emailVerified: true },
  'tok-outsider': { uid: 'uid_outsider', email: 'outsider@campus.edu', emailVerified: true },
  'tok-unverified': { uid: 'uid_unverified', email: 'unverified@campus.edu', emailVerified: false },
  'tok-admin': { uid: 'uid_admin', email: BOOTSTRAPPED_ADMIN_EMAIL, emailVerified: true },
};

const tokenVerifier: TokenVerifier = async (token) => {
  const user = USERS[token];
  if (!user) throw new Error('Invalid token');
  return user;
};

const SECRET_FINDER_NOTE = 'Hidden cyan turtle sticker inside left ear cup; Bluetooth name Maya-ANC';
const EXPECTED_FACT = 'Cyan turtle sticker inside left ear cup';

describe('API authorization, private encryption, and verification flow (integration)', () => {
  let server: http.Server;
  let baseUrl: string;
  const docs = new Map<string, Record<string, unknown>>();
  let capturedPrepareFeatures = '';

  const firestoreReader: FirestoreDocumentReader = {
    async getDocument(segments: string[], idToken: string): Promise<FirestoreReadResult> {
      const caller = USERS[idToken];
      if (!caller) return { status: 'forbidden' };
      const key = segments.join('/');
      const data = docs.get(key);
      if (!data) return { status: 'not_found' };

      // Simulate strict cross-user Firestore rules for private/details,
      // while intentionally keeping read-open docs readable where server checks must ALSO independently enforce auth.
      if (segments[0] === 'reports' && segments[2] === 'private') {
        const isAdmin = caller.email === BOOTSTRAPPED_ADMIN_EMAIL;
        if (!isAdmin && data.ownerId !== caller.uid) {
          return { status: 'forbidden' };
        }
      }
      return { status: 'ok', data };
    },
  };

  async function post(pathname: string, body: unknown, token?: string) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // ignore non-json
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  beforeAll(async () => {
    const encryptedPrivate = encryptPrivateFeatures('fnd_1', 'uid_finder', SECRET_FINDER_NOTE);

    docs.set('reports/fnd_1', {
      type: 'found',
      ownerId: 'uid_finder',
      title: 'Brushed Silver Headphones',
      category: 'Electronics',
      publicDescription: 'Over-ear silver headphones left on 2nd floor reading table.',
      visibility: 'public',
      hasPrivateDetails: true,
    });
    docs.set('reports/fnd_1/private/details', {
      ownerId: 'uid_finder',
      reportId: 'fnd_1',
      privateFeatures: encryptedPrivate,
      privateContact: 'finder@campus.edu',
    });
    docs.set('reports/lost_1', {
      type: 'lost',
      ownerId: 'uid_claimant',
      title: 'Silver ANC Headphones',
      category: 'Electronics',
      publicDescription: 'Lost silver over-ear headphones in the Main Library.',
      visibility: 'public',
      hasPrivateDetails: false,
    });
    docs.set('matches/m_1', {
      lostReportId: 'lost_1',
      foundReportId: 'fnd_1',
      lostOwnerId: 'uid_claimant',
      foundOwnerId: 'uid_finder',
      participantIds: ['uid_claimant', 'uid_finder'],
      status: 'pending',
    });
    docs.set('matches/m_wrong_type', {
      lostReportId: 'lost_1',
      foundReportId: 'lost_1',
      lostOwnerId: 'uid_claimant',
      foundOwnerId: 'uid_claimant',
      participantIds: ['uid_claimant', 'uid_finder'],
      status: 'pending',
    });

    const app = createApiApp({
      tokenVerifier,
      firestoreReader,
      disableRateLimit: true,
      generateChallenge: async (params) => {
        capturedPrepareFeatures = params.foundPrivateFeatures;
        const questions = [
          {
            id: 'q1',
            prompt: 'Describe any stickers or personal marks on the inside of the headphones.',
            focusArea: 'Interior marks',
          },
        ];
        const sealedRubric = sealVerificationRubric(params.sessionId, {
          foundTitle: params.foundTitle,
          foundPublicDescription: params.foundPublicDescription,
          privateFeatures: params.foundPrivateFeatures,
          expectedPoints: [{ questionId: 'q1', expectedFact: EXPECTED_FACT }],
          issuedAt: Date.now(),
        });
        return { questions, sealedRubric };
      },
      evaluateAnswers: async (params) => {
        if (params.isDemo) {
          return {
            overallScore: 84,
            verdict: 'sufficient',
            recommendedAction: 'Demo check passed. Finder confirms handover.',
            summary: 'Submitted details align closely with the demo record.',
            perQuestionFeedback: [{ questionId: 'q1', status: 'matched', note: 'Matches recorded mark.' }],
          };
        }
        const rubric = params.sealedRubric
          ? unsealVerificationRubric(params.sessionId, params.sealedRubric)
          : null;
        if (!rubric) {
          throw new Error('Could not unseal rubric');
        }
        const ans = params.answers[0]?.answer.toLowerCase() ?? '';
        const matched = ans.includes('cyan') && ans.includes('turtle');
        return {
          overallScore: matched ? 92 : 18,
          verdict: matched ? 'sufficient' : 'insufficient',
          recommendedAction: 'Final approval rests with the finder or campus admin.',
          summary: matched
            ? 'Submitted ownership detail matched confidential finder record.'
            : 'Submitted detail did not align with the recorded private mark.',
          perQuestionFeedback: [
            {
              questionId: 'q1',
              status: matched ? 'matched' : 'unmatched',
              note: matched ? 'Aligned with recorded interior detail.' : 'Did not match recorded interior detail.',
            },
          ],
        };
      },
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('seals privateFeatures with AES-256-GCM and allows only owner or admin to unseal', async () => {
    const unauth = await post('/api/reports/private/seal', {
      reportId: 'fnd_new',
      privateFeatures: 'Secret 4491',
    });
    expect(unauth.status).toBe(401);

    const unverified = await post(
      '/api/reports/private/seal',
      { reportId: 'fnd_new', privateFeatures: 'Secret 4491' },
      'tok-unverified',
    );
    expect(unverified.status).toBe(403);

    const sealedResp = await post(
      '/api/reports/private/seal',
      { reportId: 'fnd_new', privateFeatures: 'Secret 4491' },
      'tok-finder',
    );
    expect(sealedResp.status).toBe(200);
    expect(sealedResp.headers.get('cache-control')).toBe('no-store');
    const ciphertext = String(sealedResp.json.sealedPrivateFeatures);
    expect(isEncryptedPrivateFeatures(ciphertext)).toBe(true);
    expect(ciphertext).not.toContain('4491');

    // Authorized owner can unseal their own report
    const ownerUnseal = await post('/api/reports/private/unseal', { reportId: 'fnd_1' }, 'tok-finder');
    expect(ownerUnseal.status).toBe(200);
    expect(ownerUnseal.headers.get('cache-control')).toBe('no-store');
    expect((ownerUnseal.json.details as Record<string, unknown>).privateFeatures).toBe(SECRET_FINDER_NOTE);
    expect((ownerUnseal.json.details as Record<string, unknown>).encrypted).toBe(true);

    // Authorized admin can unseal for moderation/dispute resolution
    const adminUnseal = await post('/api/reports/private/unseal', { reportId: 'fnd_1' }, 'tok-admin');
    expect(adminUnseal.status).toBe(200);
    expect((adminUnseal.json.details as Record<string, unknown>).privateFeatures).toBe(SECRET_FINDER_NOTE);

    // Cross-user access attempts are blocked (claimant and outsider)
    const claimantUnseal = await post('/api/reports/private/unseal', { reportId: 'fnd_1' }, 'tok-claimant');
    expect(claimantUnseal.status).toBe(403);
    expect(claimantUnseal.text).not.toContain('turtle');

    const outsiderUnseal = await post('/api/reports/private/unseal', { reportId: 'fnd_1' }, 'tok-outsider');
    expect(outsiderUnseal.status).toBe(403);
    expect(outsiderUnseal.text).not.toContain('turtle');
  });

  it('blocks unauthenticated, unverified, claimant, and outsider calls to /api/ai/verification/prepare', async () => {
    const payload = { sessionId: 'vs_m_1', matchId: 'm_1', foundReportId: 'fnd_1', lostReportId: 'lost_1' };

    expect((await post('/api/ai/verification/prepare', payload)).status).toBe(401);
    expect((await post('/api/ai/verification/prepare', payload, 'tok-invalid')).status).toBe(401);
    expect((await post('/api/ai/verification/prepare', payload, 'tok-unverified')).status).toBe(403);

    // Cross-user: claimant is a match participant but NOT the found report owner
    const claimantAttempt = await post('/api/ai/verification/prepare', payload, 'tok-claimant');
    expect(claimantAttempt.status).toBe(403);

    // Cross-user: unrelated outsider
    const outsiderAttempt = await post('/api/ai/verification/prepare', payload, 'tok-outsider');
    expect(outsiderAttempt.status).toBe(403);

    // Mismatched report/match linkage
    const mismatchAttempt = await post(
      '/api/ai/verification/prepare',
      { sessionId: 'vs_m_1', matchId: 'm_1', foundReportId: 'lost_1' },
      'tok-finder',
    );
    expect(mismatchAttempt.status).toBe(403);

    // Calling prepare on a lost report (wrong type)
    const wrongTypeAttempt = await post(
      '/api/ai/verification/prepare',
      { sessionId: 'vs_wrong', matchId: 'm_wrong_type', foundReportId: 'lost_1' },
      'tok-claimant',
    );
    expect(wrongTypeAttempt.status).toBe(400);
  });

  it('completes full authorized verification flow without leaking private details or expected facts', async () => {
    // 1. Authorized finder prepares verification — server decrypts privateFeatures internally
    capturedPrepareFeatures = '';
    const prep = await post(
      '/api/ai/verification/prepare',
      {
        sessionId: 'vs_m_1',
        matchId: 'm_1',
        foundReportId: 'fnd_1',
        lostReportId: 'lost_1',
        extraPrivateFeatures: 'Faint scuff near USB-C port',
      },
      'tok-finder',
    );
    expect(prep.status).toBe(200);
    expect(prep.headers.get('cache-control')).toBe('no-store');
    expect(capturedPrepareFeatures).toContain(SECRET_FINDER_NOTE);
    expect(capturedPrepareFeatures).toContain('Faint scuff near USB-C port');

    // Confirm raw secret and expectedFact NEVER leak into HTTP response
    expect(prep.text.toLowerCase()).not.toContain('turtle');
    expect(prep.text.toLowerCase()).not.toContain('maya-anc');
    expect(prep.text.toLowerCase()).not.toContain('expectedfact');

    const sealedRubric = String(prep.json.sealedRubric);
    expect(sealedRubric.startsWith('v1.')).toBe(true);

    // Persist session as client does in Firestore
    docs.set('verificationSessions/vs_m_1', {
      matchId: 'm_1',
      lostReportId: 'lost_1',
      foundReportId: 'fnd_1',
      claimantId: 'uid_claimant',
      finderId: 'uid_finder',
      participantIds: ['uid_claimant', 'uid_finder'],
      questions: prep.json.questions,
      sealedRubric,
      attemptsUsed: 0,
      maxAttempts: 3,
      status: 'ready',
    });

    // Non-admin finder cannot re-seal an already-ready session (409)
    const resealByFinder = await post(
      '/api/ai/verification/prepare',
      { sessionId: 'vs_m_1', matchId: 'm_1', foundReportId: 'fnd_1' },
      'tok-finder',
    );
    expect(resealByFinder.status).toBe(409);

    // Admin can refresh an existing session (200)
    const refreshByAdmin = await post(
      '/api/ai/verification/prepare',
      { sessionId: 'vs_m_1', matchId: 'm_1', foundReportId: 'fnd_1' },
      'tok-admin',
    );
    expect(refreshByAdmin.status).toBe(200);

    // 2. Unauthorized users cannot evaluate answers for vs_m_1
    expect(
      (await post('/api/ai/verification/evaluate', { sessionId: 'vs_m_1', answers: [{ questionId: 'q1', answer: 'guess' }] }))
        .status,
    ).toBe(401);
    expect(
      (
        await post(
          '/api/ai/verification/evaluate',
          { sessionId: 'vs_m_1', answers: [{ questionId: 'q1', answer: 'guess' }] },
          'tok-outsider',
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          '/api/ai/verification/evaluate',
          { sessionId: 'vs_m_1', answers: [{ questionId: 'q1', answer: 'guess' }] },
          'tok-finder',
        )
      ).status,
    ).toBe(403);

    // 3. Wrong answer from claimant fails without leaking expected answer
    const wrongEval = await post(
      '/api/ai/verification/evaluate',
      {
        sessionId: 'vs_m_1',
        answers: [{ questionId: 'q1', answer: 'Maybe a red sticker on the outside' }],
      },
      'tok-claimant',
    );
    expect(wrongEval.status).toBe(200);
    expect((wrongEval.json.evaluation as Record<string, unknown>).verdict).toBe('insufficient');
    expect(wrongEval.text.toLowerCase()).not.toContain('turtle');
    expect(wrongEval.text.toLowerCase()).not.toContain('cyan');

    // 4. Correct answer from authorized claimant succeeds
    const rightEval = await post(
      '/api/ai/verification/evaluate',
      {
        sessionId: 'vs_m_1',
        answers: [{ questionId: 'q1', answer: 'Small cyan turtle sticker tucked inside the left cup' }],
      },
      'tok-claimant',
    );
    expect(rightEval.status).toBe(200);
    expect((rightEval.json.evaluation as Record<string, unknown>).verdict).toBe('sufficient');
    expect((rightEval.json.evaluation as Record<string, unknown>).overallScore).toBe(92);

    // 5. Server enforces attempt cap when attemptsUsed == maxAttempts
    docs.set('verificationSessions/vs_m_1', {
      ...docs.get('verificationSessions/vs_m_1'),
      attemptsUsed: 3,
    });
    const capped = await post(
      '/api/ai/verification/evaluate',
      {
        sessionId: 'vs_m_1',
        answers: [{ questionId: 'q1', answer: 'cyan turtle' }],
      },
      'tok-claimant',
    );
    expect(capped.status).toBe(429);
  });

  it('preserves public demo evaluation without affecting real-session protection', async () => {
    const demoEval = await post('/api/ai/verification/evaluate', {
      sessionId: 'demo-vs-headphones',
      isDemo: true,
      questions: [{ id: 'q1', prompt: 'Describe any scratch.', focusArea: 'Wear' }],
      answers: [{ questionId: 'q1', answer: 'Hairline scratch near left hinge' }],
    });
    expect(demoEval.status).toBe(200);
    expect((demoEval.json.evaluation as Record<string, unknown>).verdict).toBe('sufficient');

    // Spoofing isDemo: true on a real session is rejected with 401/403
    const spoofedDemo = await post('/api/ai/verification/evaluate', {
      sessionId: 'vs_m_1',
      isDemo: true,
      questions: [{ id: 'q1', prompt: 'Describe any scratch.', focusArea: 'Wear' }],
      answers: [{ questionId: 'q1', answer: 'guess' }],
    });
    expect(spoofedDemo.status).toBe(401);
  });
});
