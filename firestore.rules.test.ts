import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rules = fs.readFileSync(rulesPath, 'utf8');

function extractMatchBlock(header: string): string {
  const start = rules.indexOf(header);
  if (start === -1) return '';
  let depth = 0;
  let began = false;
  for (let i = start + header.length; i < rules.length; i++) {
    const ch = rules[i];
    if (ch === '{') {
      depth++;
      began = true;
    } else if (ch === '}') {
      depth--;
      if (began && depth === 0) {
        return rules.slice(start, i + 1);
      }
    }
  }
  return '';
}

describe('firestore.rules security invariants (Dirty Dozen coverage)', () => {
  it('1. Enforces a global default-deny fallback block', () => {
    expect(rules).toMatch(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  it('2. Never allows unguarded public writes or unauthenticated read-all', () => {
    expect(rules).not.toMatch(/allow\s+(write|create|update|delete)\s*:\s*if\s+true\s*;/);
    expect(rules).not.toMatch(/allow\s+list\s*:\s*if\s+true\s*;/);
    expect(rules).not.toMatch(/allow\s+read\s*:\s*if\s+true\s*;/);
  });

  it('3. Requires verified email (email_verified == true) for privileged writes and admin access', () => {
    expect(rules).toContain('request.auth.token.email_verified == true');
    const adminFn = extractMatchBlock('function isBootstrappedAdmin()');
    expect(adminFn).toContain('isVerifiedUser()');
    const reportsBlock = extractMatchBlock('match /reports/{reportId}');
    expect(reportsBlock).toMatch(/allow create:\s*if isVerifiedUser\(\)/);
  });

  it('4. Prevents self-escalation to admin role on users collection create and update', () => {
    const usersBlock = extractMatchBlock('match /users/{userId}');
    expect(usersBlock).toContain("incoming().role == 'user'");
    expect(usersBlock).toContain('isBootstrappedAdmin()');
    expect(usersBlock).toContain('incoming().role == existing().role');
    expect(usersBlock).toContain('allow list: if isAdmin();');
  });

  it('5. Isolates user PII so only owners and admins can read user profiles', () => {
    const usersBlock = extractMatchBlock('match /users/{userId}');
    expect(usersBlock).toContain('allow get: if isValidId(userId) && (isOwner(userId) || isAdmin());');
    expect(usersBlock).toContain('allow list: if isAdmin();');
  });

  it('6. Enforces strict Master Gate isolation and encrypted enc:v1.* format on reports/{reportId}/private/{detailId}', () => {
    const privateBlock = extractMatchBlock('match /private/{detailId}');
    expect(privateBlock).toContain('allow list: if false;');
    expect(privateBlock).toContain("detailId == 'details'");
    expect(privateBlock).toContain(
      'get(/databases/$(database)/documents/reports/$(reportId)).data.ownerId == request.auth.uid',
    );
    expect(privateBlock).toContain('isEncryptedOrEmptyPrivateFeatures(incoming().privateFeatures)');
    expect(rules).toContain("val.matches('^enc:v1\\\\.[A-Za-z0-9_\\\\-]+\\\\.[A-Za-z0-9_\\\\-]+\\\\.[A-Za-z0-9_\\\\-]+$')");
  });

  it('7. Prevents forged IDs, path characters, and demo-data spoofing', () => {
    expect(rules).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    const reportsBlock = extractMatchBlock('match /reports/{reportId}');
    expect(reportsBlock).toContain('incoming().isDemo == false');
    expect(reportsBlock).toContain('incoming().isDemo == existing().isDemo');
  });

  it('8. Uses server request.time for createdAt and updatedAt timestamps', () => {
    const timeMatches = rules.match(/== request\.time/g) ?? [];
    expect(timeMatches.length).toBeGreaterThanOrEqual(12);
    expect(rules).toContain('incoming().createdAt == existing().createdAt');
  });

  it('9. Enforces field allowlists (hasOnly) across all entity validation blueprints', () => {
    const blueprints = [
      'function isValidUserProfile(',
      'function isValidAdminRecord(',
      'function isValidReport(',
      'function isValidPrivateDetails(',
      'function isValidMatch(',
      'function isValidVerificationSession(',
      'function isValidVerificationAttempt(',
      'function isValidRecoveryCase(',
      'function isValidRecoveryMessage(',
      'function isValidNotification(',
      'function isValidAdminAction(',
    ];
    for (const bp of blueprints) {
      const block = extractMatchBlock(bp);
      expect(block, `${bp} should declare keys().hasOnly`).toContain('.keys().hasOnly([');
    }
  });

  it('10. Enforces strict verification attempt cap (max 3, monotonic +1) and seals rubric against claimant tampering', () => {
    const vsBlock = extractMatchBlock('match /verificationSessions/{sessionId}');
    expect(vsBlock).toContain('incoming().attemptsUsed == 0');
    expect(vsBlock).toContain('incoming().maxAttempts == 3');
    expect(vsBlock).toContain('existing().attemptsUsed < existing().maxAttempts');
    expect(vsBlock).toContain('incoming().attemptsUsed == existing().attemptsUsed + 1');
    expect(vsBlock).toContain('incoming().sealedRubric == existing().sealedRubric');
    expect(vsBlock).toContain('incoming().questions == existing().questions');
  });

  it('11. Locks terminal recovery state and prevents unilateral partner consent/handover forgery', () => {
    const rcBlock = extractMatchBlock('match /recoveryCases/{caseId}');
    expect(rcBlock).toContain("existing().currentStep != 'recovery_completed'");
    expect(rcBlock).toContain('incoming().finderContactConsent == existing().finderContactConsent');
    expect(rcBlock).toContain(
      'incoming().finderConfirmedHandover == existing().finderConfirmedHandover',
    );
    expect(rcBlock).toContain(
      'incoming().claimantContactConsent == existing().claimantContactConsent',
    );
    expect(rcBlock).toContain(
      'incoming().claimantConfirmedHandover == existing().claimantConfirmedHandover',
    );
  });

  it('12. Keeps audit logs, attempts, and recovery messages immutable and notifications recipient-scoped', () => {
    const auditBlock = extractMatchBlock('match /adminActions/{actionId}');
    expect(auditBlock).toContain('allow get: if isValidId(actionId) && isAdmin();');
    expect(auditBlock).toContain('allow update, delete: if false;');

    const attemptsBlock = extractMatchBlock('match /attempts/{attemptId}');
    expect(attemptsBlock).toContain('allow update, delete: if false;');

    const messagesBlock = extractMatchBlock('match /messages/{messageId}');
    expect(messagesBlock).toContain('allow update, delete: if false;');

    const notifBlock = extractMatchBlock('match /notifications/{notificationId}');
    expect(notifBlock).toContain('existing().recipientId == request.auth.uid || isAdmin()');
    expect(notifBlock).toContain("affectedKeys().hasOnly(['read', 'updatedAt'])");
  });
});
