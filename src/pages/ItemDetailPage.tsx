import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Flag,
  GitCompare,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  ConfirmDialog,
  ItemImage,
  formatShortDate,
  reportStatusLabel,
} from '../components/ui/Primitives.tsx';
import { matchReportsWithAI, planNotificationsWithAgent } from '../lib/api.ts';
import {
  createNotifications,
  deleteReport,
  fetchPublicReports,
  fetchReportPrivateDetails,
  flagReportForModeration,
  saveComputedMatches,
  updateOwnReportStatus,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import { DEFAULT_MATCHING_WEIGHTS } from '../shared/types.ts';
import type { AppView, ItemReport, ReportPrivateDetails } from '../shared/types.ts';

interface ItemDetailPageProps {
  item: ItemReport;
  onBack: () => void;
  onNavigate: (view: AppView) => void;
  onDeleted: () => void;
}

export function ItemDetailPage({ item, onBack, onNavigate, onDeleted }: ItemDetailPageProps) {
  const { user, isAdmin } = useAuth();
  const { notify } = useToast();
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [privateDetails, setPrivateDetails] = useState<ReportPrivateDetails | null>(null);
  const [scanning, setScanning] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagReason, setFlagReason] = useState('');
  const [flagging, setFlagging] = useState(false);

  const isOwner = Boolean(user && !item.isDemo && item.ownerId === user.uid);
  const canSeePrivate = Boolean(!item.isDemo && user?.emailVerified && (isOwner || isAdmin));

  useEffect(() => {
    if (!canSeePrivate) {
      setPrivateDetails(null);
      return;
    }
    let active = true;
    fetchReportPrivateDetails(item.id)
      .then((d) => {
        if (active) setPrivateDetails(d);
      })
      .catch(() => {
        if (active) setPrivateDetails(null);
      });
    return () => {
      active = false;
    };
  }, [item.id, canSeePrivate]);

  const handleRunMatchScan = async () => {
    if (item.isDemo) {
      onNavigate('matches');
      return;
    }
    if (!user?.emailVerified) {
      notify('error', 'Verified sign-in required', 'Please sign in with a verified email to run AI matching.');
      return;
    }
    setScanning(true);
    try {
      const all = await fetchPublicReports(40);
      const candidates = all.filter(
        (r) => r.id !== item.id && r.type !== item.type && r.status !== 'recovered' && r.status !== 'closed',
      );
      if (candidates.length === 0) {
        notify('info', 'No opposite-type reports yet', 'There are currently no active opposite-type live reports to compare.');
        return;
      }
      const computed = await matchReportsWithAI({
        sourceReport: item,
        candidates,
        weights: DEFAULT_MATCHING_WEIGHTS,
      });
      const saved = await saveComputedMatches(computed);
      if (saved.length > 0) {
        if (isOwner) await updateOwnReportStatus(item.id, 'matched');
        for (const m of saved.slice(0, 2)) {
          const plans = await planNotificationsWithAgent({
            event: 'match_created',
            lostOwnerId: m.lostOwnerId,
            foundOwnerId: m.foundOwnerId,
            itemTitle: m.lostTitle || m.foundTitle || item.title,
            entityId: m.id,
            score: m.overallScore,
          });
          await createNotifications(plans);
        }
        notify('success', `${saved.length} potential match${saved.length === 1 ? '' : 'es'} found`, 'Opening AI Match Centre.');
        onNavigate('matches');
      } else {
        notify('info', 'No plausible matches above threshold', 'We checked available campus reports and found no strong overlap yet.');
      }
    } catch (err) {
      notify('error', 'Matching failed', parseFriendlyError(err));
    } finally {
      setScanning(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteReport(item.id);
      notify('success', 'Report removed', `"${item.title}" has been deleted.`);
      setConfirmDelete(false);
      onDeleted();
    } catch (err) {
      notify('error', 'Delete failed', parseFriendlyError(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleFlag = async () => {
    if (flagReason.trim().length < 5) {
      notify('error', 'Add a brief reason', 'Please explain why this report should be reviewed by a campus admin.');
      return;
    }
    setFlagging(true);
    try {
      await flagReportForModeration(item.id, flagReason.trim());
      notify('success', 'Report flagged', 'Thank you. A campus administrator will review this listing.');
      setFlagOpen(false);
      onBack();
    } catch (err) {
      notify('error', 'Could not flag report', parseFriendlyError(err));
    } finally {
      setFlagging(false);
    }
  };

  const st = reportStatusLabel(item.status);
  const currentPhoto = item.imageUrls[activePhotoIdx] || item.imageUrls[0];

  return (
    <div className="space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-[#5A665E] hover:text-[#303A33] transition-colors"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Explore</span>
      </button>

      {item.isDemo ? (
        <div className="rounded-xl border border-[#D4DFD7] bg-[#F8FAF7] px-4 py-3 text-xs text-[#303A33]">
          <strong>Demo sample record</strong> — Clearly separated from real user submissions. Open Match Centre or Verification Agent to test live Gemini evaluation on this demo pair.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Photo column */}
        <div className="space-y-3 lg:col-span-6">
          <ItemImage
            src={currentPhoto}
            alt={item.title}
            category={item.category}
            className="aspect-[4/3] w-full rounded-2xl border border-[#E3EAE4]"
          />
          {item.imageUrls.length > 1 ? (
            <div className="flex gap-2.5 overflow-x-auto">
              {item.imageUrls.map((url, idx) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setActivePhotoIdx(idx)}
                  className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border transition-colors ${
                    idx === activePhotoIdx ? 'border-[#285943] ring-1 ring-[#285943]' : 'border-[#E3EAE4]'
                  }`}
                >
                  <ItemImage src={url} alt={`${item.title} photo ${idx + 1}`} className="h-full w-full" />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Detail column */}
        <div className="space-y-6 lg:col-span-6">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#5A665E]">
              <span className={`font-semibold ${item.type === 'found' ? 'text-[#285943]' : 'text-[#303A33]'}`}>
                {item.type === 'found' ? 'Found item' : 'Lost item'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{item.category}</span>
              <span aria-hidden="true">·</span>
              <span className={st.tone}>{st.text}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
              {item.title}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#5A665E]">
              {item.publicDescription}
            </p>
          </div>

          <dl className="divide-y divide-[#EDF2EE] border-y border-[#E3EAE4] text-sm">
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-[#5A665E]">Campus</dt>
              <dd className="text-right font-medium text-[#303A33]">{item.campus}</dd>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-[#5A665E]">{item.type === 'found' ? 'Found at' : 'Last seen'}</dt>
              <dd className="text-right font-medium text-[#303A33]">{item.location}</dd>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-[#5A665E]">Date &amp; time</dt>
              <dd className="text-right font-mono text-xs text-[#303A33] tabular-nums">
                {formatShortDate(item.eventDate)}
                {item.eventTime ? ` · ${item.eventTime}` : ''}
              </dd>
            </div>
            {item.type === 'found' && item.currentStorage ? (
              <div className="flex justify-between gap-4 py-3">
                <dt className="text-[#5A665E]">Held at</dt>
                <dd className="text-right font-medium text-[#285943]">{item.currentStorage}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-[#5A665E]">Reported by</dt>
              <dd className="text-right text-[#303A33]">{item.ownerName} (contact private)</dd>
            </div>
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-[#5A665E]">Handover preference</dt>
              <dd className="text-right text-[#303A33]">
                {item.contactPreference === 'security_desk'
                  ? 'Campus security desk'
                  : item.contactPreference === 'in_app'
                    ? 'In-app messaging only'
                    : 'Consent-gated email'}
              </dd>
            </div>
          </dl>

          {/* AI extracted attributes */}
          {item.aiAttributes ? (
            <div className="rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-4">
              <p className="text-xs font-semibold text-[#285943]">
                AI-extracted visual attributes
                {item.aiAttributes.confidence ? ` · ${item.aiAttributes.confidence}% confidence` : ''}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                {item.aiAttributes.objectType ? (
                  <div>
                    <dt className="text-[#5A665E]">Object</dt>
                    <dd className="font-medium text-[#303A33]">{item.aiAttributes.objectType}</dd>
                  </div>
                ) : null}
                {item.aiAttributes.brand ? (
                  <div>
                    <dt className="text-[#5A665E]">Brand</dt>
                    <dd className="font-medium text-[#303A33]">{item.aiAttributes.brand}</dd>
                  </div>
                ) : null}
                {item.aiAttributes.primaryColor ? (
                  <div>
                    <dt className="text-[#5A665E]">Colour</dt>
                    <dd className="font-medium text-[#303A33]">
                      {item.aiAttributes.primaryColor}
                      {item.aiAttributes.secondaryColor ? ` / ${item.aiAttributes.secondaryColor}` : ''}
                    </dd>
                  </div>
                ) : null}
                {item.aiAttributes.material ? (
                  <div>
                    <dt className="text-[#5A665E]">Material</dt>
                    <dd className="font-medium text-[#303A33]">{item.aiAttributes.material}</dd>
                  </div>
                ) : null}
                {item.aiAttributes.shape ? (
                  <div>
                    <dt className="text-[#5A665E]">Shape</dt>
                    <dd className="font-medium text-[#303A33]">{item.aiAttributes.shape}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}

          {/* Private ownership details (strictly owner/admin only) */}
          {canSeePrivate ? (
            <div className="rounded-xl border border-[#C5D8C9] bg-[#EDF4EE]/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#173728]">
                <Lock className="h-3.5 w-3.5 text-[#285943]" aria-hidden="true" />
                <span>Private verification notes (visible only to you &amp; admins)</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#303A33]">
                {privateDetails?.privateFeatures || 'No private distinguishing notes recorded for this report.'}
              </p>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] p-4 text-xs text-[#5A665E]">
              <ShieldCheck className="h-4 w-4 text-[#285943] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Personal contact info and sensitive identifying marks are withheld from public view. To claim a found item, submit a matching lost report and complete AI ownership verification.
              </span>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {item.isDemo ? (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('matches')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634]"
                >
                  <GitCompare className="h-4 w-4" aria-hidden="true" />
                  <span>Inspect in Match Centre</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('verification')}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2.5 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
                >
                  <ShieldCheck className="h-4 w-4 text-[#285943]" aria-hidden="true" />
                  <span>Try verification demo</span>
                </button>
              </>
            ) : isOwner ? (
              <>
                <button
                  type="button"
                  onClick={handleRunMatchScan}
                  disabled={scanning || item.status === 'recovered'}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] disabled:opacity-60"
                >
                  {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompare className="h-4 w-4" />}
                  <span>{scanning ? 'Scanning matches…' : 'Scan for AI matches'}</span>
                </button>
                {item.status !== 'recovered' ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete report</span>
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(item.type === 'found' ? 'report-lost' : 'report-found')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634]"
                >
                  <span>
                    {item.type === 'found'
                      ? 'Think this is yours? Submit lost report'
                      : 'Found this item? Submit found report'}
                  </span>
                </button>
                {user?.emailVerified && !item.flagged && item.status !== 'recovered' ? (
                  <button
                    type="button"
                    onClick={() => setFlagOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-xs font-medium text-[#5A665E] hover:text-red-700 hover:border-red-200"
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Flag listing</span>
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Flag dialog */}
      {flagOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17211A]/35 p-4"
          onClick={() => setFlagOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E3EAE4] bg-white p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-[#303A33]">Flag report for admin review</h3>
            <p className="text-xs leading-relaxed text-[#5A665E]">
              Report suspicious listings, exposed personal data (e.g. visible ID numbers), or spam.
            </p>
            <textarea
              rows={3}
              maxLength={400}
              value={flagReason}
              onChange={(e) => setFlagReason(e.target.value)}
              placeholder="Briefly describe the concern…"
              className="w-full rounded-lg border border-[#CFDAD1] px-3 py-2 text-sm text-[#303A33]"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setFlagOpen(false)}
                className="rounded-lg border border-[#CFDAD1] px-4 py-2 text-sm font-medium text-[#303A33]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleFlag}
                disabled={flagging}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
              >
                {flagging ? 'Flagging…' : 'Submit flag'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this report?"
        description="This permanently removes both the public listing and its isolated private verification notes."
        confirmLabel="Delete report"
        destructive
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
