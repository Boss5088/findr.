import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ImagePlus,
  Loader2,
  Lock,
  ScanSearch,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import {
  analyzeItemWithAI,
  matchReportsWithAI,
  planNotificationsWithAgent,
  uploadItemImage,
} from '../lib/api.ts';
import {
  createItemReport,
  createNotifications,
  fetchPublicReports,
  saveComputedMatches,
  updateOwnReportStatus,
} from '../lib/firestoreService.ts';
import { parseFriendlyError } from '../lib/firebase.ts';
import {
  CAMPUS_LOCATIONS,
  CAMPUS_OPTIONS,
  DEFAULT_MATCHING_WEIGHTS,
  FIELD_LIMITS,
  ITEM_CATEGORIES,
} from '../shared/types.ts';
import type {
  AiAttributes,
  ContactPreference,
  ImageAnalysisResult,
  ItemCategory,
  ItemReport,
  ReportType,
} from '../shared/types.ts';

interface UploadedPhoto {
  id: string;
  previewUrl: string;
  remoteUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  progress: number;
  error?: string;
}

interface ReportWizardPageProps {
  reportType: ReportType;
  onCancel: () => void;
  onCompleted: (report: ItemReport, matchCount: number) => void;
}

const STEPS = [
  { num: 1, title: 'Photos & notes' },
  { num: 2, title: 'Details & AI review' },
  { num: 3, title: 'Location & privacy' },
  { num: 4, title: 'Review & submit' },
] as const;

export function ReportWizardPage({ reportType, onCancel, onCompleted }: ReportWizardPageProps) {
  const { user, profile } = useAuth();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isFound = reportType === 'found';
  const todayStr = new Date().toISOString().slice(0, 10);

  const [step, setStep] = useState(1);
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Electronics');
  const [publicDescription, setPublicDescription] = useState('');
  const [location, setLocation] = useState('');
  const [campus, setCampus] = useState(profile?.campus || CAMPUS_OPTIONS[0]);
  const [eventDate, setEventDate] = useState(todayStr);
  const [eventTime, setEventTime] = useState('');
  const [privateFeatures, setPrivateFeatures] = useState('');
  const [approxValue, setApproxValue] = useState('');
  const [currentStorage, setCurrentStorage] = useState(
    isFound ? 'Campus Security & Lost Property Desk' : '',
  );
  const [contactPreference, setContactPreference] = useState<ContactPreference>(
    isFound ? 'security_desk' : 'in_app',
  );
  const [privateContact, setPrivateContact] = useState(user?.email || '');

  const [aiResult, setAiResult] = useState<ImageAnalysisResult | null>(null);
  const [aiAttributes, setAiAttributes] = useState<AiAttributes | undefined>(undefined);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState('');
  const [formError, setFormError] = useState('');

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = FIELD_LIMITS.maxImages - photos.length;
    if (remaining <= 0) {
      notify('info', 'Photo limit reached', `You can attach up to ${FIELD_LIMITS.maxImages} photos.`);
      return;
    }

    const picked = Array.from(files).slice(0, remaining);
    for (const file of picked) {
      const tempId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = URL.createObjectURL(file);
      setPhotos((prev) => [
        ...prev,
        {
          id: tempId,
          previewUrl,
          remoteUrl: '',
          base64: '',
          mimeType: 'image/jpeg',
          progress: 5,
        },
      ]);

      try {
        const uploaded = await uploadItemImage(file, (pct) => {
          setPhotos((prev) =>
            prev.map((p) => (p.id === tempId ? { ...p, progress: pct } : p)),
          );
        });
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === tempId
              ? {
                  ...p,
                  remoteUrl: uploaded.url,
                  base64: uploaded.base64,
                  mimeType: uploaded.mimeType,
                  progress: 100,
                }
              : p,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setPhotos((prev) =>
          prev.map((p) => (p.id === tempId ? { ...p, error: msg, progress: 0 } : p)),
        );
        notify('error', 'Photo upload failed', msg);
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleRunImageIntelligence = async () => {
    setAiError('');
    const readyPhotos = photos.filter((p) => p.base64 && !p.error);
    if (readyPhotos.length === 0 && !title.trim() && !publicDescription.trim()) {
      setAiError('Upload at least one photo or add a short note before running AI analysis.');
      return;
    }
    if (!user?.emailVerified) {
      setAiError('Please verify your email address to run live Gemini AI analysis.');
      return;
    }

    setAnalyzing(true);
    try {
      const analysis = await analyzeItemWithAI({
        reportType,
        title: title.trim() || undefined,
        description: publicDescription.trim() || undefined,
        category,
        inlineImages: readyPhotos.slice(0, 2).map((p) => ({
          mimeType: p.mimeType,
          data: p.base64,
        })),
      });
      setAiResult(analysis);
      setAiAttributes({
        objectType: analysis.objectType,
        brand: analysis.brand,
        primaryColor: analysis.primaryColor,
        secondaryColor: analysis.secondaryColor,
        material: analysis.material,
        shape: analysis.shape,
        summary: analysis.suggestedPublicDescription,
        tags: analysis.tags,
        confidence: analysis.confidence,
      });
      notify(
        'success',
        'AI attributes extracted',
        'Review the suggested description and apply any fields you want.',
      );
      if (step === 1) setStep(2);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini analysis unavailable.';
      setAiError(msg);
      notify('error', 'AI analysis error', msg);
    } finally {
      setAnalyzing(false);
    }
  };

  const applyAiSuggestions = () => {
    if (!aiResult) return;
    setTitle(aiResult.suggestedTitle.slice(0, FIELD_LIMITS.titleMax));
    setCategory(aiResult.suggestedCategory);
    setPublicDescription(aiResult.suggestedPublicDescription.slice(0, FIELD_LIMITS.descriptionMax));
    notify('info', 'Suggestions applied', 'Feel free to refine the wording before continuing.');
  };

  const validateStep = (targetStep: number): boolean => {
    setFormError('');
    if (targetStep >= 2) {
      const uploading = photos.some((p) => !p.remoteUrl && !p.error);
      if (uploading) {
        setFormError('Please wait for your photo upload to finish.');
        return false;
      }
    }
    if (targetStep >= 3) {
      if (title.trim().length < FIELD_LIMITS.titleMin) {
        setFormError('Enter an item name (at least 2 characters).');
        return false;
      }
      if (publicDescription.trim().length < FIELD_LIMITS.descriptionMin) {
        setFormError('Provide a short public description (at least 5 characters).');
        return false;
      }
    }
    if (targetStep >= 4) {
      if (location.trim().length < FIELD_LIMITS.locationMin) {
        setFormError(`Enter where the item was ${isFound ? 'found' : 'last seen'}.`);
        return false;
      }
      if (!FIELD_LIMITS.datePattern.test(eventDate)) {
        setFormError('Choose a valid date (YYYY-MM-DD).');
        return false;
      }
      if (isFound && !currentStorage.trim()) {
        setFormError('Indicate where the found item is currently being kept safely.');
        return false;
      }
      if (!isFound && approxValue.trim() !== '') {
        const num = Number(approxValue);
        if (!Number.isFinite(num) || num < 0 || num > 1_000_000) {
          setFormError('Approximate value must be a valid positive amount.');
          return false;
        }
      }
    }
    return true;
  };

  const goToStep = (next: number) => {
    if (next < step || validateStep(next)) {
      setStep(next);
    }
  };

  const handleSubmit = async () => {
    if (!validateStep(4)) return;
    if (!user?.emailVerified) {
      setFormError('Please verify your email address before submitting a report.');
      return;
    }

    setSubmitting(true);
    setFormError('');
    setSubmitStage('Saving report & sealing private details…');

    try {
      const created = await createItemReport({
        type: reportType,
        ownerName: profile?.displayName || user.displayName || 'Campus Member',
        campus,
        title: title.trim(),
        category,
        publicDescription: publicDescription.trim(),
        privateFeatures: privateFeatures.trim(),
        privateContact: privateContact.trim(),
        imageUrls: photos.filter((p) => p.remoteUrl && !p.error).map((p) => p.remoteUrl),
        location: location.trim(),
        eventDate,
        eventTime: eventTime.trim(),
        approxValue: !isFound && approxValue.trim() ? Number(approxValue) : null,
        currentStorage: isFound ? currentStorage.trim() : undefined,
        contactPreference,
        aiAttributes,
      });

      // Automatically trigger Matching Agent against live opposite-type reports
      let matchCount = 0;
      setSubmitStage('Scanning opposite-type campus reports with Gemini…');
      try {
        const allPublic = await fetchPublicReports(40);
        const opposite = allPublic.filter(
          (r) => r.id !== created.id && r.type !== created.type && r.status !== 'recovered' && r.status !== 'closed',
        );
        if (opposite.length > 0) {
          const candidates = await matchReportsWithAI({
            sourceReport: created,
            candidates: opposite,
            weights: DEFAULT_MATCHING_WEIGHTS,
          });
          const saved = await saveComputedMatches(candidates);
          matchCount = saved.length;

          if (saved.length > 0) {
            await updateOwnReportStatus(created.id, 'matched');
            // Trigger Agent 4: Notification Agent
            for (const m of saved.slice(0, 3)) {
              const planned = await planNotificationsWithAgent({
                event: 'match_created',
                lostOwnerId: m.lostOwnerId,
                foundOwnerId: m.foundOwnerId,
                itemTitle: m.lostTitle || m.foundTitle || created.title,
                entityId: m.id,
                score: m.overallScore,
              });
              await createNotifications(planned);
            }
          }
        }
      } catch (aiErr) {
        // Never hide AI error silently, but still confirm the Firestore report succeeded
        notify(
          'info',
          'Report saved — AI matching skipped',
          aiErr instanceof Error
            ? aiErr.message
            : 'You can re-run matching anytime inside the AI Match Centre.',
        );
      }

      notify(
        'success',
        `${isFound ? 'Found' : 'Lost'} report published`,
        matchCount > 0
          ? `findr. detected ${matchCount} potential match${matchCount === 1 ? '' : 'es'} for you to review.`
          : 'Your report is live. We will notify you when a matching report appears.',
      );
      onCompleted(created, matchCount);
    } catch (err) {
      setFormError(parseFriendlyError(err));
    } finally {
      setSubmitting(false);
      setSubmitStage('');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[#285943]">
            {isFound ? 'Found item report' : 'Lost item report'} · Step {step} of 4
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#303A33] sm:text-3xl">
            {isFound ? 'Report a found item' : 'Report a lost item'}
          </h1>
          <p className="mt-1.5 text-sm text-[#5A665E]">
            {isFound
              ? 'Keep sensitive identifying marks in the private section so only the true owner can verify ownership.'
              : 'Share photos and location details. Gemini will extract visual traits and compare against found items.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-sm font-medium text-[#5A665E] hover:text-[#303A33] self-start sm:self-auto whitespace-nowrap"
        >
          Cancel
        </button>
      </div>

      {/* Horizontal Stepper */}
      <ol className="grid grid-cols-2 gap-2 border-y border-[#E3EAE4] py-4 sm:grid-cols-4">
        {STEPS.map((s) => {
          const done = step > s.num;
          const active = step === s.num;
          return (
            <li key={s.num}>
              <button
                type="button"
                onClick={() => goToStep(s.num)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                  active ? 'bg-[#EDF4EE]' : 'hover:bg-[#F8FAF7]'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold tabular-nums ${
                    done
                      ? 'bg-[#285943] text-white'
                      : active
                        ? 'border border-[#285943] bg-white text-[#285943]'
                        : 'border border-[#D4DFD7] bg-white text-[#5A665E]'
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : s.num}
                </span>
                <span
                  className={`truncate text-xs font-medium ${
                    active ? 'text-[#173728]' : 'text-[#5A665E]'
                  }`}
                >
                  {s.title}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {formError ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      ) : null}

      {/* STEP 1: PHOTOS & AI SCAN */}
      {step === 1 ? (
        <div className="space-y-6 rounded-2xl border border-[#E3EAE4] bg-white p-6 sm:p-8">
          <div>
            <h2 className="text-lg font-semibold text-[#303A33]">Upload item photos</h2>
            <p className="mt-1 text-sm text-[#5A665E]">
              Attach up to {FIELD_LIMITS.maxImages} clear photos (JPEG, PNG, or WebP). For found ID cards or wallets, avoid photographing card numbers or barcodes.
            </p>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleFilesSelected(e.dataTransfer.files);
            }}
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#B8CBBF] bg-[#F8FAF7] px-6 py-10 text-center"
          >
            <ImagePlus className="h-8 w-8 text-[#285943]" strokeWidth={1.6} aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-[#303A33]">
              Drop photos here, or choose files from your device
            </p>
            <p className="mt-1 text-xs text-[#5A665E]">
              Images are automatically resized for fast upload and Gemini vision analysis.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(e) => void handleFilesSelected(e.target.files)}
              className="sr-only"
              id="item-photo-input"
            />
            <label
              htmlFor="item-photo-input"
              className="mt-4 cursor-pointer rounded-lg border border-[#CFDAD1] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#EDF4EE] transition-colors"
            >
              Select photos ({photos.length}/{FIELD_LIMITS.maxImages})
            </label>
          </div>

          {photos.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {photos.map((p) => (
                <div key={p.id} className="overflow-hidden rounded-xl border border-[#E3EAE4] bg-[#F8FAF7]">
                  <div className="relative aspect-[4/3]">
                    <img
                      src={p.previewUrl}
                      alt="Uploaded item preview"
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removePhoto(p.id)}
                      aria-label="Remove photo"
                      className="absolute right-2 top-2 rounded-md bg-white/95 p-1.5 text-[#303A33] hover:text-red-700 border border-[#E3EAE4]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="px-2.5 py-2">
                    {p.error ? (
                      <p className="truncate text-[11px] text-red-700">{p.error}</p>
                    ) : p.progress < 100 ? (
                      <div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-[#DCE9DF]">
                          <div className="h-full bg-[#285943]" style={{ width: `${p.progress}%` }} />
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-[#5A665E] tabular-nums">
                          Uploading {p.progress}%
                        </p>
                      </div>
                    ) : (
                      <p className="text-[11px] font-medium text-[#285943]">Ready</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div>
            <label htmlFor="quick-notes" className="block text-xs font-medium text-[#303A33]">
              Quick draft note (optional — helps AI if you don&apos;t have a photo)
            </label>
            <textarea
              id="quick-notes"
              rows={3}
              maxLength={FIELD_LIMITS.descriptionMax}
              value={publicDescription}
              onChange={(e) => setPublicDescription(e.target.value)}
              placeholder={
                isFound
                  ? 'e.g. Found a silver over-ear wireless headphone near the east window tables…'
                  : 'e.g. Lost my olive green waxed canvas backpack with tan leather straps…'
              }
              className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33] placeholder:text-[#8E9B92]"
            />
          </div>

          {aiError ? (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {aiError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EDF2EE] pt-5">
            <button
              type="button"
              onClick={handleRunImageIntelligence}
              disabled={analyzing}
              className="inline-flex items-center gap-2 rounded-lg border border-[#285943] bg-[#EDF4EE] px-4 py-2.5 text-sm font-semibold text-[#173728] hover:bg-[#DCE9DF] transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {analyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ScanSearch className="h-4 w-4 text-[#285943]" aria-hidden="true" />
              )}
              <span>{analyzing ? 'Analysing with Gemini…' : 'Analyse with Gemini AI'}</span>
            </button>

            <button
              type="button"
              onClick={() => goToStep(2)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap"
            >
              <span>Continue to details</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 2: DETAILS & AI REVIEW */}
      {step === 2 ? (
        <div className="space-y-6 rounded-2xl border border-[#E3EAE4] bg-white p-6 sm:p-8">
          {aiResult ? (
            <div className="rounded-xl border border-[#C5D8C9] bg-[#F8FAF7] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#285943]">
                    Image Intelligence Agent · {aiResult.confidence}% extraction confidence
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#303A33]">
                    Suggested title: {aiResult.suggestedTitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={applyAiSuggestions}
                  className="rounded-lg bg-[#285943] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1f4634] whitespace-nowrap"
                >
                  Apply suggestion
                </button>
              </div>

              <p className="text-xs leading-relaxed text-[#5A665E]">
                {aiResult.suggestedPublicDescription}
              </p>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-[#E3EAE4] pt-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-[#5A665E]">Object</dt>
                  <dd className="font-medium text-[#303A33]">{aiResult.objectType}</dd>
                </div>
                <div>
                  <dt className="text-[#5A665E]">Brand</dt>
                  <dd className="font-medium text-[#303A33]">{aiResult.brand}</dd>
                </div>
                <div>
                  <dt className="text-[#5A665E]">Colour</dt>
                  <dd className="font-medium text-[#303A33]">
                    {aiResult.primaryColor}
                    {aiResult.secondaryColor ? ` / ${aiResult.secondaryColor}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#5A665E]">Material</dt>
                  <dd className="font-medium text-[#303A33]">{aiResult.material}</dd>
                </div>
                <div>
                  <dt className="text-[#5A665E]">Shape</dt>
                  <dd className="font-medium text-[#303A33]">{aiResult.shape}</dd>
                </div>
                <div>
                  <dt className="text-[#5A665E]">Category</dt>
                  <dd className="font-medium text-[#303A33]">{aiResult.suggestedCategory}</dd>
                </div>
              </dl>

              {aiResult.suggestedPrivatePrompt ? (
                <p className="text-xs text-[#285943]">
                  Verification tip: {aiResult.suggestedPrivatePrompt}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3EAE4] bg-[#F8FAF7] px-4 py-3.5">
              <p className="text-xs text-[#5A665E]">
                Want Gemini to auto-extract object attributes and draft a safe public description?
              </p>
              <button
                type="button"
                onClick={handleRunImageIntelligence}
                disabled={analyzing}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#285943] hover:underline whitespace-nowrap"
              >
                {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                <span>{analyzing ? 'Analysing…' : 'Run AI analysis'}</span>
              </button>
            </div>
          )}

          {aiError ? (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {aiError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="rep-title" className="block text-xs font-medium text-[#303A33]">
                Item name *
              </label>
              <input
                id="rep-title"
                type="text"
                required
                maxLength={FIELD_LIMITS.titleMax}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Brushed Silver Wireless Headphones"
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
            </div>
            <div>
              <label htmlFor="rep-category" className="block text-xs font-medium text-[#303A33]">
                Category *
              </label>
              <select
                id="rep-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33]"
              >
                {ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="rep-desc" className="block text-xs font-medium text-[#303A33]">
                Public description *
              </label>
              <span className="font-mono text-[11px] text-[#5A665E] tabular-nums">
                {publicDescription.length}/{FIELD_LIMITS.descriptionMax}
              </span>
            </div>
            <textarea
              id="rep-desc"
              rows={4}
              required
              maxLength={FIELD_LIMITS.descriptionMax}
              value={publicDescription}
              onChange={(e) => setPublicDescription(e.target.value)}
              placeholder={
                isFound
                  ? 'Describe general appearance only. Hold back hidden scratches, stickers, lock-screen details, and wallet contents for Step 3.'
                  : 'Describe colour, brand, size, material, and condition to help identify potential matches.'
              }
              className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
            />
            {isFound ? (
              <p className="mt-1.5 text-xs text-[#285943]">
                Privacy reminder: Do not include sensitive identifying details here — those go in the private verification field on the next step.
              </p>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#EDF2EE] pt-5">
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2.5 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={() => goToStep(3)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#285943] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1f4634]"
            >
              <span>Location &amp; privacy</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 3: LOCATION, TIME & PRIVATE PROOF */}
      {step === 3 ? (
        <div className="space-y-6 rounded-2xl border border-[#E3EAE4] bg-white p-6 sm:p-8">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="rep-campus" className="block text-xs font-medium text-[#303A33]">
                Campus / community *
              </label>
              <input
                id="rep-campus"
                type="text"
                list="wizard-campus-list"
                required
                maxLength={FIELD_LIMITS.campusMax}
                value={campus}
                onChange={(e) => setCampus(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
              <datalist id="wizard-campus-list">
                {CAMPUS_OPTIONS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="rep-location" className="block text-xs font-medium text-[#303A33]">
                {isFound ? 'Where did you find it? *' : 'Last seen location *'}
              </label>
              <input
                id="rep-location"
                type="text"
                list="wizard-location-list"
                required
                maxLength={FIELD_LIMITS.locationMax}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Main Library — 2nd Floor Reading Room"
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
              <datalist id="wizard-location-list">
                {CAMPUS_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <div>
              <label htmlFor="rep-date" className="block text-xs font-medium text-[#303A33]">
                {isFound ? 'Date found *' : 'Date lost *'}
              </label>
              <input
                id="rep-date"
                type="date"
                required
                max={todayStr}
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
            </div>

            <div>
              <label htmlFor="rep-time" className="block text-xs font-medium text-[#303A33]">
                Approximate time
              </label>
              <input
                id="rep-time"
                type="time"
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
            </div>

            {!isFound ? (
              <div>
                <label htmlFor="rep-val" className="block text-xs font-medium text-[#303A33]">
                  Approx. value USD (optional)
                </label>
                <input
                  id="rep-val"
                  type="number"
                  min={0}
                  max={1000000}
                  step="1"
                  value={approxValue}
                  onChange={(e) => setApproxValue(e.target.value)}
                  placeholder="e.g. 250"
                  className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33] font-mono tabular-nums"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="rep-storage" className="block text-xs font-medium text-[#303A33]">
                  Where is it kept now? *
                </label>
                <input
                  id="rep-storage"
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.currentStorageMax}
                  value={currentStorage}
                  onChange={(e) => setCurrentStorage(e.target.value)}
                  placeholder="e.g. Security Desk Locker #4"
                  className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
                />
              </div>
            )}
          </div>

          {/* Isolated private distinguishing features */}
          <div className="rounded-xl border border-[#C5D8C9] bg-[#F8FAF7] p-5 space-y-3">
            <div className="flex items-center gap-2 text-[#173728]">
              <Lock className="h-4 w-4 text-[#285943]" aria-hidden="true" />
              <label htmlFor="rep-private" className="text-sm font-semibold">
                Private distinguishing features (never shown publicly)
              </label>
            </div>
            <p className="text-xs leading-relaxed text-[#5A665E]">
              Stored in an isolated owner-only Firestore record. Our Verification Agent uses these notes to generate neutral ownership questions and encrypts the expected answers on the server.
            </p>
            <textarea
              id="rep-private"
              rows={3}
              maxLength={FIELD_LIMITS.privateFeaturesMax}
              value={privateFeatures}
              onChange={(e) => setPrivateFeatures(e.target.value)}
              placeholder={
                isFound
                  ? 'e.g. Small curved scratch near left hinge; tiny blue sticker inside right band; Bluetooth name "Maya-ANC"; contents inside pocket…'
                  : 'e.g. Embossed initials inside flap, specific wallpaper, serial number last 4 digits, sticker hidden inside compartment…'
              }
              className="w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33]"
            />
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="rep-pref" className="block text-xs font-medium text-[#303A33]">
                Safe recovery / contact preference
              </label>
              <select
                id="rep-pref"
                value={contactPreference}
                onChange={(e) => setContactPreference(e.target.value as ContactPreference)}
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33]"
              >
                <option value="security_desk">Campus security desk drop-off (recommended)</option>
                <option value="in_app">In-app coordination only</option>
                <option value="consent_email">Share email only after verification consent</option>
              </select>
            </div>
            <div>
              <label htmlFor="rep-contact" className="block text-xs font-medium text-[#303A33]">
                Private recovery contact (hidden from public)
              </label>
              <input
                id="rep-contact"
                type="text"
                maxLength={FIELD_LIMITS.privateContactMax}
                value={privateContact}
                onChange={(e) => setPrivateContact(e.target.value)}
                placeholder="email or phone (kept private)"
                className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#EDF2EE] pt-5">
            <button
              type="button"
              onClick={() => goToStep(2)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2.5 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={() => goToStep(4)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#285943] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1f4634]"
            >
              <span>Review report</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* STEP 4: REVIEW & SUBMIT */}
      {step === 4 ? (
        <div className="space-y-6 rounded-2xl border border-[#E3EAE4] bg-white p-6 sm:p-8">
          <div>
            <h2 className="text-lg font-semibold text-[#303A33]">Review before publishing</h2>
            <p className="mt-1 text-sm text-[#5A665E]">
              Verify that no personal contact info or hidden secrets appear inside your public description.
            </p>
          </div>

          {photos.filter((p) => p.remoteUrl && !p.error).length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {photos
                .filter((p) => p.remoteUrl && !p.error)
                .map((p) => (
                  <img
                    key={p.id}
                    src={p.previewUrl}
                    alt="Item preview"
                    className="h-24 w-32 shrink-0 rounded-lg border border-[#E3EAE4] object-cover"
                  />
                ))}
            </div>
          ) : null}

          <dl className="divide-y divide-[#EDF2EE] text-sm">
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
              <dt className="text-[#5A665E]">Report type</dt>
              <dd className="font-semibold text-[#285943] sm:col-span-2">
                {isFound ? 'Found item' : 'Lost item'} · {category}
              </dd>
            </div>
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
              <dt className="text-[#5A665E]">Item name</dt>
              <dd className="font-medium text-[#303A33] sm:col-span-2">{title}</dd>
            </div>
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
              <dt className="text-[#5A665E]">Public description</dt>
              <dd className="text-[#303A33] leading-relaxed sm:col-span-2">{publicDescription}</dd>
            </div>
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
              <dt className="text-[#5A665E]">Location &amp; time</dt>
              <dd className="text-[#303A33] sm:col-span-2">
                {location} · {campus} · {eventDate}
                {eventTime ? ` at ${eventTime}` : ''}
              </dd>
            </div>
            {isFound ? (
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
                <dt className="text-[#5A665E]">Currently kept at</dt>
                <dd className="text-[#303A33] sm:col-span-2">{currentStorage}</dd>
              </div>
            ) : approxValue ? (
              <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
                <dt className="text-[#5A665E]">Approx. value</dt>
                <dd className="font-mono text-[#303A33] tabular-nums sm:col-span-2">${approxValue}</dd>
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-3">
              <dt className="text-[#5A665E]">Private proof</dt>
              <dd className="text-[#285943] sm:col-span-2">
                {privateFeatures.trim()
                  ? 'Recorded & isolated in owner-only subcollection (never public)'
                  : 'None added (you can still provide details later during verification)'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EDF2EE] pt-5">
            <button
              type="button"
              onClick={() => goToStep(3)}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2.5 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#285943] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] transition-colors disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              <span>
                {submitting
                  ? submitStage || 'Submitting…'
                  : `Publish ${isFound ? 'found' : 'lost'} report & scan matches`}
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
