import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decryptPrivateFeatures,
  detectImageMime,
  encryptPrivateFeatures,
  isEncryptedPrivateFeatures,
  resolveConfinedPath,
  sealVerificationRubric,
  unsealVerificationRubric,
} from '../server/security.ts';
import { runNotificationAgent } from '../server/agents/coordinatorAgents.ts';

describe('privateFeatures AES-256-GCM application-level encryption', () => {
  const secretNote = 'Engraved serial tail 9X42 and tiny gold star sticker under battery lid.';

  it('encrypts with enc:v1 prefix, hides plaintext, uses fresh random IVs, and round-trips', () => {
    const first = encryptPrivateFeatures('fnd_101', 'uid_finder', secretNote);
    const second = encryptPrivateFeatures('fnd_101', 'uid_finder', secretNote);

    expect(isEncryptedPrivateFeatures(first)).toBe(true);
    expect(first).not.toBe(second); // fresh 12-byte random IV every call
    expect(first.toLowerCase()).not.toContain('9x42');
    expect(first.toLowerCase()).not.toContain('sticker');

    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', first)).toBe(secretNote);
    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', second)).toBe(secretNote);
    expect(encryptPrivateFeatures('fnd_101', 'uid_finder', '   ')).toBe('');
    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', '')).toBe('');
  });

  it('rejects cross-report and cross-owner replay attempts via AAD binding', () => {
    const sealed = encryptPrivateFeatures('fnd_101', 'uid_finder', secretNote);
    expect(decryptPrivateFeatures('fnd_999', 'uid_finder', sealed)).toBeNull();
    expect(decryptPrivateFeatures('fnd_101', 'uid_attacker', sealed)).toBeNull();
  });

  it('rejects tampered ciphertext, tampered auth tags, and plaintext strings', () => {
    const sealed = encryptPrivateFeatures('fnd_101', 'uid_finder', secretNote);
    const body = sealed.slice('enc:v1.'.length).split('.');
    const badTag = body[1].slice(0, -2) + (body[1].endsWith('AA') ? 'BB' : 'AA');
    const badCipher = body[2].slice(0, -2) + (body[2].endsWith('AA') ? 'BB' : 'AA');

    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', `enc:v1.${body[0]}.${badTag}.${body[2]}`)).toBeNull();
    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', `enc:v1.${body[0]}.${body[1]}.${badCipher}`)).toBeNull();
    expect(decryptPrivateFeatures('fnd_101', 'uid_finder', secretNote)).toBeNull();
    expect(isEncryptedPrivateFeatures(secretNote)).toBe(false);
  });

  it('keeps privateFeatures and verification rubric keys domain-separated', () => {
    const payload = {
      foundTitle: 'Item',
      foundPublicDescription: 'Desc',
      privateFeatures: secretNote,
      expectedPoints: [{ questionId: 'q1', expectedFact: '9X42' }],
      issuedAt: 1730000000000,
    };
    const sealedPrivate = encryptPrivateFeatures('same_id', 'uid_finder', JSON.stringify(payload));
    const asRubricToken = `v1.${sealedPrivate.slice('enc:v1.'.length)}`;
    // Even if someone strips "enc:" and replays a privateFeatures blob into rubric unsealing,
    // HKDF domain separation + AAD mismatch rejects it.
    expect(unsealVerificationRubric('report:same_id:owner:uid_finder', asRubricToken)).toBeNull();
  });
});

describe('verification rubric AES-256-GCM sealing', () => {
  const samplePayload = {
    foundTitle: 'Silver Over-Ear Headphones',
    foundPublicDescription: 'Found on quiet study desk near window.',
    privateFeatures: 'Tiny teal frog sticker inside left ear cup.',
    expectedPoints: [
      { questionId: 'q1', expectedFact: 'Teal frog sticker inside the left ear cup' },
    ],
    issuedAt: 1730000000000,
  };

  it('round-trips a sealed verification rubric for the matching sessionId', () => {
    const sealed = sealVerificationRubric('session-abc-123', samplePayload);
    expect(sealed.startsWith('v1.')).toBe(true);
    // Secret must never appear in plaintext inside sealed token
    expect(sealed.toLowerCase()).not.toContain('frog');
    expect(sealed.toLowerCase()).not.toContain('teal');

    const unsealed = unsealVerificationRubric('session-abc-123', sealed);
    expect(unsealed).toEqual(samplePayload);
  });

  it('rejects cross-session replay via AAD binding', () => {
    const sealed = sealVerificationRubric('session-abc-123', samplePayload);
    expect(unsealVerificationRubric('session-other-999', sealed)).toBeNull();
  });

  it('rejects tampered ciphertext, tag, and malformed prefixes', () => {
    const sealed = sealVerificationRubric('session-abc-123', samplePayload);
    const parts = sealed.split('.');
    const flipped =
      parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(
      unsealVerificationRubric('session-abc-123', `${parts[0]}.${parts[1]}.${parts[2]}.${flipped}`),
    ).toBeNull();

    expect(unsealVerificationRubric('session-abc-123', 'v2.abc.def.ghi')).toBeNull();
    expect(unsealVerificationRubric('session-abc-123', 'corrupt')).toBeNull();
  });
});

describe('image upload magic-byte detection', () => {
  it('identifies valid JPEG, PNG, and WebP buffers', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    expect(detectImageMime(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    expect(detectImageMime(png)).toEqual({ mime: 'image/png', ext: 'png' });

    const webp = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'ascii');
    expect(detectImageMime(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
  });

  it('rejects SVG, HTML, executables, and truncated buffers', () => {
    expect(detectImageMime(Buffer.from('<svg onload=alert(1)></svg>', 'utf8'))).toBeNull();
    expect(detectImageMime(Buffer.from('<html><body>xss</body></html>', 'utf8'))).toBeNull();
    expect(detectImageMime(Buffer.from('#!/bin/bash\nrm -rf /', 'utf8'))).toBeNull();
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe('upload path confinement', () => {
  const base = '/tmp/findr-uploads-test';

  it('allows normal flat filenames within the upload directory', () => {
    const resolved = resolveConfinedPath(base, '1730000_item.jpg');
    expect(resolved).toBe(path.resolve(base, '1730000_item.jpg'));
  });

  it('blocks directory traversal and prefix-collision paths', () => {
    expect(resolveConfinedPath(base, '../.env')).toBeNull();
    expect(resolveConfinedPath(base, '../../etc/passwd')).toBeNull();
    expect(resolveConfinedPath(base, '../findr-uploads-test-evil/shell.js')).toBeNull();
    expect(resolveConfinedPath(base, '')).toBeNull();
  });
});

describe('Notification Agent routing', () => {
  const baseParams = {
    actorId: 'user-lost',
    lostOwnerId: 'user-lost',
    foundOwnerId: 'user-found',
    itemTitle: 'Olive Canvas Backpack',
    entityId: 'entity-42',
  };

  it('routes match_created to both parties and avoids duplicate when owner matches', () => {
    const both = runNotificationAgent({ ...baseParams, event: 'match_created', score: 88.4 });
    expect(both).toHaveLength(2);
    expect(both.map((n) => n.recipientId)).toEqual(['user-lost', 'user-found']);
    expect(both[0].body).toContain('88%');

    const single = runNotificationAgent({
      ...baseParams,
      event: 'match_created',
      foundOwnerId: 'user-lost',
    });
    expect(single).toHaveLength(1);
  });

  it('routes claim, verification, handover, and recovery events to the correct counterparty', () => {
    expect(runNotificationAgent({ ...baseParams, event: 'claim_submitted' })[0].recipientId).toBe(
      'user-found',
    );
    expect(
      runNotificationAgent({ ...baseParams, event: 'verification_ready' })[0].recipientId,
    ).toBe('user-lost');

    const submitted = runNotificationAgent({
      ...baseParams,
      event: 'verification_submitted',
      score: 82,
    });
    expect(submitted[0].recipientId).toBe('user-found');
    expect(submitted[0].body).toContain('82%');

    expect(
      runNotificationAgent({ ...baseParams, event: 'verification_approved' })[0].type,
    ).toBe('verification_passed');
    expect(
      runNotificationAgent({ ...baseParams, event: 'verification_rejected' })[0].recipientId,
    ).toBe('user-lost');

    const scheduledByClaimant = runNotificationAgent({
      ...baseParams,
      event: 'handover_scheduled',
      actorId: 'user-lost',
      location: 'Campus Safety Desk',
    });
    expect(scheduledByClaimant[0].recipientId).toBe('user-found');
    expect(scheduledByClaimant[0].body).toContain('Campus Safety Desk');

    const scheduledByFinder = runNotificationAgent({
      ...baseParams,
      event: 'handover_scheduled',
      actorId: 'user-found',
    });
    expect(scheduledByFinder[0].recipientId).toBe('user-lost');

    const recovered = runNotificationAgent({ ...baseParams, event: 'item_recovered' });
    expect(recovered).toHaveLength(2);
    expect(recovered.every((n) => n.type === 'item_recovered')).toBe(true);
  });
});
