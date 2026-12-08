import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Compass,
  GitCompare,
  Handshake,
  PackageCheck,
  PlusCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  EmptyState,
  ItemImage,
  confidenceTone,
  formatRelativeTimestamp,
  formatShortDate,
  matchStatusLabel,
  reportStatusLabel,
} from '../components/ui/Primitives.tsx';
import {
  fetchUserMatches,
  fetchUserRecoveryCases,
  fetchUserReports,
} from '../lib/firestoreService.ts';
import { RECOVERY_STEPS } from '../shared/types.ts';
import type {
  AppView,
  ItemReport,
  PotentialMatch,
  RecoveryCase,
} from '../shared/types.ts';

interface DashboardPageProps {
  onNavigate: (view: AppView) => void;
  onSelectItem: (item: ItemReport) => void;
  onOpenMatch: (matchId: string) => void;
  onOpenRecovery: (caseId: string) => void;
}

export function DashboardPage({
  onNavigate,
  onSelectItem,
  onOpenMatch,
  onOpenRecovery,
}: DashboardPageProps) {
  const { user, profile, notifications, unreadCount } = useAuth();
  const [reports, setReports] = useState<ItemReport[]>([]);
  const [matches, setMatches] = useState<PotentialMatch[]>([]);
  const [cases, setCases] = useState<RecoveryCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    let active = true;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const [r, m, c] = await Promise.all([
          fetchUserReports(uid!),
          fetchUserMatches(uid!),
          fetchUserRecoveryCases(uid!),
        ]);
        if (!active) return;
        setReports(r);
        setMatches(m);
        setCases(c);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const firstName = (profile?.displayName || user?.displayName || 'there').split(' ')[0];
  const lostCount = reports.filter((r) => r.type === 'lost').length;
  const foundCount = reports.filter((r) => r.type === 'found').length;
  const activeMatches = matches.filter((m) => m.status !== 'rejected');
  const recoveredCount =
    reports.filter((r) => r.status === 'recovered').length +
    cases.filter((c) => c.currentStep === 'recovery_completed').length;

  return (
    <div className="space-y-10">
      {/* Welcome header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            {profile?.campus || 'Campus workspace'}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Welcome back, {firstName}
          </h1>
          <p className="mt-1.5 text-sm text-[#5A665E]">
            Track your reports, review AI match confidence scores, and coordinate verified handovers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('report-lost')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            <span>Report lost</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('report-found')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7] transition-colors whitespace-nowrap"
          >
            <PackageCheck className="h-4 w-4 text-[#285943]" aria-hidden="true" />
            <span>Report found</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7] transition-colors whitespace-nowrap"
          >
            <Compass className="h-4 w-4 text-[#5A665E]" aria-hidden="true" />
            <span>Browse items</span>
          </button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          Could not refresh all records right now. Try reloading the page.
        </div>
      ) : null}

      {/* Overview KPI strip (clean flat dividers, tabular numerals) */}
      <section aria-label="Overview statistics" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Reported lost', value: lostCount, sub: 'Active & past items' },
          { label: 'Reported found', value: foundCount, sub: 'Items turned in' },
          { label: 'Potential matches', value: activeMatches.length, sub: 'AI ranked pairs', highlight: activeMatches.length > 0 },
          { label: 'Recoveries', value: recoveredCount, sub: 'Completed handovers', highlight: recoveredCount > 0 },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-[#E3EAE4] bg-white p-5">
            <p className="text-xs font-medium text-[#5A665E]">{stat.label}</p>
            {loading ? (
              <div className="mt-2 h-8 w-12 rounded bg-[#EDF2EE] animate-pulse" />
            ) : (
              <p
                className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${
                  stat.highlight ? 'text-[#285943]' : 'text-[#303A33]'
                }`}
              >
                {stat.value}
              </p>
            )}
            <p className="mt-1 text-xs text-[#5A665E]">{stat.sub}</p>
          </div>
        ))}
      </section>

      {/* Main 2-column grid: Matches + Reports on left, Recovery + Notifications on right */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-8">
          {/* AI Potential Matches */}
          <section>
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <GitCompare className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-[#303A33]">AI potential matches</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('matches')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#285943] hover:underline underline-offset-4 whitespace-nowrap"
              >
                <span>Open Match Centre</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4">
              {loading ? (
                <div className="h-32 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
              ) : activeMatches.length === 0 ? (
                <EmptyState
                  title="No personal matches detected yet"
                  description="When you submit a lost or found report, Gemini automatically compares photos, notes, campus location, and timing against live opposite-type reports."
                  actionLabel="Explore demo matches"
                  onAction={() => onNavigate('matches')}
                  secondaryLabel="Report a lost item"
                  onSecondary={() => onNavigate('report-lost')}
                />
              ) : (
                <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white">
                  {activeMatches.slice(0, 4).map((m) => {
                    const st = matchStatusLabel(m.status);
                    return (
                      <div
                        key={m.id}
                        className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="flex -space-x-2 shrink-0">
                            <ItemImage
                              src={m.lostImageUrl}
                              alt={m.lostTitle || 'Lost item'}
                              className="h-12 w-12 rounded-lg border-2 border-white"
                            />
                            <ItemImage
                              src={m.foundImageUrl}
                              alt={m.foundTitle || 'Found item'}
                              className="h-12 w-12 rounded-lg border-2 border-white"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#303A33]">
                              {m.lostTitle || 'Lost item'} ↔ {m.foundTitle || 'Found item'}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#5A665E]">
                              <span className={`font-mono font-semibold tabular-nums ${confidenceTone(m.confidenceLabel)}`}>
                                {m.overallScore}%
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className={confidenceTone(m.confidenceLabel)}>{m.confidenceLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className={st.tone}>{st.text}</span>
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenMatch(m.id)}
                          className="rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-1.5 text-xs font-medium text-[#303A33] hover:bg-[#F8FAF7] transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                        >
                          View match
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Recent User Reports */}
          <section>
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-[#303A33]">Your recent reports</h2>
              <span className="font-mono text-xs text-[#5A665E] tabular-nums">
                {reports.length} total
              </span>
            </div>

            <div className="mt-4">
              {loading ? (
                <div className="space-y-3">
                  <div className="h-16 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
                  <div className="h-16 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] animate-pulse" />
                </div>
              ) : reports.length === 0 ? (
                <EmptyState
                  title="You haven’t submitted any reports yet"
                  description="Start with a lost or found report. Our Image Intelligence Agent extracts structured visual attributes directly from your photo."
                  actionLabel="Report a lost item"
                  onAction={() => onNavigate('report-lost')}
                  secondaryLabel="I found something"
                  onSecondary={() => onNavigate('report-found')}
                />
              ) : (
                <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white">
                  {reports.slice(0, 6).map((item) => {
                    const st = reportStatusLabel(item.status);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectItem(item)}
                        className="flex w-full items-center gap-4 p-4 text-left hover:bg-[#F8FAF7] transition-colors"
                      >
                        <ItemImage
                          src={item.imageUrls[0]}
                          alt={item.title}
                          category={item.category}
                          className="h-14 w-16 rounded-lg shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs text-[#5A665E]">
                            <span className={`font-semibold ${item.type === 'found' ? 'text-[#285943]' : 'text-[#303A33]'}`}>
                              {item.type === 'found' ? 'Found' : 'Lost'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className={st.tone}>{st.text}</span>
                          </div>
                          <p className="mt-1 truncate text-sm font-semibold text-[#303A33]">
                            {item.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[#5A665E]">
                            {item.location} · {formatShortDate(item.eventDate)}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 text-[#8E9B92] shrink-0" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Right rail: Recovery progress & Notifications */}
        <div className="space-y-8 lg:col-span-4">
          <section className="rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Handshake className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[#303A33]">Recovery progress</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('recovery')}
                className="text-xs font-medium text-[#285943] hover:underline"
              >
                All cases
              </button>
            </div>

            {cases.length === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-[#5A665E]">
                No active handover cases. Once ownership verification starts on a match, its 7-step recovery timeline appears here.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {cases.slice(0, 3).map((c) => {
                  const idx = RECOVERY_STEPS.findIndex((s) => s.key === c.currentStep);
                  const stepNum = idx >= 0 ? idx + 1 : 1;
                  const pct = Math.round((stepNum / RECOVERY_STEPS.length) * 100);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onOpenRecovery(c.id)}
                      className="block w-full rounded-lg border border-[#E3EAE4] bg-white p-3.5 text-left hover:border-[#B8CBBF] transition-colors"
                    >
                      <p className="truncate text-sm font-semibold text-[#303A33]">{c.itemTitle}</p>
                      <p className="mt-1 flex items-center justify-between text-xs text-[#5A665E]">
                        <span>{RECOVERY_STEPS[Math.max(0, idx)]?.label}</span>
                        <span className="font-mono tabular-nums text-[#285943]">
                          {stepNum}/7
                        </span>
                      </p>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#DCE9DF]">
                        <div
                          className="h-full rounded-full bg-[#285943] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-[#E3EAE4] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-[#303A33]">
                  Notifications{unreadCount > 0 ? ` (${unreadCount})` : ''}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-medium text-[#285943] hover:underline"
              >
                View all
              </button>
            </div>

            {notifications.length === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-[#5A665E]">
                You&apos;re all caught up. Alerts for detected matches, verification requests, and handover updates will show here in real time.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#EDF2EE]">
                {notifications.slice(0, 4).map((n) => (
                  <li key={n.id} className="py-3 first:pt-1 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className={`text-xs leading-snug ${n.read ? 'text-[#5A665E]' : 'font-semibold text-[#303A33]'}`}>
                        {n.title}
                      </p>
                      <span className="shrink-0 font-mono text-[11px] text-[#8E9B92] tabular-nums">
                        {formatRelativeTimestamp(n.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#5A665E] line-clamp-2">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
