import { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, List, Search, X } from 'lucide-react';
import {
  EmptyState,
  ItemImage,
  SkeletonCard,
  formatShortDate,
  reportStatusLabel,
} from '../components/ui/Primitives.tsx';
import { DEMO_REPORTS } from '../lib/demoData.ts';
import { fetchPublicReports } from '../lib/firestoreService.ts';
import { ITEM_CATEGORIES } from '../shared/types.ts';
import type { AppView, ItemReport } from '../shared/types.ts';

interface ExplorePageProps {
  onSelectItem: (item: ItemReport) => void;
  onNavigate: (view: AppView) => void;
}

export function ExplorePage({ onSelectItem, onNavigate }: ExplorePageProps) {
  const [liveReports, setLiveReports] = useState<ItemReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataset, setDataset] = useState<'live' | 'demo'>('live');
  const [typeFilter, setTypeFilter] = useState<'all' | 'lost' | 'found'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [locationFilter, setLocationFilter] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<'all' | '1d' | '7d' | '30d'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const list = await fetchPublicReports(80);
        if (!active) return;
        setLiveReports(list);
        if (list.length === 0) setDataset('demo');
      } catch {
        if (!active) return;
        setDataset('demo');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const baseList = dataset === 'live' ? liveReports : DEMO_REPORTS;

  const uniqueLocations = useMemo(() => {
    const set = new Set(baseList.map((r) => r.location).filter(Boolean));
    return Array.from(set).sort();
  }, [baseList]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const maxAgeMs =
      dateFilter === '1d'
        ? 86_400_000 * 2
        : dateFilter === '7d'
          ? 86_400_000 * 7
          : dateFilter === '30d'
            ? 86_400_000 * 30
            : Infinity;

    return baseList.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (locationFilter && item.location !== locationFilter) return false;
      if (dateFilter !== 'all') {
        const ms = Date.parse(`${item.eventDate}T12:00:00Z`);
        if (!Number.isNaN(ms) && now - ms > maxAgeMs) return false;
      }
      if (q) {
        const haystack = [
          item.title,
          item.publicDescription,
          item.location,
          item.campus,
          item.category,
          item.aiAttributes?.brand || '',
          item.aiAttributes?.primaryColor || '',
          ...(item.aiAttributes?.tags || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [baseList, typeFilter, categoryFilter, locationFilter, dateFilter, searchQuery]);

  const hasFilters =
    typeFilter !== 'all' ||
    categoryFilter !== 'all' ||
    locationFilter !== '' ||
    dateFilter !== 'all' ||
    searchQuery.trim() !== '';

  const resetFilters = () => {
    setTypeFilter('all');
    setCategoryFilter('all');
    setLocationFilter('');
    setDateFilter('all');
    setSearchQuery('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            Explore items
          </h1>
          <p className="mt-1.5 text-sm text-[#5A665E]">
            {dataset === 'live'
              ? 'Public community reports from Cloud Firestore. Sensitive distinguishing marks and contacts are withheld.'
              : 'Viewing clearly labelled demo sample records. Switch to Live reports to browse real user submissions.'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Dataset selector"
          className="inline-flex rounded-lg border border-[#DDE5DF] bg-[#F8FAF7] p-1 self-start sm:self-auto shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={dataset === 'live'}
            onClick={() => setDataset('live')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              dataset === 'live' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
            }`}
          >
            Live reports ({liveReports.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dataset === 'demo'}
            onClick={() => setDataset('demo')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              dataset === 'demo' ? 'bg-[#285943] text-white' : 'text-[#5A665E] hover:text-[#303A33]'
            }`}
          >
            Demo samples ({DEMO_REPORTS.length})
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="space-y-3 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A665E]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by item, colour, material, building, or keyword…"
              aria-label="Search reported items"
              className="w-full rounded-lg border border-[#CFDAD1] bg-white py-2.5 pl-10 pr-4 text-sm text-[#303A33] placeholder:text-[#8E9B92]"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-[#CFDAD1] bg-white p-1">
              {(['all', 'lost', 'found'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                    typeFilter === t
                      ? 'bg-[#DCE9DF] text-[#173728]'
                      : 'text-[#5A665E] hover:text-[#303A33]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg border border-[#CFDAD1] bg-white p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'grid' ? 'bg-[#DCE9DF] text-[#173728]' : 'text-[#5A665E] hover:text-[#303A33]'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`rounded-md p-1.5 transition-colors ${
                  viewMode === 'list' ? 'bg-[#DCE9DF] text-[#173728]' : 'text-[#5A665E] hover:text-[#303A33]'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33]"
          >
            <option value="all">All categories</option>
            {ITEM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by location"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33]"
          >
            <option value="">All campus locations</option>
            {uniqueLocations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as 'all' | '1d' | '7d' | '30d')}
            className="rounded-lg border border-[#CFDAD1] bg-white px-3 py-2 text-xs font-medium text-[#303A33]"
          >
            <option value="all">Any date</option>
            <option value="1d">Last 24–48 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>

        <div className="flex items-center justify-between text-xs text-[#5A665E]">
          <span className="font-mono tabular-nums">
            Showing {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
            {dataset === 'demo' ? ' · Demo sample data' : ''}
          </span>
          {hasFilters ? (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-medium text-[#285943] hover:underline"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear filters</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={
            dataset === 'live' && liveReports.length === 0
              ? 'No live reports submitted yet'
              : 'No items match your current filters'
          }
          description={
            dataset === 'live' && liveReports.length === 0
              ? 'Be the first to report a lost or found belonging, or inspect the isolated demo samples to see how discovery works.'
              : 'Try clearing a filter or broadening your search terms.'
          }
          actionLabel={hasFilters ? 'Reset filters' : 'Report a lost item'}
          onAction={hasFilters ? resetFilters : () => onNavigate('report-lost')}
          secondaryLabel={dataset === 'live' ? 'View demo samples' : undefined}
          onSecondary={dataset === 'live' ? () => setDataset('demo') : undefined}
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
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
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A665E]">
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
                        <span>Demo</span>
                      </>
                    ) : null}
                  </div>
                  <h2 className="mt-2 text-base font-semibold text-[#303A33] group-hover:text-[#285943] transition-colors line-clamp-1">
                    {item.title}
                  </h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#5A665E] line-clamp-2">
                    {item.publicDescription}
                  </p>
                  <div className="mt-auto pt-4 flex items-center justify-between gap-2 border-t border-[#EDF2EE] text-xs text-[#5A665E]">
                    <span className="truncate">{item.location}</span>
                    <span className={`shrink-0 ${st.tone}`}>{formatShortDate(item.eventDate)}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-[#E3EAE4] rounded-xl border border-[#E3EAE4] bg-white">
          {filtered.map((item) => {
            const st = reportStatusLabel(item.status);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item)}
                className="flex w-full flex-col gap-4 p-4 text-left hover:bg-[#F8FAF7] transition-colors sm:flex-row sm:items-center"
              >
                <ItemImage
                  src={item.imageUrls[0]}
                  alt={item.title}
                  category={item.category}
                  className="h-24 w-full rounded-lg sm:h-20 sm:w-28 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5A665E]">
                    <span className={`font-semibold ${item.type === 'found' ? 'text-[#285943]' : 'text-[#303A33]'}`}>
                      {item.type === 'found' ? 'Found' : 'Lost'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className={st.tone}>{st.text}</span>
                    {item.isDemo ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Demo sample</span>
                      </>
                    ) : null}
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-[#303A33]">{item.title}</h2>
                  <p className="mt-0.5 text-sm text-[#5A665E] line-clamp-1">{item.publicDescription}</p>
                </div>
                <div className="shrink-0 text-left text-xs text-[#5A665E] sm:text-right">
                  <p className="font-medium text-[#303A33]">{item.location}</p>
                  <p className="mt-0.5 font-mono tabular-nums">{formatShortDate(item.eventDate)}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
