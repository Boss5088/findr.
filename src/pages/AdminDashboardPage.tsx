import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  ConfirmDialog,
  EmptyState,
  confidenceTone,
  formatRelativeTimestamp,
  formatShortDate,
  matchStatusLabel,
  reportStatusLabel,
  verificationStatusLabel,
} from '../components/ui/Primitives.tsx';
import {
  adminModerateReport,
  adminSetUserRole,
  fetchAdminOverview,
  logAdminAction,
  reviewVerificationSession,
  updateMatchStatus,
  updateRecoveryCase,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import type {
  AdminAction,
  ItemReport,
  PotentialMatch,
  RecoveryCase,
  UserProfile,
  VerificationSession,
} from '../shared/types.ts';

type AdminTab = 'reports' | 'verifications' | 'matches' | 'users' | 'audit';

export function AdminDashboardPage() {
  const { user, isAdmin } = useAuth();
  const { notify } = useToast();

  const [tab, setTab] = useState<AdminTab>('reports');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [reports, setReports] = useState<ItemReport[]>([]);
  const [matches, setMatches] = useState<PotentialMatch[]>([]);
  const [verifications, setVerifications] = useState<VerificationSession[]>([]);
  const [cases, setCases] = useState<RecoveryCase[]>([]);
  const [actions, setActions] = useState<AdminAction[]>([]);
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
    run: () => Promise<void>;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await fetchAdminOverview();
      setUsers(data.users);
      setReports(data.reports);
      setMatches(data.matches);
      setVerifications(data.verifications);
      setCases(data.recoveryCases);
      setActions(data.actions);
    } catch (err) {
      notify('error', 'Admin load failed', parseFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-700" aria-hidden="true" />
        <h1 className="mt-3 text-xl font-bold text-[#303A33]">Admin access required</h1>
        <p className="mt-2 text-sm text-[#5A665E]">
          This moderation console is restricted via Firestore role-based access control to verified campus administrators.
        </p>
      </div>
    );
  }

  const lostCount = reports.filter((r) => r.type === 'lost').length;
  const foundCount = reports.filter((r) => r.type === 'found').length;
  const flaggedCount = reports.filter((r) => r.flagged).length;
  const pendingVerifs = verifications.filter((v) =>
    ['awaiting_finder', 'ready', 'passed_ai', 'manual_review'].includes(v.status),
  ).length;
  const recoveredCount =
    cases.filter((c) => c.currentStep === 'recovery_completed').length ||
    reports.filter((r) => r.status === 'recovered').length;

  const displayedReports = flaggedOnly ? reports.filter((r) => r.flagged) : reports;

  const executeConfirmed = async () => {
    if (!pendingConfirm) return;
    setBusy(true);
    try {
      await pendingConfirm.run();
      await loadData();
      setPendingConfirm(null);
    } catch (err) {
      notify('error', 'Moderation action failed', parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            Role-based access control · Immutable audit logging
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Admin moderation dashboard
          </h1>
          <p className="mt-1.5 text-sm text-[#5A665E]">
            Review flagged listings, resolve disputed ownership verifications, manage user roles, and inspect recovery outcomes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2 text-xs font-medium text-[#303A33] hover:bg-[#F8FAF7] self-start sm:self-auto whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh data</span>
        </button>
      </div>

      {/* 6 KPI overview counters */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total users', value: users.length },
          { label: 'Lost reports', value: lostCount },
          { label: 'Found reports', value: foundCount },
          { label: 'AI matches', value: matches.length },
          { label: 'Pending verifications', value: pendingVerifs, warn: pendingVerifs > 0 },
          { label: 'Recoveries', value: recoveredCount, good: recoveredCount > 0 },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-[#E3EAE4] bg-white p-4">
            <p className="text-xs text-[#5A665E]">{k.label}</p>
            <p
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                k.good ? 'text-[#285943]' : k.warn ? 'text-amber-800' : 'text-[#303A33]'
              }`}
            >
              {loading ? '—' : k.value}
            </p>
          </div>
        ))}
      </section>

      {/* Section tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[#E3EAE4] pb-3">
        {(
          [
            { key: 'reports', label: `Reports (${reports.length}${flaggedCount ? ` · ${flaggedCount} flagged` : ''})` },
            { key: 'verifications', label: `Verifications (${verifications.length})` },
            { key: 'matches', label: `Matches (${matches.length})` },
            { key: 'users', label: `Users (${users.length})` },
            { key: 'audit', label: `Audit log (${actions.length})` },
          ] as Array<{ key: AdminTab; label: string }>
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === t.key
                ? 'bg-[#285943] text-white'
                : 'text-[#5A665E] hover:bg-[#F8FAF7] hover:text-[#303A33]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* REPORTS MODERATION */}
      {tab === 'reports' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#5A665E]">
              {flaggedCount} flagged {flaggedCount === 1 ? 'report' : 'reports'} requiring attention
            </p>
            <button
              type="button"
              onClick={() => setFlaggedOnly((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                flaggedOnly
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : 'border-[#CFDAD1] bg-white text-[#303A33]'
              }`}
            >
              {flaggedOnly ? 'Showing flagged only' : 'Filter flagged only'}
            </button>
          </div>

          {displayedReports.length === 0 ? (
            <EmptyState
              title={flaggedOnly ? 'No flagged reports' : 'No live reports yet'}
              description={
                flaggedOnly
                  ? 'All community listings are currently clear.'
                  : 'Submitted campus lost and found reports will appear here for moderation.'
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E3EAE4] bg-white">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="border-b border-[#E3EAE4] bg-[#F8FAF7] text-[#5A665E]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Type / Category</th>
                    <th className="px-4 py-3 font-medium">Reporter</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Moderation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2EE]">
                  {displayedReports.map((r) => {
                    const st = reportStatusLabel(r.status);
                    return (
                      <tr key={r.id} className="hover:bg-[#F8FAF7]">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#303A33]">{r.title}</p>
                          <p className="text-[11px] text-[#5A665E]">{r.location}</p>
                          {r.flagged && r.flagReason ? (
                            <p className="mt-0.5 text-[11px] text-red-700">Flag: {r.flagReason}</p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-[#303A33]">
                          <span className="capitalize font-medium">{r.type}</span> · {r.category}
                        </td>
                        <td className="px-4 py-3 text-[#5A665E]">{r.ownerName}</td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#5A665E]">
                          {formatShortDate(r.eventDate)}
                        </td>
                        <td className={`px-4 py-3 ${st.tone}`}>{st.text}</td>
                        <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                          {r.flagged ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  title: 'Restore flagged report?',
                                  description: `Unflag "${r.title}" and return it to public Explore listings.`,
                                  confirmLabel: 'Restore report',
                                  run: async () => {
                                    await adminModerateReport(r.id, 'unflag', 'Cleared by admin review');
                                    notify('success', 'Report restored');
                                  },
                                })
                              }
                              className="font-medium text-[#285943] hover:underline"
                            >
                              Unflag
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  title: 'Flag and hide report?',
                                  description: `Hide "${r.title}" from public browsing pending further review.`,
                                  confirmLabel: 'Flag report',
                                  run: async () => {
                                    await adminModerateReport(r.id, 'flag', 'Hidden by campus admin');
                                    notify('info', 'Report flagged');
                                  },
                                })
                              }
                              className="font-medium text-amber-800 hover:underline"
                            >
                              Flag
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: 'Remove report permanently?',
                                description: `Delete "${r.title}" and its private details subcollection. This action is logged.`,
                                confirmLabel: 'Remove',
                                destructive: true,
                                run: async () => {
                                  await adminModerateReport(r.id, 'remove', 'Removed by campus admin');
                                  notify('success', 'Report removed');
                                },
                              })
                            }
                            className="font-medium text-red-700 hover:underline"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* VERIFICATIONS QUEUE */}
      {tab === 'verifications' ? (
        verifications.length === 0 ? (
          <EmptyState
            title="No verification sessions yet"
            description="Ownership verification attempts and disputed claims appear here for manual review."
          />
        ) : (
          <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white">
            {verifications.map((v) => {
              const st = verificationStatusLabel(v.status);
              return (
                <div
                  key={v.id}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between text-xs"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#303A33]">{v.itemTitle}</p>
                    <p className="mt-0.5 text-[#5A665E]">
                      <span className={st.tone}>{st.text}</span> · Attempts:{' '}
                      <span className="font-mono tabular-nums">
                        {v.attemptsUsed}/{v.maxAttempts}
                      </span>
                      {v.latestEvaluation ? (
                        <>
                          {' '}· AI score:{' '}
                          <span className="font-mono font-semibold text-[#285943] tabular-nums">
                            {v.latestEvaluation.overallScore}%
                          </span>
                        </>
                      ) : null}
                    </p>
                    {v.latestEvaluation?.summary ? (
                      <p className="mt-1 max-w-2xl text-[#5A665E]">{v.latestEvaluation.summary}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {v.status !== 'approved' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Admin approve verification?',
                            description: `Approve ownership claim for "${v.itemTitle}" and unlock recovery coordination.`,
                            confirmLabel: 'Approve',
                            run: async () => {
                              await reviewVerificationSession(v.id, 'approved', 'Approved via admin console');
                              await updateMatchStatus(v.matchId, 'verified');
                              await updateRecoveryCase(`rc_${v.matchId}`.slice(0, 120), {
                                currentStep: 'recovery_coordination',
                              }).catch(() => undefined);
                              await logAdminAction({
                                actionType: 'approve_verification',
                                targetType: 'verification',
                                targetId: v.id,
                                notes: `Approved ownership claim for ${v.itemTitle}`,
                              });
                              notify('success', 'Verification approved');
                            },
                          })
                        }
                        className="rounded-md bg-[#285943] px-3 py-1.5 font-medium text-white hover:bg-[#1f4634]"
                      >
                        Approve
                      </button>
                    ) : null}
                    {v.status !== 'rejected' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Admin reject verification?',
                            description: `Reject ownership claim for "${v.itemTitle}".`,
                            confirmLabel: 'Reject',
                            destructive: true,
                            run: async () => {
                              await reviewVerificationSession(v.id, 'rejected', 'Rejected via admin console');
                              await updateMatchStatus(v.matchId, 'rejected');
                              await logAdminAction({
                                actionType: 'reject_verification',
                                targetType: 'verification',
                                targetId: v.id,
                                notes: `Rejected ownership claim for ${v.itemTitle}`,
                              });
                              notify('info', 'Verification rejected');
                            },
                          })
                        }
                        className="rounded-md border border-red-200 px-3 py-1.5 font-medium text-red-700 hover:bg-red-50"
                      >
                        Reject
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {/* MANUAL MATCH REVIEW */}
      {tab === 'matches' ? (
        matches.length === 0 ? (
          <EmptyState
            title="No AI matches recorded yet"
            description="When lost and found reports are compared by Gemini, candidate pairs will show here for manual oversight."
          />
        ) : (
          <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white text-xs">
            {matches.map((m) => {
              const st = matchStatusLabel(m.status);
              return (
                <div
                  key={m.id}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#303A33]">
                      {m.lostTitle || m.lostReportId} ↔ {m.foundTitle || m.foundReportId}
                    </p>
                    <p className="mt-0.5 text-[#5A665E]">
                      <span className={`font-mono font-semibold tabular-nums ${confidenceTone(m.confidenceLabel)}`}>
                        {m.overallScore}% ({m.confidenceLabel})
                      </span>
                      {' · '}
                      <span className={st.tone}>{st.text}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {m.status === 'rejected' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Reopen dismissed match?',
                            description: 'Restore this pair to pending review status.',
                            confirmLabel: 'Reopen',
                            run: async () => {
                              await updateMatchStatus(m.id, 'pending');
                              await logAdminAction({
                                actionType: 'approve_match',
                                targetType: 'match',
                                targetId: m.id,
                                notes: 'Reopened dismissed match',
                              });
                              notify('success', 'Match reopened');
                            },
                          })
                        }
                        className="rounded-md border border-[#CFDAD1] px-3 py-1.5 font-medium text-[#285943]"
                      >
                        Reopen
                      </button>
                    ) : m.status !== 'recovered' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Dismiss match pair?',
                            description: 'Mark this AI candidate pair as dismissed.',
                            confirmLabel: 'Dismiss',
                            destructive: true,
                            run: async () => {
                              await updateMatchStatus(m.id, 'rejected');
                              await logAdminAction({
                                actionType: 'reject_match',
                                targetType: 'match',
                                targetId: m.id,
                                notes: 'Dismissed via manual review',
                              });
                              notify('info', 'Match dismissed');
                            },
                          })
                        }
                        className="rounded-md border border-red-200 px-3 py-1.5 font-medium text-red-700"
                      >
                        Dismiss
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {/* USERS & RBAC */}
      {tab === 'users' ? (
        <div className="overflow-x-auto rounded-xl border border-[#E3EAE4] bg-white">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-[#E3EAE4] bg-[#F8FAF7] text-[#5A665E]">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Campus</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 text-right font-medium">Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF2EE]">
              {users.map((u) => {
                const isSelf = u.uid === user?.uid;
                return (
                  <tr key={u.uid}>
                    <td className="px-4 py-3 font-semibold text-[#303A33]">{u.displayName}</td>
                    <td className="px-4 py-3 text-[#5A665E]">{u.email}</td>
                    <td className="px-4 py-3 text-[#5A665E]">{u.campus || '—'}</td>
                    <td className={`px-4 py-3 font-medium ${u.role === 'admin' ? 'text-[#285943]' : 'text-[#303A33]'}`}>
                      {u.role === 'admin' ? 'Admin' : 'Member'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {isSelf ? (
                        <span className="text-[#8E9B92]">Current user</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingConfirm({
                              title: u.role === 'admin' ? 'Revoke admin role?' : 'Grant admin role?',
                              description: `Change role for ${u.email} to ${u.role === 'admin' ? 'member' : 'admin'}.`,
                              confirmLabel: u.role === 'admin' ? 'Revoke admin' : 'Make admin',
                              destructive: u.role === 'admin',
                              run: async () => {
                                await adminSetUserRole(u, u.role === 'admin' ? 'user' : 'admin');
                                notify('success', 'Role updated');
                              },
                            })
                          }
                          className="font-medium text-[#285943] hover:underline"
                        >
                          {u.role === 'admin' ? 'Demote to member' : 'Promote to admin'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* AUDIT LOG */}
      {tab === 'audit' ? (
        actions.length === 0 ? (
          <EmptyState
            title="No admin actions logged yet"
            description="Every moderation, verification override, and role update is recorded immutably here."
          />
        ) : (
          <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white text-xs">
            {actions.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <span className="font-semibold text-[#303A33] capitalize">
                    {a.actionType.replace(/_/g, ' ')}
                  </span>
                  <span className="mx-2 text-[#B8C4BC]">·</span>
                  <span className="text-[#5A665E]">{a.notes}</span>
                </div>
                <div className="font-mono text-[11px] text-[#8E9B92] tabular-nums">
                  {a.adminEmail} · {formatRelativeTimestamp(a.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        destructive={pendingConfirm?.destructive}
        busy={busy}
        onConfirm={executeConfirmed}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
