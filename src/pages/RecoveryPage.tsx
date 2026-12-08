import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Compass,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  ConfirmDialog,
  EmptyState,
  formatRelativeTimestamp,
} from '../components/ui/Primitives.tsx';
import { DEMO_RECOVERY_CASES } from '../lib/demoData.ts';
import { planNotificationsWithAgent, recommendRecoveryWithAI } from '../lib/api.ts';
import {
  createNotifications,
  fetchRecoveryMessages,
  fetchUserRecoveryCases,
  sendRecoveryMessage,
  updateMatchStatus,
  updateOwnReportStatus,
  updateRecoveryCase,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import { CAMPUS_LOCATIONS, RECOVERY_STEPS } from '../shared/types.ts';
import type {
  AppView,
  HandoverMethod,
  RecoveryCase,
  RecoveryMessage,
} from '../shared/types.ts';

interface RecoveryPageProps {
  initialCaseId?: string | null;
  onNavigate: (view: AppView) => void;
}

export function RecoveryPage({ initialCaseId, onNavigate }: RecoveryPageProps) {
  const { user, profile } = useAuth();
  const { notify } = useToast();

  const [dataset, setDataset] = useState<'live' | 'demo'>(user ? 'live' : 'demo');
  const [cases, setCases] = useState<RecoveryCase[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialCaseId || DEMO_RECOVERY_CASES[0].id);
  const [messages, setMessages] = useState<RecoveryMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(user));

  const [method, setMethod] = useState<HandoverMethod>('security_desk');
  const [handoverLocation, setHandoverLocation] = useState('');
  const [handoverTime, setHandoverTime] = useState('');
  const [messageText, setMessageText] = useState('');
  const [adviceChecklist, setAdviceChecklist] = useState<string[]>([]);
  const [busyAdvice, setBusyAdvice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmHandover, setConfirmHandover] = useState(false);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setCases([]);
      setDataset('demo');
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const list = await fetchUserRecoveryCases(uid!);
        if (!active) return;
        setCases(list);
        if (list.length > 0) {
          setDataset('live');
          setSelectedId(
            initialCaseId && list.some((c) => c.id === initialCaseId) ? initialCaseId : list[0].id,
          );
        } else {
          setDataset('demo');
          setSelectedId(DEMO_RECOVERY_CASES[0].id);
        }
      } catch (err) {
        if (!active) return;
        notify('error', 'Could not load recovery cases', parseFriendlyError(err));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user?.uid, initialCaseId, notify]);

  const list = dataset === 'live' ? cases : DEMO_RECOVERY_CASES;
  const activeCase = list.find((c) => c.id === selectedId) || list[0] || null;

  useEffect(() => {
    if (!activeCase) return;
    setMethod(activeCase.handoverMethod);
    setHandoverLocation(activeCase.handoverLocation || 'Campus Security & Lost Property Desk');
    setHandoverTime(activeCase.handoverTime || '');
    setAdviceChecklist([]);
    if (activeCase.isDemo || !user) {
      setMessages([
        {
          id: 'demo-msg-1',
          caseId: activeCase.id,
          senderId: 'demo-user-priya',
          senderName: 'Priya S. (Finder)',
          body: 'I dropped the wallet off at the Campus Security Desk, Window B. Reference ticket #408.',
          createdAt: Date.now() - 3600_000 * 2,
        },
        {
          id: 'demo-msg-2',
          caseId: activeCase.id,
          senderId: 'demo-user-devon',
          senderName: 'Devon K. (Owner)',
          body: 'Thank you so much! I will pick it up tomorrow at 3:00 PM with my student ID.',
          createdAt: Date.now() - 3600_000,
        },
      ]);
      return;
    }
    let mounted = true;
    fetchRecoveryMessages(activeCase.id)
      .then((msgs) => {
        if (mounted) setMessages(msgs);
      })
      .catch(() => {
        if (mounted) setMessages([]);
      });
    return () => {
      mounted = false;
    };
  }, [activeCase?.id, activeCase?.isDemo, user]);

  const isClaimant = Boolean(activeCase && user && activeCase.claimantId === user.uid);
  const isFinder = Boolean(activeCase && user && activeCase.finderId === user.uid);
  const currentIdx = activeCase
    ? RECOVERY_STEPS.findIndex((s) => s.key === activeCase.currentStep)
    : 0;
  const isCompleted = activeCase?.currentStep === 'recovery_completed';

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase || activeCase.isDemo) {
      notify('info', 'Demo preview', 'Schedule updates are saved for live Firestore recovery cases.');
      return;
    }
    setSaving(true);
    try {
      const nextStep =
        currentIdx < 4 ? 'recovery_coordination' : activeCase.currentStep;
      await updateRecoveryCase(activeCase.id, {
        handoverMethod: method,
        handoverLocation: handoverLocation.trim(),
        handoverTime: handoverTime.trim(),
        currentStep: nextStep,
      });
      const plans = await planNotificationsWithAgent({
        event: 'handover_scheduled',
        lostOwnerId: activeCase.claimantId,
        foundOwnerId: activeCase.finderId,
        itemTitle: activeCase.itemTitle,
        entityId: activeCase.id,
        location: handoverLocation.trim(),
      });
      await createNotifications(plans);

      setCases((prev) =>
        prev.map((c) =>
          c.id === activeCase.id
            ? {
                ...c,
                handoverMethod: method,
                handoverLocation: handoverLocation.trim(),
                handoverTime: handoverTime.trim(),
                currentStep: nextStep,
              }
            : c,
        ),
      );
      notify('success', 'Handover plan updated', 'The other party has been notified safely.');
    } catch (err) {
      notify('error', 'Could not update schedule', parseFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConsent = async (role: 'claimant' | 'finder') => {
    if (!activeCase || activeCase.isDemo || !user) return;
    const contactValue = [user.email || '', profile?.contactPhone || '']
      .filter(Boolean)
      .join(' · ');
    const nextVal =
      role === 'claimant' ? !activeCase.claimantContactConsent : !activeCase.finderContactConsent;
    setSaving(true);
    try {
      const patch =
        role === 'claimant'
          ? { claimantContactConsent: nextVal, sharedClaimantContact: nextVal ? contactValue : '' }
          : { finderContactConsent: nextVal, sharedFinderContact: nextVal ? contactValue : '' };
      await updateRecoveryCase(activeCase.id, patch);
      setCases((prev) =>
        prev.map((c) => (c.id === activeCase.id ? { ...c, ...patch } : c)),
      );
      notify(
        'info',
        nextVal ? 'Contact shared with participant' : 'Contact hidden again',
        nextVal
          ? 'Only the verified counterpart on this case can see your contact.'
          : 'Your contact info has been removed from this case.',
      );
    } catch (err) {
      notify('error', 'Consent update failed', parseFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmHandover = async () => {
    if (!activeCase || activeCase.isDemo || !user) return;
    setSaving(true);
    try {
      // Determine role confirmation (supports solo testing when claimantId === finderId as two clean clicks)
      const confirmAsClaimant = isClaimant && !activeCase.claimantConfirmedHandover;
      const confirmAsFinder = !confirmAsClaimant && isFinder && !activeCase.finderConfirmedHandover;

      const nextClaimant = confirmAsClaimant ? true : activeCase.claimantConfirmedHandover;
      const nextFinder = confirmAsFinder ? true : activeCase.finderConfirmedHandover;
      const bothDone = nextClaimant && nextFinder;
      const nextStep = bothDone ? 'recovery_completed' : 'item_handed_over';

      const patch = confirmAsClaimant
        ? { claimantConfirmedHandover: true, currentStep: nextStep as RecoveryCase['currentStep'] }
        : { finderConfirmedHandover: true, currentStep: nextStep as RecoveryCase['currentStep'] };

      await updateRecoveryCase(activeCase.id, patch);

      if (bothDone) {
        await updateMatchStatus(activeCase.matchId, 'recovered');
        if (isClaimant) {
          await updateOwnReportStatus(activeCase.lostReportId, 'recovered').catch(() => undefined);
        }
        if (isFinder) {
          await updateOwnReportStatus(activeCase.foundReportId, 'recovered').catch(() => undefined);
        }
        const plans = await planNotificationsWithAgent({
          event: 'item_recovered',
          lostOwnerId: activeCase.claimantId,
          foundOwnerId: activeCase.finderId,
          itemTitle: activeCase.itemTitle,
          entityId: activeCase.id,
        });
        await createNotifications(plans);
      } else {
        // Update own report if confirming
        if (confirmAsClaimant && isClaimant) {
          await updateOwnReportStatus(activeCase.lostReportId, 'recovered').catch(() => undefined);
        } else if (confirmAsFinder && isFinder) {
          await updateOwnReportStatus(activeCase.foundReportId, 'recovered').catch(() => undefined);
        }
        const plans = await planNotificationsWithAgent({
          event: 'handover_scheduled',
          lostOwnerId: activeCase.claimantId,
          foundOwnerId: activeCase.finderId,
          itemTitle: activeCase.itemTitle,
          entityId: activeCase.id,
          location: 'Handover confirmed by one party — awaiting your confirmation',
        });
        await createNotifications(plans);
      }

      setCases((prev) =>
        prev.map((c) => (c.id === activeCase.id ? { ...c, ...patch } : c)),
      );
      setConfirmHandover(false);
      notify(
        'success',
        bothDone ? 'Recovery completed' : 'Handover confirmation recorded',
        bothDone
          ? 'Both parties confirmed receipt. Case is now completed!'
          : 'Waiting for the other participant to confirm receipt.',
      );
    } catch (err) {
      notify('error', 'Could not confirm handover', parseFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase || !messageText.trim()) return;
    if (activeCase.isDemo) {
      setMessages((prev) => [
        ...prev,
        {
          id: `demo_${Date.now()}`,
          caseId: activeCase.id,
          senderId: 'demo-you',
          senderName: profile?.displayName || 'You (Demo preview)',
          body: messageText.trim(),
          createdAt: Date.now(),
        },
      ]);
      setMessageText('');
      return;
    }
    try {
      await sendRecoveryMessage(
        activeCase.id,
        profile?.displayName || user?.displayName || 'Participant',
        messageText.trim(),
      );
      setMessageText('');
      const refreshed = await fetchRecoveryMessages(activeCase.id);
      setMessages(refreshed);
    } catch (err) {
      notify('error', 'Message failed', parseFriendlyError(err));
    }
  };

  const handleAskCoordinator = async () => {
    if (!activeCase || !user?.emailVerified) {
      notify('info', 'Verified sign-in required', 'Sign in with a verified account to invoke the Recovery Coordinator Agent.');
      return;
    }
    setBusyAdvice(true);
    try {
      const rec = await recommendRecoveryWithAI({
        itemTitle: activeCase.itemTitle,
        currentStep: activeCase.currentStep,
        handoverMethod: method,
        handoverLocation,
        campus: profile?.campus,
        claimantConfirmed: activeCase.claimantConfirmedHandover,
        finderConfirmed: activeCase.finderConfirmedHandover,
      });
      setAdviceChecklist(rec.safetyChecklist);
      if (!activeCase.isDemo && !isCompleted) {
        await updateRecoveryCase(activeCase.id, { nextActionAdvice: rec.nextAction }).catch(
          () => undefined,
        );
        setCases((prev) =>
          prev.map((c) => (c.id === activeCase.id ? { ...c, nextActionAdvice: rec.nextAction } : c)),
        );
      }
      notify('success', 'Recovery guidance updated', rec.nextAction);
    } catch (err) {
      notify('error', 'AI coordinator error', parseFriendlyError(err));
    } finally {
      setBusyAdvice(false);
    }
  };

  const canCurrentUserConfirm = Boolean(
    activeCase &&
      !activeCase.isDemo &&
      !isCompleted &&
      ((isClaimant && !activeCase.claimantConfirmedHandover) ||
        (isFinder && !activeCase.finderConfirmedHandover)),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            7-step guided handover · Consent-gated privacy
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Recovery workflow
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5A665E]">
            Coordinate safe campus pick-ups via security desks or public hubs. Personal emails and phone numbers stay hidden unless you explicitly opt in.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#DDE5DF] bg-[#F8FAF7] p-1 self-start sm:self-auto shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => {
                setDataset('live');
                if (cases[0]) setSelectedId(cases[0].id);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                dataset === 'live' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
              }`}
            >
              My cases ({cases.length})
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setDataset('demo');
              setSelectedId(DEMO_RECOVERY_CASES[0].id);
            }}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              dataset === 'demo' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
            }`}
          >
            Demo walkthrough
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
      ) : list.length === 0 ? (
        <EmptyState
          title="No active recovery cases yet"
          description="Recovery cases start automatically when ownership verification is initiated on a match inside the AI Match Centre."
          actionLabel="Open Match Centre"
          onAction={() => onNavigate('matches')}
          secondaryLabel="Preview demo case"
          onSecondary={() => {
            setDataset('demo');
            setSelectedId(DEMO_RECOVERY_CASES[0].id);
          }}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <aside className="space-y-2.5 lg:col-span-4">
            {list.map((c) => {
              const idx = RECOVERY_STEPS.findIndex((s) => s.key === c.currentStep);
              const selected = activeCase?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`block w-full rounded-xl border p-4 text-left transition-colors ${
                    selected
                      ? 'border-[#285943] bg-[#F8FAF7]'
                      : 'border-[#E3EAE4] bg-white hover:border-[#B8CBBF]'
                  }`}
                >
                  <p className="truncate text-sm font-semibold text-[#303A33]">{c.itemTitle}</p>
                  <p className="mt-1 flex items-center justify-between text-xs text-[#5A665E]">
                    <span>{RECOVERY_STEPS[Math.max(0, idx)]?.shortLabel}</span>
                    <span className="font-mono text-[#285943] tabular-nums">
                      Step {idx + 1}/7
                    </span>
                  </p>
                  {c.isDemo ? (
                    <p className="mt-1 text-[11px] text-[#5A665E]">Demo sample walkthrough</p>
                  ) : null}
                </button>
              );
            })}
          </aside>

          {activeCase ? (
            <div className="space-y-6 lg:col-span-8">
              {/* 7-Step Progress Timeline */}
              <section className="rounded-2xl border border-[#E3EAE4] bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-[#285943]">
                      {activeCase.isDemo ? 'Demo recovery case' : `Case ${activeCase.id.slice(0, 14)}`}
                    </p>
                    <h2 className="mt-1 text-xl font-bold text-[#303A33]">
                      {activeCase.itemTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleAskCoordinator}
                    disabled={busyAdvice}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-[#F8FAF7] px-3 py-1.5 text-xs font-medium text-[#173728] hover:bg-[#EDF4EE] disabled:opacity-60 whitespace-nowrap"
                  >
                    {busyAdvice ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Compass className="h-3.5 w-3.5 text-[#285943]" aria-hidden="true" />
                    )}
                    <span>{busyAdvice ? 'Generating…' : 'AI next-step advice'}</span>
                  </button>
                </div>

                <ol className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-7">
                  {RECOVERY_STEPS.map((s, idx) => {
                    const done = idx < currentIdx || isCompleted;
                    const current = idx === currentIdx && !isCompleted;
                    return (
                      <li key={s.key} className="flex items-center gap-2.5 sm:flex-col sm:items-start sm:gap-1.5">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold tabular-nums ${
                            done
                              ? 'bg-[#285943] text-white'
                              : current
                                ? 'border-2 border-[#285943] bg-[#EDF4EE] text-[#173728]'
                                : 'border border-[#D4DFD7] bg-white text-[#8E9B92]'
                          }`}
                        >
                          {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
                        </span>
                        <span
                          className={`text-[11px] leading-tight ${
                            done || current ? 'font-medium text-[#303A33]' : 'text-[#8E9B92]'
                          }`}
                        >
                          {s.shortLabel}
                        </span>
                      </li>
                    );
                  })}
                </ol>

                {activeCase.nextActionAdvice ? (
                  <div className="mt-5 rounded-xl border border-[#DCE9DF] bg-[#F8FAF7] p-4 text-xs text-[#303A33]">
                    <p className="font-semibold text-[#285943]">Recovery Coordinator guidance</p>
                    <p className="mt-1 leading-relaxed">{activeCase.nextActionAdvice}</p>
                    {adviceChecklist.length > 0 ? (
                      <ul className="mt-2.5 space-y-1 text-[#5A665E]">
                        {adviceChecklist.map((item) => (
                          <li key={item} className="flex items-start gap-1.5">
                            <Check className="h-3.5 w-3.5 text-[#285943] shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {/* Handover Coordination Form */}
              <form
                onSubmit={handleSaveSchedule}
                className="space-y-4 rounded-2xl border border-[#E3EAE4] bg-white p-6"
              >
                <h3 className="text-base font-semibold text-[#303A33]">Safe handover schedule</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="ho-method" className="block text-xs font-medium text-[#303A33]">
                      Handover method
                    </label>
                    <select
                      id="ho-method"
                      disabled={isCompleted}
                      value={method}
                      onChange={(e) => setMethod(e.target.value as HandoverMethod)}
                      className="mt-1 w-full rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33]"
                    >
                      <option value="security_desk">Campus security desk</option>
                      <option value="campus_hub">Student union desk</option>
                      <option value="public_meetup">Daytime public meetup</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="ho-loc" className="block text-xs font-medium text-[#303A33]">
                      Pickup location
                    </label>
                    <input
                      id="ho-loc"
                      type="text"
                      list="ho-locations"
                      disabled={isCompleted}
                      maxLength={200}
                      value={handoverLocation}
                      onChange={(e) => setHandoverLocation(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CFDAD1] px-3 py-2 text-xs text-[#303A33]"
                    />
                    <datalist id="ho-locations">
                      {CAMPUS_LOCATIONS.map((loc) => (
                        <option key={loc} value={loc} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label htmlFor="ho-time" className="block text-xs font-medium text-[#303A33]">
                      Proposed date &amp; time
                    </label>
                    <input
                      id="ho-time"
                      type="text"
                      disabled={isCompleted}
                      maxLength={60}
                      value={handoverTime}
                      onChange={(e) => setHandoverTime(e.target.value)}
                      placeholder="e.g. Tomorrow 3:00 PM"
                      className="mt-1 w-full rounded-lg border border-[#CFDAD1] px-3 py-2 text-xs text-[#303A33]"
                    />
                  </div>
                </div>

                {!isCompleted ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg border border-[#285943] bg-white px-4 py-2 text-xs font-semibold text-[#285943] hover:bg-[#EDF4EE] disabled:opacity-60"
                    >
                      {saving ? 'Saving…' : 'Update handover plan'}
                    </button>

                    {canCurrentUserConfirm ? (
                      <button
                        type="button"
                        onClick={() => setConfirmHandover(true)}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#285943] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f4634]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {isClaimant && !activeCase.claimantConfirmedHandover
                            ? 'Confirm item received'
                            : 'Confirm item handed over'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-xs font-semibold text-[#285943]">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Both parties confirmed handover. Recovery completed and locked.</span>
                  </p>
                )}

                <div className="grid grid-cols-2 gap-3 border-t border-[#EDF2EE] pt-4 text-xs text-[#5A665E]">
                  <p>
                    Owner receipt:{' '}
                    <strong className={activeCase.claimantConfirmedHandover ? 'text-[#285943]' : 'text-[#303A33]'}>
                      {activeCase.claimantConfirmedHandover ? 'Confirmed' : 'Pending'}
                    </strong>
                  </p>
                  <p>
                    Finder return:{' '}
                    <strong className={activeCase.finderConfirmedHandover ? 'text-[#285943]' : 'text-[#303A33]'}>
                      {activeCase.finderConfirmedHandover ? 'Confirmed' : 'Pending'}
                    </strong>
                  </p>
                </div>
              </form>

              {/* Consent-gated contact sharing */}
              <section className="rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] p-6 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#303A33]">
                  <Lock className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                  <span>Consent-gated contact details</span>
                </div>
                <p className="text-xs text-[#5A665E]">
                  Personal emails and phone numbers are never shared automatically. Opt in only if you want your verified counterpart to reach you directly.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-[#E3EAE4] bg-white p-3.5">
                    <p className="font-medium text-[#303A33]">Claimant contact</p>
                    <p className="mt-1 text-[#5A665E]">
                      {activeCase.claimantContactConsent && activeCase.sharedClaimantContact
                        ? activeCase.sharedClaimantContact
                        : 'Hidden (consent not granted)'}
                    </p>
                    {isClaimant && !activeCase.isDemo && !isCompleted ? (
                      <button
                        type="button"
                        onClick={() => handleToggleConsent('claimant')}
                        className="mt-2 font-medium text-[#285943] hover:underline"
                      >
                        {activeCase.claimantContactConsent ? 'Revoke consent' : 'Share my contact'}
                      </button>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-[#E3EAE4] bg-white p-3.5">
                    <p className="font-medium text-[#303A33]">Finder contact</p>
                    <p className="mt-1 text-[#5A665E]">
                      {activeCase.finderContactConsent && activeCase.sharedFinderContact
                        ? activeCase.sharedFinderContact
                        : 'Hidden (consent not granted)'}
                    </p>
                    {isFinder && !activeCase.isDemo && !isCompleted ? (
                      <button
                        type="button"
                        onClick={() => handleToggleConsent('finder')}
                        className="mt-2 font-medium text-[#285943] hover:underline"
                      >
                        {activeCase.finderContactConsent ? 'Revoke consent' : 'Share my contact'}
                      </button>
                    ) : null}
                  </div>
                </div>
              </section>

              {/* Safe In-App Messages */}
              <section className="rounded-2xl border border-[#E3EAE4] bg-white p-6 space-y-4">
                <h3 className="text-base font-semibold text-[#303A33]">
                  In-app coordination messages
                </h3>
                <div className="max-h-60 space-y-3 overflow-y-auto rounded-xl border border-[#EDF2EE] bg-[#F8FAF7] p-4">
                  {messages.length === 0 ? (
                    <p className="text-xs text-[#5A665E]">
                      No messages yet. Coordinate pickup timing here without exposing personal phone numbers.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      const mine = msg.senderId === user?.uid || msg.senderId === 'demo-you';
                      return (
                        <div
                          key={msg.id}
                          className={`rounded-lg border p-3 text-xs ${
                            mine
                              ? 'ml-8 border-[#C5D8C9] bg-[#EDF4EE]'
                              : 'mr-8 border-[#E3EAE4] bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#5A665E]">
                            <span className="font-semibold text-[#303A33]">{msg.senderName}</span>
                            <span className="font-mono tabular-nums">
                              {formatRelativeTimestamp(msg.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 leading-relaxed text-[#303A33]">{msg.body}</p>
                        </div>
                      );
                    })
                  )}
                </div>

                {!isCompleted ? (
                  <form onSubmit={handleSendMessage} className="flex gap-2">
                    <input
                      type="text"
                      maxLength={1000}
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      placeholder="Write a coordination message (e.g. drop-off ticket number or pickup time)…"
                      aria-label="Coordination message"
                      className="flex-1 rounded-lg border border-[#CFDAD1] px-3.5 py-2 text-sm text-[#303A33]"
                    />
                    <button
                      type="submit"
                      disabled={!messageText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634] disabled:opacity-50 whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Send</span>
                    </button>
                  </form>
                ) : null}
              </section>
            </div>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={confirmHandover}
        title="Confirm item handover?"
        description="Confirm only after the item has physically been received or handed over at the agreed pickup point. Once both parties confirm, the case is locked as completed."
        confirmLabel="Confirm handover"
        busy={saving}
        onConfirm={handleConfirmHandover}
        onCancel={() => setConfirmHandover(false)}
      />
    </div>
  );
}
