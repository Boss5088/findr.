import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  ConfirmDialog,
  EmptyState,
  formatRelativeTimestamp,
  verificationStatusLabel,
} from '../components/ui/Primitives.tsx';
import {
  DEMO_PERSONA_SAMPLES,
  DEMO_VERIFICATION_SESSIONS,
} from '../lib/demoData.ts';
import {
  evaluateVerificationWithAI,
  planNotificationsWithAgent,
  prepareVerificationWithAI,
} from '../lib/api.ts';
import {
  createNotifications,
  fetchReportById,
  fetchUserVerificationSessions,
  fetchVerificationAttempts,
  recordVerificationAttempt,
  reviewVerificationSession,
  sealVerificationSessionByFinder,
  updateMatchStatus,
  updateRecoveryCase,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import type {
  AppView,
  VerificationAttempt,
  VerificationEvaluation,
  VerificationSession,
} from '../shared/types.ts';

interface VerificationPageProps {
  initialSessionId?: string | null;
  initialDemo?: boolean;
  onNavigate: (view: AppView) => void;
  onOpenRecovery: (caseId: string) => void;
}

export function VerificationPage({
  initialSessionId,
  initialDemo,
  onNavigate,
  onOpenRecovery,
}: VerificationPageProps) {
  const { user, isAdmin } = useAuth();
  const { notify } = useToast();

  const [dataset, setDataset] = useState<'live' | 'demo'>(
    initialDemo || !user ? 'demo' : 'live',
  );
  const [liveSessions, setLiveSessions] = useState<VerificationSession[]>([]);
  const [demoSessions, setDemoSessions] = useState<VerificationSession[]>(() =>
    DEMO_VERIFICATION_SESSIONS.map((s) => ({ ...s })),
  );
  const [selectedId, setSelectedId] = useState<string>(
    initialSessionId || DEMO_VERIFICATION_SESSIONS[0].id,
  );
  const [attempts, setAttempts] = useState<VerificationAttempt[]>([]);
  const [loading, setLoading] = useState(Boolean(user));

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [finderExtraSecret, setFinderExtraSecret] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDecision, setConfirmDecision] = useState<'approved' | 'rejected' | null>(null);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setLiveSessions([]);
      setDataset('demo');
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const list = await fetchUserVerificationSessions(uid!);
        if (!active) return;
        setLiveSessions(list);
        if (!initialDemo && list.length > 0) {
          setDataset('live');
          if (initialSessionId && list.some((s) => s.id === initialSessionId)) {
            setSelectedId(initialSessionId);
          } else {
            setSelectedId(list[0].id);
          }
        } else {
          setDataset('demo');
          setSelectedId(
            initialSessionId && DEMO_VERIFICATION_SESSIONS.some((s) => s.id === initialSessionId)
              ? initialSessionId
              : DEMO_VERIFICATION_SESSIONS[0].id,
          );
        }
      } catch (err) {
        if (!active) return;
        notify('error', 'Could not load verification sessions', parseFriendlyError(err));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user?.uid, initialSessionId, initialDemo, notify]);

  const activeList = dataset === 'live' ? liveSessions : demoSessions;
  const activeSession = activeList.find((s) => s.id === selectedId) || activeList[0] || null;

  useEffect(() => {
    setAnswers({});
    setErrorMsg('');
    setReviewerNotes(activeSession?.reviewerNotes || '');
    if (!activeSession || activeSession.isDemo || !user) {
      setAttempts([]);
      return;
    }
    let mounted = true;
    fetchVerificationAttempts(activeSession.id)
      .then((list) => {
        if (mounted) setAttempts(list);
      })
      .catch(() => {
        if (mounted) setAttempts([]);
      });
    return () => {
      mounted = false;
    };
  }, [activeSession?.id, activeSession?.isDemo, activeSession?.reviewerNotes, user]);

  const isClaimant = Boolean(
    activeSession && (activeSession.isDemo || (user && activeSession.claimantId === user.uid)),
  );
  const isFinder = Boolean(
    activeSession && !activeSession.isDemo && user && activeSession.finderId === user.uid,
  );
  const canReview = Boolean(
    activeSession &&
      !activeSession.isDemo &&
      (isFinder || isAdmin) &&
      ['passed_ai', 'manual_review'].includes(activeSession.status),
  );

  // Step 1 (for Finder): seal private details & generate neutral Gemini questions
  const handleSealByFinder = async () => {
    if (!activeSession || activeSession.isDemo || !user) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const foundRep = await fetchReportById(activeSession.foundReportId);
      const extraSecret = finderExtraSecret.trim();

      if (!foundRep?.hasPrivateDetails && !extraSecret) {
        setErrorMsg('Add at least one private identifying detail (e.g. scratch, sticker, contents) so Gemini can generate meaningful questions.');
        return;
      }

      const challenge = await prepareVerificationWithAI({
        sessionId: activeSession.id,
        matchId: activeSession.matchId,
        foundReportId: activeSession.foundReportId,
        lostReportId: activeSession.lostReportId,
        extraPrivateFeatures: extraSecret || undefined,
      });

      await sealVerificationSessionByFinder(
        activeSession.id,
        challenge.questions,
        challenge.sealedRubric,
      );
      await updateMatchStatus(activeSession.matchId, 'verifying');
      await updateRecoveryCase(`rc_${activeSession.matchId}`.slice(0, 120), {
        currentStep: 'ownership_verification',
      }).catch(() => undefined);

      const plans = await planNotificationsWithAgent({
        event: 'verification_ready',
        lostOwnerId: activeSession.claimantId,
        foundOwnerId: activeSession.finderId,
        itemTitle: activeSession.itemTitle,
        entityId: activeSession.id,
      });
      await createNotifications(plans);

      setLiveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                questions: challenge.questions,
                sealedRubric: challenge.sealedRubric,
                status: 'ready',
              }
            : s,
        ),
      );
      setFinderExtraSecret('');
      notify('success', 'Verification questions sealed', 'Expected answers are AES-256-GCM encrypted on the server.');
    } catch (err) {
      setErrorMsg(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  // Step 2 (for Claimant or Demo): submit answers for live Gemini evaluation
  const handleSubmitAnswers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setErrorMsg('');

    if (activeSession.attemptsUsed >= activeSession.maxAttempts) {
      setErrorMsg('Maximum verification attempts reached. This claim must be reviewed manually by the finder or a campus admin.');
      return;
    }

    const answerList = activeSession.questions.map((q) => ({
      questionId: q.id,
      answer: (answers[q.id] || '').trim(),
    }));

    if (answerList.some((a) => a.answer.length < 2)) {
      setErrorMsg('Please answer every verification question with as much detail as you remember.');
      return;
    }

    setBusy(true);
    try {
      const evaluation: VerificationEvaluation = await evaluateVerificationWithAI({
        sessionId: activeSession.id,
        isDemo: Boolean(activeSession.isDemo),
        questions: activeSession.isDemo ? activeSession.questions : undefined,
        answers: answerList,
      });

      const nextAttempt = activeSession.attemptsUsed + 1;
      const nextStatus: 'passed_ai' | 'manual_review' | 'failed' =
        evaluation.verdict === 'sufficient'
          ? 'passed_ai'
          : evaluation.verdict === 'needs_manual_review'
            ? 'manual_review'
            : nextAttempt >= activeSession.maxAttempts
              ? 'failed'
              : 'manual_review';

      if (activeSession.isDemo) {
        setDemoSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  attemptsUsed: nextAttempt,
                  latestAnswers: answerList,
                  latestEvaluation: evaluation,
                  status: nextStatus,
                }
              : s,
          ),
        );
      } else {
        await recordVerificationAttempt({
          sessionId: activeSession.id,
          attemptNumber: nextAttempt,
          answers: answerList,
          evaluation,
          nextStatus,
        });
        await updateMatchStatus(
          activeSession.matchId,
          nextStatus === 'passed_ai' ? 'verifying' : 'manual_review',
        );
        await updateRecoveryCase(`rc_${activeSession.matchId}`.slice(0, 120), {
          currentStep: 'verification_review',
        }).catch(() => undefined);

        const plans = await planNotificationsWithAgent({
          event: 'verification_submitted',
          lostOwnerId: activeSession.claimantId,
          foundOwnerId: activeSession.finderId,
          itemTitle: activeSession.itemTitle,
          entityId: activeSession.id,
          score: evaluation.overallScore,
        });
        await createNotifications(plans);

        setLiveSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  attemptsUsed: nextAttempt,
                  latestAnswers: answerList,
                  latestEvaluation: evaluation,
                  status: nextStatus,
                }
              : s,
          ),
        );
        const refreshedAttempts = await fetchVerificationAttempts(activeSession.id);
        setAttempts(refreshedAttempts);
      }

      notify(
        evaluation.verdict === 'sufficient' ? 'success' : 'info',
        `AI evidence score: ${evaluation.overallScore}%`,
        evaluation.verdict === 'sufficient'
          ? 'Evidence looks strong. Awaiting human confirmation before handover.'
          : 'Submitted for review. Expected answers remain sealed for security.',
      );
    } catch (err) {
      setErrorMsg(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  // Step 3 (for Finder / Admin): final human-in-the-loop decision
  const handleFinalizeDecision = async (decision: 'approved' | 'rejected') => {
    if (!activeSession || activeSession.isDemo) return;
    setBusy(true);
    try {
      await reviewVerificationSession(
        activeSession.id,
        decision,
        reviewerNotes.trim() ||
          (decision === 'approved'
            ? 'Ownership evidence verified and approved for safe campus handover.'
            : 'Submitted answers did not confirm ownership.'),
      );
      await updateMatchStatus(
        activeSession.matchId,
        decision === 'approved' ? 'verified' : 'rejected',
      );
      if (decision === 'approved') {
        await updateRecoveryCase(`rc_${activeSession.matchId}`.slice(0, 120), {
          currentStep: 'recovery_coordination',
        }).catch(() => undefined);
      }

      const plans = await planNotificationsWithAgent({
        event: decision === 'approved' ? 'verification_approved' : 'verification_rejected',
        lostOwnerId: activeSession.claimantId,
        foundOwnerId: activeSession.finderId,
        itemTitle: activeSession.itemTitle,
        entityId: decision === 'approved' ? `rc_${activeSession.matchId}`.slice(0, 120) : activeSession.id,
      });
      await createNotifications(plans);

      setLiveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id ? { ...s, status: decision, reviewerNotes: reviewerNotes.trim() } : s,
        ),
      );
      setConfirmDecision(null);
      notify(
        decision === 'approved' ? 'success' : 'info',
        decision === 'approved' ? 'Ownership approved' : 'Claim rejected',
        decision === 'approved'
          ? 'Both parties can now coordinate a safe handover in Recovery.'
          : 'The claimant has been notified.',
      );
    } catch (err) {
      notify('error', 'Decision failed', parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const resetDemoSession = () => {
    if (!activeSession?.isDemo) return;
    const orig = DEMO_VERIFICATION_SESSIONS.find((d) => d.id === activeSession.id);
    if (!orig) return;
    setDemoSessions((prev) => prev.map((s) => (s.id === orig.id ? { ...orig } : s)));
    setAnswers({});
    setErrorMsg('');
    notify('info', 'Demo session reset', 'Attempts restored to 0/3.');
  };

  const progressStage = !activeSession
    ? 0
    : activeSession.status === 'awaiting_finder'
      ? 1
      : activeSession.status === 'ready'
        ? 2
        : ['passed_ai', 'manual_review', 'failed'].includes(activeSession.status)
          ? 3
          : 4;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            Zero-leak AI verification · Max 3 attempts
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Ownership Verification Agent
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5A665E]">
            Expected answers are encrypted server-side with AES-256-GCM and never revealed to claimants. AI assesses evidence; humans approve release.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#DDE5DF] bg-[#F8FAF7] p-1 self-start sm:self-auto shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => {
                setDataset('live');
                if (liveSessions[0]) setSelectedId(liveSessions[0].id);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                dataset === 'live' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
              }`}
            >
              My sessions ({liveSessions.length})
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setDataset('demo');
              setSelectedId(DEMO_VERIFICATION_SESSIONS[0].id);
            }}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              dataset === 'demo' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
            }`}
          >
            Live AI demo ({demoSessions.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
      ) : activeList.length === 0 ? (
        <EmptyState
          title="No active verification sessions"
          description="Start ownership verification from any potential match inside the AI Match Centre, or test the real Gemini evaluation flow in the Demo sandbox."
          actionLabel="Open Match Centre"
          onAction={() => onNavigate('matches')}
          secondaryLabel="Try Live AI demo"
          onSecondary={() => {
            setDataset('demo');
            setSelectedId(DEMO_VERIFICATION_SESSIONS[0].id);
          }}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Session selector rail */}
          <aside className="space-y-2.5 lg:col-span-4">
            <p className="text-xs font-medium text-[#5A665E]">
              {dataset === 'demo' ? 'Demo verification challenges' : 'Active claims'}
            </p>
            {activeList.map((s) => {
              const st = verificationStatusLabel(s.status);
              const selected = activeSession?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  className={`block w-full rounded-xl border p-4 text-left transition-colors ${
                    selected
                      ? 'border-[#285943] bg-[#F8FAF7]'
                      : 'border-[#E3EAE4] bg-white hover:border-[#B8CBBF]'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#303A33] line-clamp-1">{s.itemTitle}</p>
                  <p className="mt-1 flex items-center justify-between text-xs text-[#5A665E]">
                    <span className={st.tone}>{st.text}</span>
                    <span className="font-mono tabular-nums">
                      {s.attemptsUsed}/{s.maxAttempts} tries
                    </span>
                  </p>
                  {s.isDemo ? (
                    <p className="mt-1 text-[11px] text-[#5A665E]">Demo · Server-sealed rubric</p>
                  ) : null}
                </button>
              );
            })}
          </aside>

          {/* Active verification workspace */}
          {activeSession ? (
            <section className="space-y-6 rounded-2xl border border-[#E3EAE4] bg-white p-6 sm:p-8 lg:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EDF2EE] pb-5">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#5A665E]">
                    <Lock className="h-3.5 w-3.5 text-[#285943]" aria-hidden="true" />
                    <span>{activeSession.isDemo ? 'Demo server-sealed rubric' : 'AES-256-GCM sealed rubric'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Attempt {activeSession.attemptsUsed} of {activeSession.maxAttempts}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-xl font-bold text-[#303A33]">
                    {activeSession.itemTitle}
                  </h2>
                </div>
                {activeSession.isDemo ? (
                  <button
                    type="button"
                    onClick={resetDemoSession}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#285943] hover:underline"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reset demo</span>
                  </button>
                ) : null}
              </div>

              {/* 4-stage progress bar */}
              <ol className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                {[
                  { n: 1, label: 'Seal secrets' },
                  { n: 2, label: 'Answer questions' },
                  { n: 3, label: 'AI assessment' },
                  { n: 4, label: 'Human approval' },
                ].map((st) => (
                  <li key={st.n} className="space-y-1.5">
                    <div
                      className={`h-1.5 rounded-full ${
                        progressStage >= st.n ? 'bg-[#285943]' : 'bg-[#E3EAE4]'
                      }`}
                    />
                    <p
                      className={
                        progressStage >= st.n ? 'font-medium text-[#303A33]' : 'text-[#8E9B92]'
                      }
                    >
                      0{st.n}. {st.label}
                    </p>
                  </li>
                ))}
              </ol>

              {errorMsg ? (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs leading-relaxed text-red-800">
                  {errorMsg}
                </div>
              ) : null}

              {/* CASE A: Awaiting finder to seal questions */}
              {activeSession.status === 'awaiting_finder' ? (
                isFinder ? (
                  <div className="space-y-4 rounded-xl border border-[#C5D8C9] bg-[#F8FAF7] p-5">
                    <h3 className="text-sm font-semibold text-[#303A33]">
                      Seal private verification questions
                    </h3>
                    <p className="text-xs leading-relaxed text-[#5A665E]">
                      A claimant wants to verify ownership. We&apos;ll read your isolated private report notes and optionally append any extra detail below. Gemini will generate 3 neutral questions and encrypt the expected answers on the server so the claimant can never view them.
                    </p>
                    <textarea
                      rows={3}
                      maxLength={1000}
                      value={finderExtraSecret}
                      onChange={(e) => setFinderExtraSecret(e.target.value)}
                      placeholder="Optional extra secret detail only the true owner would know (e.g. wallpaper image, tiny sticker, receipt date)…"
                      className="w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33]"
                    />
                    <button
                      type="button"
                      onClick={handleSealByFinder}
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                      <span>{busy ? 'Generating & sealing questions…' : 'Generate neutral questions with Gemini'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-5 text-sm text-[#5A665E]">
                    Waiting for the finder to confirm private details so the Verification Agent can issue neutral questions. You&apos;ll receive a notification automatically when ready.
                  </div>
                )
              ) : null}

              {/* CASE B: Questions form (for claimant / demo while attempts remain & not terminal) */}
              {activeSession.questions.length > 0 &&
              isClaimant &&
              ['ready', 'manual_review'].includes(activeSession.status) &&
              activeSession.attemptsUsed < activeSession.maxAttempts ? (
                <form onSubmit={handleSubmitAnswers} className="space-y-5">
                  {activeSession.isDemo && DEMO_PERSONA_SAMPLES[activeSession.id] ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] px-4 py-3 text-xs text-[#5A665E]">
                      <span>
                        <strong className="text-[#303A33]">Demo walkthrough:</strong> Test live Gemini scoring as either persona (real claims never show samples).
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setAnswers({ ...DEMO_PERSONA_SAMPLES[activeSession.id].ownerDraft })}
                          className="rounded-md border border-[#285943] bg-white px-2.5 py-1 font-medium text-[#285943] hover:bg-[#EDF4EE]"
                        >
                          Fill real owner
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnswers({ ...DEMO_PERSONA_SAMPLES[activeSession.id].guesserDraft })}
                          className="rounded-md border border-[#CFDAD1] bg-white px-2.5 py-1 font-medium text-[#303A33] hover:bg-[#F1F5F2]"
                        >
                          Fill false guesser
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {activeSession.questions.map((q, idx) => (
                    <div key={q.id} className="space-y-1.5">
                      <label htmlFor={`vq-${q.id}`} className="block text-sm font-medium text-[#303A33]">
                        <span className="font-mono text-xs text-[#285943] mr-2">0{idx + 1}.</span>
                        {q.prompt}
                      </label>
                      <p className="text-xs text-[#5A665E]">Focus area: {q.focusArea}</p>
                      <textarea
                        id={`vq-${q.id}`}
                        rows={2}
                        required
                        maxLength={600}
                        value={answers[q.id] || ''}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Describe as specifically as you remember…"
                        className="w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33] placeholder:text-[#8E9B92]"
                      />
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <p className="text-xs text-[#5A665E]">
                      Remaining attempts:{' '}
                      <strong className="font-mono text-[#303A33] tabular-nums">
                        {activeSession.maxAttempts - activeSession.attemptsUsed}
                      </strong>
                    </p>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                      <span>{busy ? 'Evaluating with Gemini…' : 'Submit answers for verification'}</span>
                    </button>
                  </div>
                </form>
              ) : null}

              {/* CASE C: Latest AI Evaluation Output (Zero expected-answer leaks!) */}
              {activeSession.latestEvaluation ? (
                <div className="space-y-4 rounded-xl border border-[#D4DFD7] bg-[#F8FAF7] p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {activeSession.latestEvaluation.verdict === 'sufficient' ? (
                        <CheckCircle2 className="h-5 w-5 text-[#285943]" aria-hidden="true" />
                      ) : activeSession.latestEvaluation.verdict === 'needs_manual_review' ? (
                        <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-5 w-5 text-red-700" aria-hidden="true" />
                      )}
                      <h3 className="text-sm font-semibold text-[#303A33]">
                        {activeSession.latestEvaluation.verdict === 'sufficient'
                          ? 'Strong ownership evidence (pending confirmation)'
                          : activeSession.latestEvaluation.verdict === 'needs_manual_review'
                            ? 'Partial match — manual review recommended'
                            : 'Insufficient ownership evidence'}
                      </h3>
                    </div>
                    <span className="font-mono text-xl font-bold text-[#285943] tabular-nums">
                      {activeSession.latestEvaluation.overallScore}%
                    </span>
                  </div>

                  <p className="text-sm leading-relaxed text-[#303A33]">
                    {activeSession.latestEvaluation.summary}
                  </p>

                  <div className="divide-y divide-[#E3EAE4] rounded-lg border border-[#E3EAE4] bg-white">
                    {activeSession.latestEvaluation.perQuestionFeedback.map((fb, i) => (
                      <div key={fb.questionId} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                        <div>
                          <p className="font-medium text-[#303A33]">Question 0{i + 1}</p>
                          <p className="mt-0.5 text-[#5A665E]">{fb.note}</p>
                        </div>
                        <span
                          className={`shrink-0 font-semibold capitalize ${
                            fb.status === 'matched'
                              ? 'text-[#285943]'
                              : fb.status === 'partial'
                                ? 'text-amber-800'
                                : 'text-red-700'
                          }`}
                        >
                          {fb.status}
                        </span>
                      </div>
                    ))}
                  </div>

                  <p className="text-xs text-[#5A665E]">
                    <strong className="text-[#303A33]">Recommended next step:</strong>{' '}
                    {activeSession.latestEvaluation.recommendedAction}
                  </p>
                </div>
              ) : null}

              {/* CASE D: Finder / Admin Human-in-the-Loop Decision Gate */}
              {canReview ? (
                <div className="space-y-4 rounded-xl border border-[#285943]/30 bg-white p-5">
                  <h3 className="text-sm font-semibold text-[#303A33]">
                    Human review &amp; final release approval
                  </h3>
                  <p className="text-xs text-[#5A665E]">
                    AI never transfers ownership automatically. Review the claimant&apos;s submitted answers alongside the AI assessment before unlocking handover coordination.
                  </p>

                  {activeSession.latestAnswers?.length ? (
                    <dl className="space-y-2 rounded-lg border border-[#EDF2EE] bg-[#F8FAF7] p-3.5 text-xs">
                      {activeSession.questions.map((q, idx) => {
                        const ans = activeSession.latestAnswers?.find((a) => a.questionId === q.id);
                        return (
                          <div key={q.id}>
                            <dt className="font-medium text-[#5A665E]">
                              0{idx + 1}. {q.prompt}
                            </dt>
                            <dd className="mt-0.5 text-[#303A33]">{ans?.answer || '—'}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  ) : null}

                  <div>
                    <label htmlFor="rev-notes" className="block text-xs font-medium text-[#303A33]">
                      Reviewer note (optional)
                    </label>
                    <input
                      id="rev-notes"
                      type="text"
                      maxLength={800}
                      value={reviewerNotes}
                      onChange={(e) => setReviewerNotes(e.target.value)}
                      placeholder="Add a brief verification note…"
                      className="mt-1 w-full rounded-lg border border-[#CFDAD1] px-3 py-2 text-sm text-[#303A33]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmDecision('approved')}
                      disabled={busy}
                      className="rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634]"
                    >
                      Approve &amp; unlock recovery
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDecision('rejected')}
                      disabled={busy}
                      className="rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Reject claim
                    </button>
                  </div>
                </div>
              ) : null}

              {/* CASE E: Approved -> jump straight to recovery */}
              {activeSession.status === 'approved' ? (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#C5D8C9] bg-[#EDF4EE] p-5">
                  <div>
                    <p className="text-sm font-semibold text-[#173728]">Ownership approved</p>
                    <p className="mt-0.5 text-xs text-[#303A33]">
                      {activeSession.reviewerNotes || 'Proceed to safe campus handover coordination.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenRecovery(`rc_${activeSession.matchId}`.slice(0, 120))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634] whitespace-nowrap"
                  >
                    <span>Coordinate handover</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              {/* Attempt audit log */}
              {attempts.length > 0 ? (
                <div className="border-t border-[#EDF2EE] pt-4">
                  <p className="text-xs font-semibold text-[#303A33]">
                    Immutable verification attempt history
                  </p>
                  <ul className="mt-2.5 divide-y divide-[#EDF2EE] text-xs">
                    {attempts.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div>
                          <span className="font-mono font-semibold text-[#303A33]">
                            Attempt #{a.attemptNumber}
                          </span>
                          <span className="mx-2 text-[#B8C4BC]">·</span>
                          <span className="text-[#5A665E]">{a.verdict.replace(/_/g, ' ')}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          <span className="font-semibold text-[#285943]">{a.overallScore}%</span>
                          <span className="text-[#8E9B92]">{formatRelativeTimestamp(a.createdAt)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={confirmDecision !== null}
        title={
          confirmDecision === 'approved'
            ? 'Approve ownership verification?'
            : 'Reject this ownership claim?'
        }
        description={
          confirmDecision === 'approved'
            ? 'This unlocks the guided recovery handover stage. Your personal email/phone remains hidden unless you explicitly opt in.'
            : 'This closes the verification session and notifies the claimant. A campus administrator can still review disputes.'
        }
        confirmLabel={confirmDecision === 'approved' ? 'Approve ownership' : 'Reject claim'}
        destructive={confirmDecision === 'rejected'}
        busy={busy}
        onConfirm={() => confirmDecision && void handleFinalizeDecision(confirmDecision)}
        onCancel={() => setConfirmDecision(null)}
      />
    </div>
  );
}
