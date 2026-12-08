import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Loader2,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  EmptyState,
  ItemImage,
  confidenceTone,
  matchStatusLabel,
} from '../components/ui/Primitives.tsx';
import { DEMO_MATCHES } from '../lib/demoData.ts';
import {
  matchReportsWithAI,
  planNotificationsWithAgent,
  prepareVerificationWithAI,
} from '../lib/api.ts';
import {
  createNotifications,
  createVerificationSession,
  fetchPublicReports,
  fetchUserMatches,
  fetchUserReports,
  saveComputedMatches,
  updateMatchStatus,
  updateMatchWeights,
  upsertRecoveryCase,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import {
  computeWeightedScore,
  getConfidenceLabel,
  normalizeWeights,
} from '../shared/scoring.ts';
import { DEFAULT_MATCHING_WEIGHTS } from '../shared/types.ts';
import type {
  AppView,
  ItemReport,
  MatchingWeights,
  PotentialMatch,
} from '../shared/types.ts';

interface MatchCentrePageProps {
  initialMatchId?: string | null;
  onNavigate: (view: AppView) => void;
  onStartVerification: (sessionId: string, isDemo: boolean) => void;
}

const WEIGHT_FIELDS: Array<{ key: keyof MatchingWeights; label: string }> = [
  { key: 'visual', label: 'Visual similarity' },
  { key: 'description', label: 'Description match' },
  { key: 'location', label: 'Location proximity' },
  { key: 'attributes', label: 'Category & attributes' },
  { key: 'time', label: 'Time proximity' },
];

export function MatchCentrePage({
  initialMatchId,
  onNavigate,
  onStartVerification,
}: MatchCentrePageProps) {
  const { user } = useAuth();
  const { notify } = useToast();

  const [dataset, setDataset] = useState<'live' | 'demo'>(user ? 'live' : 'demo');
  const [liveMatches, setLiveMatches] = useState<PotentialMatch[]>([]);
  const [myReports, setMyReports] = useState<ItemReport[]>([]);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [loading, setLoading] = useState(Boolean(user));
  const [scanning, setScanning] = useState(false);

  const [showWeights, setShowWeights] = useState(false);
  const [weights, setWeights] = useState<MatchingWeights>({ ...DEFAULT_MATCHING_WEIGHTS });
  const [expandedId, setExpandedId] = useState<string | null>(initialMatchId || null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setLiveMatches([]);
      setMyReports([]);
      setDataset('demo');
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [m, r] = await Promise.all([fetchUserMatches(uid!), fetchUserReports(uid!)]);
        if (!active) return;
        setLiveMatches(m);
        const openReps = r.filter((x) => x.status !== 'recovered' && x.status !== 'closed');
        setMyReports(openReps);
        if (openReps[0]) setSelectedReportId(openReps[0].id);
        if (m.length === 0 && !initialMatchId) {
          setDataset('demo');
        } else {
          setDataset('live');
        }
      } catch (err) {
        if (!active) return;
        notify('error', 'Could not load matches', parseFriendlyError(err));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user?.uid, initialMatchId, notify]);

  const normalized = useMemo(() => normalizeWeights(weights), [weights]);

  const rawList = dataset === 'live' ? liveMatches : DEMO_MATCHES;

  const computedList = useMemo(() => {
    return rawList
      .map((m) => {
        const dynamicScore = computeWeightedScore(m.scoreBreakdown, normalized);
        const dynamicLabel = getConfidenceLabel(dynamicScore);
        return {
          ...m,
          dynamicScore,
          dynamicLabel,
        };
      })
      .sort((a, b) => b.dynamicScore - a.dynamicScore);
  }, [rawList, normalized]);

  const handleScanReport = async () => {
    if (!user?.emailVerified) {
      notify('error', 'Verified sign-in required', 'Please sign in with a verified email to run live Gemini matching.');
      return;
    }
    const source = myReports.find((r) => r.id === selectedReportId);
    if (!source) {
      notify('info', 'Select a report first', 'Create a lost or found report to run live matching.');
      return;
    }

    setScanning(true);
    try {
      const publicList = await fetchPublicReports(40);
      const candidates = publicList.filter(
        (r) =>
          r.id !== source.id &&
          r.type !== source.type &&
          r.status !== 'recovered' &&
          r.status !== 'closed',
      );
      if (candidates.length === 0) {
        notify('info', 'No opposite-type candidates found', `Submit a ${source.type === 'lost' ? 'found' : 'lost'} report to test real matching.`);
        return;
      }
      const results = await matchReportsWithAI({
        sourceReport: source,
        candidates,
        weights: normalized,
      });
      const saved = await saveComputedMatches(results);
      const refreshed = await fetchUserMatches(user.uid);
      setLiveMatches(refreshed);
      setDataset('live');

      if (saved.length > 0) {
        for (const m of saved.slice(0, 2)) {
          const plans = await planNotificationsWithAgent({
            event: 'match_created',
            lostOwnerId: m.lostOwnerId,
            foundOwnerId: m.foundOwnerId,
            itemTitle: m.lostTitle || m.foundTitle || source.title,
            entityId: m.id,
            score: m.overallScore,
          });
          await createNotifications(plans);
        }
        notify('success', 'AI match scan complete', `Evaluated ${candidates.length} listing(s) and stored ${saved.length} match candidate(s).`);
      } else {
        notify('info', 'Scan complete', `Evaluated ${candidates.length} listing(s), none exceeded the 32% match threshold.`);
      }
    } catch (err) {
      notify('error', 'AI match scan failed', parseFriendlyError(err));
    } finally {
      setScanning(false);
    }
  };

  const handleSaveWeightsToMatch = async (match: PotentialMatch & { dynamicScore: number; dynamicLabel: 'Strong Match' | 'Possible Match' | 'Low Confidence' }) => {
    if (match.isDemo) {
      notify('info', 'Demo weights updated locally', 'Adjust sliders freely to preview explainable rescoring.');
      return;
    }
    setActionBusyId(match.id);
    try {
      await updateMatchWeights(match.id, match.dynamicScore, match.dynamicLabel, normalized);
      setLiveMatches((prev) =>
        prev.map((item) =>
          item.id === match.id
            ? { ...item, overallScore: match.dynamicScore, confidenceLabel: match.dynamicLabel, weightsUsed: normalized }
            : item,
        ),
      );
      notify('success', 'Weights saved', `Updated score to ${match.dynamicScore}% (${match.dynamicLabel}).`);
    } catch (err) {
      notify('error', 'Could not save weights', parseFriendlyError(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDismissMatch = async (match: PotentialMatch) => {
    if (match.isDemo) {
      notify('info', 'Demo match preview', 'Demo sample records cannot be permanently dismissed.');
      return;
    }
    setActionBusyId(match.id);
    try {
      await updateMatchStatus(match.id, 'rejected');
      setLiveMatches((prev) => prev.map((m) => (m.id === match.id ? { ...m, status: 'rejected' } : m)));
      notify('info', 'Match dismissed', 'Marked as not a match.');
    } catch (err) {
      notify('error', 'Action failed', parseFriendlyError(err));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleInitiateVerification = async (match: PotentialMatch) => {
    if (match.isDemo) {
      const demoSessionId =
        match.id === 'demo-match-wallet' ? 'demo-vs-wallet' : 'demo-vs-headphones';
      onStartVerification(demoSessionId, true);
      return;
    }
    if (!user?.emailVerified) {
      notify('error', 'Verified account required', 'Please sign in with a verified email to start verification.');
      return;
    }

    setActionBusyId(match.id);
    try {
      const sessionId = `vs_${match.id}`.slice(0, 120);
      const isFinder = match.foundOwnerId === user.uid;

      let questions: Array<{ id: string; prompt: string; focusArea: string }> = [];
      let sealedRubric = '';
      let initialStatus: 'awaiting_finder' | 'ready' = 'awaiting_finder';

      if (isFinder) {
        // Server independently verifies match/report ownership, decrypts stored
        // private details, and seals the AI verification rubric with AES-256-GCM.
        const challenge = await prepareVerificationWithAI({
          sessionId,
          matchId: match.id,
          foundReportId: match.foundReportId,
          lostReportId: match.lostReportId,
        });
        questions = challenge.questions;
        sealedRubric = challenge.sealedRubric;
        initialStatus = 'ready';
      }

      const session = await createVerificationSession({
        sessionId,
        match,
        questions,
        sealedRubric,
        status: initialStatus,
      });

      await updateMatchStatus(match.id, initialStatus === 'ready' ? 'verifying' : 'claimed');
      await upsertRecoveryCase({
        match,
        initialStep: initialStatus === 'ready' ? 'ownership_verification' : 'claim_submitted',
      });

      const plans = await planNotificationsWithAgent({
        event: initialStatus === 'ready' ? 'verification_ready' : 'claim_submitted',
        lostOwnerId: match.lostOwnerId,
        foundOwnerId: match.foundOwnerId,
        itemTitle: match.foundTitle || match.lostTitle || 'Matched item',
        entityId: session.id,
      });
      await createNotifications(plans);

      notify(
        'success',
        initialStatus === 'ready' ? 'Verification questions sealed' : 'Verification requested',
        initialStatus === 'ready'
          ? 'Expected answers are encrypted server-side. Claimant can now answer.'
          : 'The finder has been notified to seal private verification questions.',
      );
      onStartVerification(session.id, false);
    } catch (err) {
      notify('error', 'Could not start verification', parseFriendlyError(err));
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            Explainable multimodal matching · Gemini powered
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            AI Match Centre
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5A665E]">
            Every candidate pair is scored transparently across five signals. Two similar items are never assumed identical without private ownership verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex rounded-lg border border-[#DDE5DF] bg-[#F8FAF7] p-1">
            {user ? (
              <button
                type="button"
                onClick={() => setDataset('live')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  dataset === 'live' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
                }`}
              >
                My matches ({liveMatches.length})
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setDataset('demo')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                dataset === 'demo' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
              }`}
            >
              Demo sandbox ({DEMO_MATCHES.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowWeights((v) => !v)}
            aria-expanded={showWeights}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              showWeights
                ? 'border-[#285943] bg-[#EDF4EE] text-[#173728]'
                : 'border-[#CFDAD1] bg-white text-[#303A33] hover:bg-[#F8FAF7]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#285943]" aria-hidden="true" />
            <span>Configure weights</span>
          </button>
        </div>
      </div>

      {/* Live Scan Toolbar (signed-in users) */}
      {user ? (
        <div className="flex flex-col gap-3 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <label htmlFor="scan-select" className="text-xs font-semibold text-[#303A33] whitespace-nowrap">
              Scan live report:
            </label>
            {myReports.length === 0 ? (
              <span className="text-xs text-[#5A665E]">
                Submit a lost or found report first to scan against campus listings.
              </span>
            ) : (
              <select
                id="scan-select"
                value={selectedReportId}
                onChange={(e) => setSelectedReportId(e.target.value)}
                className="flex-1 rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33]"
              >
                {myReports.map((r) => (
                  <option key={r.id} value={r.id}>
                    [{r.type.toUpperCase()}] {r.title} ({r.location})
                  </option>
                ))}
              </select>
            )}
          </div>
          {myReports.length > 0 ? (
            <button
              type="button"
              onClick={handleScanReport}
              disabled={scanning}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
              <span>{scanning ? 'Running Gemini match…' : 'Run AI match scan'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634] whitespace-nowrap shrink-0"
            >
              Create first report
            </button>
          )}
        </div>
      ) : null}

      {/* Configurable Weights Drawer */}
      {showWeights ? (
        <section className="rounded-2xl border border-[#C5D8C9] bg-[#F8FAF7] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#303A33]">
                Scoring weights (automatically normalised to 100%)
              </h2>
              <p className="mt-0.5 text-xs text-[#5A665E]">
                Drag any slider to re-rank match candidates instantly without consuming extra API calls.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWeights({ ...DEFAULT_MATCHING_WEIGHTS })}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#285943] hover:underline"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset defaults (35/25/15/15/10)</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {WEIGHT_FIELDS.map((field) => (
              <div key={field.key} className="rounded-xl border border-[#E3EAE4] bg-white p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`w-${field.key}`} className="font-medium text-[#303A33]">
                    {field.label}
                  </label>
                  <span className="font-mono font-semibold text-[#285943] tabular-nums">
                    {normalized[field.key]}%
                  </span>
                </div>
                <input
                  id={`w-${field.key}`}
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={weights[field.key]}
                  onChange={(e) =>
                    setWeights((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                  }
                  className="findr-slider mt-3 w-full"
                />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Match Cards */}
      {loading ? (
        <div className="space-y-4">
          <div className="h-56 rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
          <div className="h-56 rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
        </div>
      ) : computedList.length === 0 ? (
        <EmptyState
          title="No live matches found yet"
          description="Submit both a lost and a found report (or wait for another campus member's submission) and run an AI match scan to see real Gemini comparisons here."
          actionLabel="Open Demo sandbox"
          onAction={() => setDataset('demo')}
          secondaryLabel="Report found item"
          onSecondary={() => onNavigate('report-found')}
        />
      ) : (
        <div className="space-y-6">
          {computedList.map((m) => {
            const st = matchStatusLabel(m.status);
            const isExpanded = expandedId === m.id || computedList.length <= 2;
            const busy = actionBusyId === m.id;
            const weightsChanged = m.dynamicScore !== m.overallScore;

            return (
              <article
                key={m.id}
                className="overflow-hidden rounded-2xl border border-[#E3EAE4] bg-white"
              >
                <div className="grid grid-cols-1 gap-6 p-5 sm:p-6 lg:grid-cols-12">
                  {/* Side-by-side imagery */}
                  <div className="grid grid-cols-2 gap-3 lg:col-span-5">
                    <div>
                      <p className="mb-1.5 text-[11px] font-medium text-[#5A665E]">Lost report</p>
                      <ItemImage
                        src={m.lostImageUrl}
                        alt={m.lostTitle || 'Lost item'}
                        className="aspect-[4/3] w-full rounded-xl border border-[#E3EAE4]"
                      />
                      <p className="mt-1.5 truncate text-xs font-semibold text-[#303A33]">
                        {m.lostTitle || m.lostReportId}
                      </p>
                    </div>
                    <div>
                      <p className="mb-1.5 text-[11px] font-medium text-[#285943]">Found report</p>
                      <ItemImage
                        src={m.foundImageUrl}
                        alt={m.foundTitle || 'Found item'}
                        className="aspect-[4/3] w-full rounded-xl border border-[#E3EAE4]"
                      />
                      <p className="mt-1.5 truncate text-xs font-semibold text-[#303A33]">
                        {m.foundTitle || m.foundReportId}
                      </p>
                    </div>
                  </div>

                  {/* Confidence + Explainability */}
                  <div className="flex flex-col justify-between space-y-4 lg:col-span-7">
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-4">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <span
                            className={`font-mono text-3xl font-bold tabular-nums ${confidenceTone(m.dynamicLabel)}`}
                          >
                            {m.dynamicScore}%
                          </span>
                          <span className={`text-sm font-semibold ${confidenceTone(m.dynamicLabel)}`}>
                            {m.dynamicLabel}
                          </span>
                          <span className="text-xs text-[#5A665E]" aria-hidden="true">·</span>
                          <span className={`text-xs ${st.tone}`}>{st.text}</span>
                          {m.isDemo ? (
                            <>
                              <span className="text-xs text-[#5A665E]" aria-hidden="true">·</span>
                              <span className="text-xs text-[#5A665E]">Demo sample</span>
                            </>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : m.id)}
                          className="text-xs font-medium text-[#285943] hover:underline whitespace-nowrap"
                        >
                          {isExpanded ? 'Hide breakdown' : 'View match breakdown'}
                        </button>
                      </div>

                      <p className="mt-3 text-sm leading-relaxed text-[#303A33]">{m.explanation}</p>

                      {m.matchingAttributes.length > 0 ? (
                        <p className="mt-3 text-xs text-[#5A665E]">
                          <span className="font-medium text-[#303A33]">Matching signals: </span>
                          {m.matchingAttributes.join(' · ')}
                        </p>
                      ) : null}

                      <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[#EDF2EE] pt-3 text-xs text-[#5A665E] sm:grid-cols-2">
                        <p>
                          <strong className="text-[#303A33]">Location:</strong> {m.locationComparison}
                        </p>
                        <p>
                          <strong className="text-[#303A33]">Timing:</strong> {m.timeComparison}
                        </p>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      {m.status !== 'rejected' && m.status !== 'recovered' ? (
                        <button
                          type="button"
                          onClick={() => handleInitiateVerification(m)}
                          disabled={busy}
                          className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634] transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {m.isDemo
                              ? 'Try live AI verification'
                              : m.status === 'pending'
                                ? 'Start ownership verification'
                                : 'Open verification'}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}

                      {weightsChanged && !m.isDemo && m.status !== 'recovered' ? (
                        <button
                          type="button"
                          onClick={() => handleSaveWeightsToMatch(m)}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#285943] bg-[#EDF4EE] px-3 py-2 text-xs font-medium text-[#173728] hover:bg-[#DCE9DF] whitespace-nowrap"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Save rescore ({m.dynamicScore}%)</span>
                        </button>
                      ) : null}

                      {!m.isDemo && m.status !== 'rejected' && m.status !== 'recovered' ? (
                        <button
                          type="button"
                          onClick={() => handleDismissMatch(m)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#5A665E] hover:text-red-700 hover:border-red-200 whitespace-nowrap"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Not a match</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Expandable 5-factor weighted breakdown */}
                {isExpanded ? (
                  <div className="border-t border-[#E3EAE4] bg-[#F8FAF7] px-5 py-4 sm:px-6">
                    <p className="text-xs font-semibold text-[#303A33]">
                      Explainable score breakdown (weighted sum = {m.dynamicScore}%)
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
                      {WEIGHT_FIELDS.map((field) => {
                        const val = m.scoreBreakdown[field.key];
                        const w = normalized[field.key];
                        return (
                          <div key={field.key}>
                            <div className="flex items-baseline justify-between text-xs">
                              <span className="text-[#5A665E] truncate">{field.label}</span>
                              <span className="font-mono font-semibold text-[#303A33] tabular-nums ml-2">
                                {val}%
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#DCE9DF]">
                              <div
                                className="h-full rounded-full bg-[#285943]"
                                style={{ width: `${val}%` }}
                              />
                            </div>
                            <p className="mt-1 font-mono text-[11px] text-[#5A665E] tabular-nums">
                              Weight {w}%
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
