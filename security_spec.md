# findr. Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is rejected for read and write.
2. **Verified Identity**: All authenticated writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **PII & Secret Isolation**:
   - `users/{userId}` holds email/phone/role and is readable ONLY by `userId` or a verified Admin.
   - `reports/{reportId}` contains ZERO personal contact details or private ownership secrets.
   - `reports/{reportId}/private/{detailId}` is readable ONLY by the parent report's `ownerId` or a verified Admin.
4. **No Self-Assigned Roles**: Regular users can only create `users/{uid}` with `role == 'user'`, and cannot modify `role` on update. `admins/{uid}` can only be written by an existing verified Admin.
5. **Participant-Scoped Workflows**: `matches`, `verificationSessions`, and `recoveryCases` are readable and actionable ONLY by users in `participantIds` (size == 2) or verified Admins.
6. **Subcollection Master Gate**: `reports/{id}/private/{d}`, `verificationSessions/{id}/attempts/{a}`, and `recoveryCases/{id}/messages/{m}` all verify parent document ownership/participation via `get()`.
7. **Attempt Cap & Immutability**: `verificationSessions` enforce `attemptsUsed <= maxAttempts` (max 3). `attempts`, `messages`, and `adminActions` are immutable once written.
8. **Terminal State Locking**: Once a `report` is `'recovered'`, a `match` is `'recovered'`, a `verificationSession` is `'approved'` or `'rejected'`, or a `recoveryCase` is `'recovery_completed'`, non-admin users cannot mutate them further.
9. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create and update; `createdAt` and `ownerId` are immutable on update.
10. **Strict Keys & Sizing**: Every create enforces `hasAll` + `hasOnly`; every update starts with `isValid[Entity](incoming())` and uses `affectedKeys().hasOnly(...)`; every string checks `.size()`; every document ID checks `isValidId()`.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Adversarial Payload / Action | Expected Result |
|---|---|---|---|---|
| 1 | Self-assigned Admin Role | `/users/attackerUid` (create) | `{ uid: "attackerUid", role: "admin", ... }` | `PERMISSION_DENIED` |
| 2 | Role Escalation via Shadow Update | `/users/attackerUid` (update) | `{ role: "admin", isAdmin: true, updatedAt: SERVER_TIME }` | `PERMISSION_DENIED` |
| 3 | Unverified Email Admin Spoof | `/adminActions/a1` (create) | Token `{ email: "manidharr07@gmail.com", email_verified: false }` | `PERMISSION_DENIED` |
| 4 | PII Blanket Read | `/users/victimUid` (get) | Signed in as `attackerUid` (non-admin) | `PERMISSION_DENIED` |
| 5 | Private Distinguishing Details Leak | `/reports/r1/private/details` (get) | Signed in as claimant (not report owner) | `PERMISSION_DENIED` |
| 6 | Identity Spoofing on Report Create | `/reports/r2` (create) | `{ ownerId: "victimUid", title: "Wallet", ... }` signed in as `attackerUid` | `PERMISSION_DENIED` |
| 7 | Shadow / Ghost Field Injection | `/reports/r3` (create) | Valid report + `{ isVerified: true, boostScore: 999 }` | `PERMISSION_DENIED` |
| 8 | Document ID Poisoning | `/reports/<200-char-junk>` (create) | Valid report body with oversized/invalid characters in `{reportId}` | `PERMISSION_DENIED` |
| 9 | Backdated Client Timestamp | `/reports/r4` (create) | `{ createdAt: Timestamp(2020-01-01), ... }` | `PERMISSION_DENIED` |
| 10 | Verification Attempt Limit Bypass | `/verificationSessions/vs1` (update) | `{ attemptsUsed: 0, status: "approved", updatedAt: SERVER_TIME }` by claimant | `PERMISSION_DENIED` |
| 11 | Terminal State Mutation | `/recoveryCases/rc1` (update) | Existing `currentStep == "recovery_completed"`, participant attempts revert to `"claim_submitted"` | `PERMISSION_DENIED` |
| 12 | Unbounded List / Non-Participant Scrape | `/notifications` (list) | `getDocs(collection(db, "notifications"))` without `where("recipientId", "==", uid)` | `PERMISSION_DENIED` |
