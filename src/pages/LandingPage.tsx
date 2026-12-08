import { useEffect, useState } from 'react';
import { ArrowRight, Check, Lock, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { PublicHeader, SiteFooter } from '../components/layout/AppShell.tsx';
import { ItemImage, SkeletonCard, formatShortDate, reportStatusLabel } from '../components/ui/Primitives.tsx';
import { BRAND_ASSETS, DEMO_REPORTS } from '../lib/demoData.ts';
import { fetchPublicPlatformCounts, fetchPublicReports } from '../lib/firestoreService.ts';
import type { AppView, ItemReport } from '../shared/types.ts';

interface LandingPageProps {
  onNavigate: (view: AppView, anchor?: string) => void;
  onSelectItem: (item: ItemReport) => void;
}

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Report with AI photo analysis',
    description:
      'Upload a photo or write a short note. Our Image Intelligence Agent extracts object type, colour, material, and brand while reminding finders to keep private marks hidden.',
  },
  {
    num: '02',
    title: 'Explainable AI matching',
    description:
      'Every new report is compared against opposite-type listings across five weighted dimensions: visual appearance, description, location, time window, and attributes.',
  },
  {
    num: '03',
    title: 'Private ownership verification',
    description:
      'Before any contact details are revealed, our Verification Agent generates neutral questions from server-sealed private details and checks answers against up to 3 attempts.',
  },
  {
    num: '04',
    title: 'Safe campus handover',
    description:
      'Coordinate pickup at a campus security desk or public hub via in-app messaging. Personal contact info is shared only when you explicitly consent.',
  },
] as const;

export function LandingPage({ onNavigate, onSelectItem }: LandingPageProps) {
  const [liveReports, setLiveReports] = useState<ItemReport[]>([]);
  const [counts, setCounts] = useState({ totalLost: 0, totalFound: 0, totalRecovered: 0 });
  const [loading, setLoading] = useState(true);
  const [feedMode, setFeedMode] = useState<'live' | 'demo'>('live');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [reports, agg] = await Promise.all([
          fetchPublicReports(6),
          fetchPublicPlatformCounts(),
        ]);
        if (!active) return;
        setLiveReports(reports);
        setCounts(agg);
        if (reports.length === 0) {
          setFeedMode('demo');
        }
      } catch {
        if (!active) return;
        setFeedMode('demo');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const displayedItems = feedMode === 'live' ? liveReports.slice(0, 6) : DEMO_REPORTS.slice(0, 6);

  return (
    <div className="min-h-screen bg-white text-[#303A33]">
      <PublicHeader currentView="landing" onNavigate={onNavigate} />

      <main>
        {/* HERO SECTION — Split 2-column with items-stretch balanced photo */}
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 lg:px-8 lg:pb-24 lg:pt-20">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-sm font-medium text-[#285943]">
                Campus Lost &amp; Found · Built with Gemini &amp; Firebase
              </p>
              <h1 className="mt-4 text-[clamp(2.35rem,4.4vw,3.65rem)] font-bold leading-[1.08] tracking-tight text-[#303A33]">
                Lost something? Let&apos;s find it<span className="text-[#65D813]">.</span>
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-[#5A665E] sm:text-lg">
                findr. analyses photos, descriptions, campus locations, and timestamps to surface explainable matches, verify true ownership privately, and guide safe recovery.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => onNavigate('report-lost')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap"
                >
                  <span>Report a lost item</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('report-found')}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-5 py-3 text-sm font-semibold text-[#303A33] hover:bg-[#F8FAF7] transition-colors whitespace-nowrap"
                >
                  <span>I found something</span>
                </button>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#5A665E]">
                <span>Visual &amp; text matching</span>
                <span aria-hidden="true">·</span>
                <span>Sealed private verification</span>
                <span aria-hidden="true">·</span>
                <span>Zero public contact leaks</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[300px] overflow-hidden rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] lg:min-h-[430px]">
                <img
                  src={BRAND_ASSETS.heroCampus}
                  alt="Everyday campus belongings resting on a sunlit oak university library table: headphones, leather wallet, keys on a green woven lanyard, and a canvas backpack."
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#16211A]/80 via-[#16211A]/35 to-transparent p-5 sm:p-6">
                  <p className="text-xs font-medium text-[#DCE9DF]">
                    Main Library · Reading Room · Explainable match pipeline
                  </p>
                  <p className="mt-1 text-sm font-medium text-white">
                    Every match explains its exact score across appearance, notes, place, and time.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* ACTUAL APPLICATION STATISTICS STRIP (Full-width row below hero split) */}
          <div className="mt-14 grid grid-cols-2 gap-6 border-y border-[#E3EAE4] py-7 sm:grid-cols-4">
            <div>
              <p className="font-mono text-2xl font-semibold text-[#303A33] tabular-nums sm:text-3xl">
                {counts.totalLost}
              </p>
              <p className="mt-1 text-xs text-[#5A665E]">Live lost reports</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#303A33] tabular-nums sm:text-3xl">
                {counts.totalFound}
              </p>
              <p className="mt-1 text-xs text-[#5A665E]">Live found reports</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#285943] tabular-nums sm:text-3xl">
                {counts.totalRecovered}
              </p>
              <p className="mt-1 text-xs text-[#5A665E]">Verified recoveries</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#303A33] tabular-nums sm:text-3xl">
                5
              </p>
              <p className="mt-1 text-xs text-[#5A665E]">Weighted scoring signals</p>
            </div>
          </div>
        </section>

        {/* LIVE ACTIVITY SECTION — Strictly separates real reports from demo examples */}
        <section className="border-t border-[#E3EAE4] bg-[#F8FAF7] py-16 lg:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
                  Recently reported items
                </h2>
                <p className="mt-2 max-w-xl text-sm text-[#5A665E]">
                  {feedMode === 'live'
                    ? 'Live community listings stored in Cloud Firestore. Private marks and personal contact details are never displayed publicly.'
                    : 'Clearly labelled demo sample records illustrating realistic campus reports. Kept completely separate from live user submissions.'}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div
                  role="tablist"
                  aria-label="Activity feed dataset"
                  className="inline-flex rounded-lg border border-[#DDE5DF] bg-white p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={feedMode === 'live'}
                    onClick={() => setFeedMode('live')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedMode === 'live'
                        ? 'bg-[#285943] text-white'
                        : 'text-[#5A665E] hover:text-[#303A33]'
                    }`}
                  >
                    Live ({liveReports.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={feedMode === 'demo'}
                    onClick={() => setFeedMode('demo')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedMode === 'demo'
                        ? 'bg-[#285943] text-white'
                        : 'text-[#5A665E] hover:text-[#303A33]'
                    }`}
                  >
                    Demo samples
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('explore')}
                  className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-[#285943] hover:underline underline-offset-4 whitespace-nowrap"
                >
                  <span>Browse all</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {loading ? (
              <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : displayedItems.length === 0 ? (
              <div className="mt-8 rounded-2xl border border-[#E3EAE4] bg-white px-6 py-12 text-center">
                <h3 className="text-base font-semibold text-[#303A33]">No live campus reports yet</h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#5A665E]">
                  Submit the first lost or found report to trigger Gemini image intelligence and matching, or switch to Demo samples to preview realistic campus data.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('report-lost')}
                    className="rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634]"
                  >
                    Report a lost item
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedMode('demo')}
                    className="rounded-lg border border-[#D4DFD7] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
                  >
                    Preview demo samples
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {displayedItems.map((item) => {
                  const st = reportStatusLabel(item.status);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectItem(item)}
                      className="group flex flex-col overflow-hidden rounded-xl border border-[#E3EAE4] bg-white text-left transition-colors hover:border-[#B8CBBF]"
                    >
                      <ItemImage
                        src={item.imageUrls[0]}
                        alt={item.title}
                        category={item.category}
                        className="aspect-[4/3] w-full"
                        imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <div className="flex flex-1 flex-col p-5">
                        <div className="flex items-center gap-2 text-xs text-[#5A665E]">
                          <span
                            className={`font-semibold ${
                              item.type === 'found' ? 'text-[#285943]' : 'text-[#303A33]'
                            }`}
                          >
                            {item.type === 'found' ? 'Found' : 'Lost'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{item.category}</span>
                          {item.isDemo ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#5A665E]">Demo sample</span>
                            </>
                          ) : null}
                        </div>

                        <h3 className="mt-2 text-base font-semibold text-[#303A33] group-hover:text-[#285943] transition-colors line-clamp-1">
                          {item.title}
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-[#5A665E] line-clamp-2">
                          {item.publicDescription}
                        </p>

                        <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#EDF2EE] pt-3.5 text-xs text-[#5A665E] mt-4">
                          <span className="truncate">{item.location}</span>
                          <span className={`shrink-0 ${st.tone}`}>{formatShortDate(item.eventDate)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* HOW IT WORKS — Clean editorial 01–04 sequence */}
        <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-[#285943]">How it works</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
              From missing item to verified handover in four deliberate steps
            </h2>
            <p className="mt-3 text-base text-[#5A665E]">
              Five specialised workflows work together behind a calm interface — keeping humans in control of every ownership decision.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-x-10 gap-y-10 border-t border-[#E3EAE4] pt-10 md:grid-cols-2">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className="flex items-start gap-5">
                <span className="font-mono text-sm font-semibold text-[#285943] tabular-nums pt-0.5 shrink-0">
                  {step.num}.
                </span>
                <div>
                  <h3 className="text-lg font-semibold text-[#303A33]">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A665E]">{step.description}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Transparent scoring weights bar (adjacent proof) */}
          <div className="mt-14 rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] p-6 sm:p-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#303A33]">
                  Transparent, configurable match scoring
                </h3>
                <p className="mt-1 text-sm text-[#5A665E]">
                  No opaque percentages. Adjust the five scoring weights live inside the AI Match Centre.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('matches')}
                className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#EDF4EE] transition-colors whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                <span>Explore Match Centre</span>
              </button>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-5">
              {[
                { label: 'Visual similarity', pct: 35 },
                { label: 'Description match', pct: 25 },
                { label: 'Location proximity', pct: 15 },
                { label: 'Category & specs', pct: 15 },
                { label: 'Time window', pct: 10 },
              ].map((w) => (
                <div key={w.label}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-lg font-semibold text-[#285943] tabular-nums">
                      {w.pct}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#DCE9DF]">
                    <div
                      className="h-full rounded-full bg-[#285943]"
                      style={{ width: `${w.pct * 2.4}%`, maxWidth: '100%' }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-[#5A665E]">{w.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* TRUST & SAFETY SECTION */}
        <section id="trust-safety" className="border-t border-[#E3EAE4] bg-[#F8FAF7] py-16 lg:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="text-sm font-medium text-[#285943]">Trust &amp; safety</p>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
                  Designed so false claims never slip through
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-[#5A665E]">
                  Standard lost-and-found boards publish the very clues that make an item easy to steal. findr. separates public recognition from private proof at the database and server layer.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('verification')}
                  className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#285943] hover:underline underline-offset-4"
                >
                  <span>Try the interactive verification demo</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:col-span-7">
                <div className="rounded-xl border border-[#E3EAE4] bg-white p-6">
                  <Lock className="h-5 w-5 text-[#285943]" aria-hidden="true" />
                  <h3 className="mt-4 text-base font-semibold text-[#303A33]">
                    Isolated private details
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A665E]">
                    Unique scratches, interior contents, and personal contacts live in an owner-only subcollection enforced by Firestore Security Rules — never returned to public queries.
                  </p>
                </div>

                <div className="rounded-xl border border-[#E3EAE4] bg-white p-6">
                  <ShieldCheck className="h-5 w-5 text-[#285943]" aria-hidden="true" />
                  <h3 className="mt-4 text-base font-semibold text-[#303A33]">
                    Server-sealed verification rubrics
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A665E]">
                    Expected answers are encrypted server-side with AES-256-GCM before being evaluated by Gemini. Claimants see only neutral questions and non-leaking feedback, capped at 3 attempts.
                  </p>
                </div>

                <div className="sm:col-span-2 rounded-xl border border-[#E3EAE4] bg-white p-6">
                  <h3 className="text-base font-semibold text-[#303A33]">
                    Human-in-the-loop accountability
                  </h3>
                  <ul className="mt-3 grid grid-cols-1 gap-2.5 text-sm text-[#5A665E] sm:grid-cols-2">
                    <li className="flex items-start gap-2">
                      <Check className="h-4 w-4 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                      <span>AI assists review — never makes irreversible handovers alone</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-4 w-4 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                      <span>Manual escalation for borderline or disputed claims</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-4 w-4 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                      <span>Consent-gated contact sharing during handover</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Check className="h-4 w-4 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                      <span>Campus security desk &amp; admin moderation audit log</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FINAL CONVERSION CTA */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-[#C8D9CC] bg-[#285943] px-8 py-12 text-white sm:flex-row sm:items-center sm:px-12">
            <div className="max-w-xl">
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                Ready to reunite an item with its owner<span className="text-[#65D813]">?</span>
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#DCE9DF]">
                It takes under two minutes to upload a photo, let findr. extract attributes, and check for campus matches.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('report-lost')}
                className="rounded-lg bg-white px-5 py-3 text-sm font-semibold text-[#285943] hover:bg-[#F1F6F2] transition-colors whitespace-nowrap"
              >
                Report a lost item
              </button>
              <button
                type="button"
                onClick={() => onNavigate('report-found')}
                className="rounded-lg border border-white/35 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10 transition-colors whitespace-nowrap"
              >
                I found something
              </button>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter onNavigate={onNavigate} />
    </div>
  );
}
