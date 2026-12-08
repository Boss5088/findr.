import React, { useState } from 'react';
import { PackageSearch, X } from 'lucide-react';
import { BRAND_ASSETS } from '../../lib/demoData.ts';
import type {
  ConfidenceLabel,
  MatchStatus,
  ReportStatus,
  VerificationStatus,
} from '../../shared/types.ts';

/**
 * Approved findr. logo lockup using the attached brand mark image,
 * with a clean crisp vector fallback preserving the exact Fr monogram,
 * charcoal lowercase wordmark, and vivid lime-green dot.
 */
export function BrandLogo({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const wrapperDims =
    size === 'sm'
      ? 'h-8 w-[112px]'
      : size === 'lg'
        ? 'h-12 w-[172px]'
        : 'h-9 w-[128px]';

  if (imgFailed) {
    const textClass =
      size === 'sm' ? 'text-xl' : size === 'lg' ? 'text-3xl' : 'text-[22px]';
    const boxClass =
      size === 'sm' ? 'h-7 w-7 text-xs rounded-lg' : size === 'lg' ? 'h-11 w-11 text-lg rounded-xl' : 'h-8 w-8 text-sm rounded-[9px]';
    return (
      <span className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none ${className}`}>
        <span
          className={`inline-flex items-center justify-center bg-[#285943] text-white font-bold tracking-tight ${boxClass}`}
          style={{ fontFamily: 'var(--font-display)' }}
          aria-hidden="true"
        >
          Fr
        </span>
        <span
          className={`font-extrabold tracking-tight text-[#303A33] leading-none ${textClass}`}
          style={{ fontFamily: 'var(--font-display)' }}
        >
          findr<span className="text-[#65D813]">.</span>
        </span>
      </span>
    );
  }

  return (
    <span
      className={`relative inline-flex items-center overflow-hidden whitespace-nowrap shrink-0 select-none ${wrapperDims} ${className}`}
    >
      <img
        src={BRAND_ASSETS.logo}
        alt="findr."
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="h-[195%] w-auto max-w-none object-contain object-center mix-blend-multiply -ml-[26%]"
      />
    </span>
  );
}

/**
 * Resilient item photo component with zero-broken-image fallback.
 */
export function ItemImage({
  src,
  alt,
  category,
  className = '',
  imgClassName = '',
}: {
  src?: string;
  alt: string;
  category?: string;
  className?: string;
  imgClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  const isSafeUrl = Boolean(
    src &&
      (src.startsWith('/') ||
        src.startsWith('https://') ||
        src.startsWith('blob:') ||
        src.startsWith('data:image/')),
  );

  if (!isSafeUrl || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-[#F3F6F3] text-[#5A665E] border border-[#E3EAE4]/60 px-4 text-center ${className}`}
      >
        <PackageSearch className="h-7 w-7 text-[#285943]/55 mb-2" strokeWidth={1.6} aria-hidden="true" />
        <span className="text-xs font-medium text-[#303A33]/80 line-clamp-1">
          {category || 'No photo attached'}
        </span>
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-[#F3F6F3] ${className}`}>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`h-full w-full object-cover ${imgClassName}`}
      />
    </div>
  );
}

/**
 * Accessible confirmation modal (replaces window.confirm cleanly).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17211A]/35 p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[#E3EAE4] bg-white p-6 shadow-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h3 id="confirm-dialog-title" className="text-lg font-semibold text-[#303A33]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-[#5A665E] hover:bg-[#F8FAF7] hover:text-[#303A33]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2.5 text-sm leading-relaxed text-[#5A665E]">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-[#D4DFD7] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7] transition-colors whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap disabled:opacity-60 ${
              destructive
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#285943] hover:bg-[#1f4634]'
            }`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[#E3EAE4] bg-[#F8FAF7] px-6 py-12 text-center">
      <h3 className="text-base font-semibold text-[#303A33]">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5A665E]">{description}</p>
      {(actionLabel || secondaryLabel) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {actionLabel && onAction ? (
            <button
              type="button"
              onClick={onAction}
              className="rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap"
            >
              {actionLabel}
            </button>
          ) : null}
          {secondaryLabel && onSecondary ? (
            <button
              type="button"
              onClick={onSecondary}
              className="rounded-lg border border-[#D4DFD7] bg-white px-4 py-2.5 text-sm font-medium text-[#303A33] hover:bg-[#F1F5F2] transition-colors whitespace-nowrap"
            >
              {secondaryLabel}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-xl border border-[#E3EAE4] bg-white overflow-hidden animate-pulse">
      <div className="aspect-[4/3] bg-[#EDF2EE]" />
      <div className="p-4 space-y-2.5">
        <div className="h-3 w-2/5 rounded bg-[#E4ECE6]" />
        <div className="h-4 w-4/5 rounded bg-[#DCE6DE]" />
        <div className="h-3 w-full rounded bg-[#EDF2EE]" />
        <div className="h-3 w-2/3 rounded bg-[#EDF2EE]" />
      </div>
    </div>
  );
}

export function formatShortDate(dateStr?: string): string {
  if (!dateStr) return 'Recent';
  const parsed = Date.parse(dateStr.includes('T') ? dateStr : `${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed)) return dateStr;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(parsed));
}

export function formatRelativeTimestamp(ts: unknown): string {
  let ms = 0;
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (typeof ts === 'number') {
    ms = ts;
  } else if (typeof ts === 'string') {
    ms = Date.parse(ts) || 0;
  }
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(ms));
}

export function reportStatusLabel(status: ReportStatus): { text: string; tone: string } {
  switch (status) {
    case 'open':
      return { text: 'Open', tone: 'text-[#285943]' };
    case 'matched':
      return { text: 'Match found', tone: 'text-[#285943] font-semibold' };
    case 'in_verification':
      return { text: 'In verification', tone: 'text-amber-800' };
    case 'recovered':
      return { text: 'Recovered', tone: 'text-[#1F4634] font-semibold' };
    case 'flagged':
      return { text: 'Under review', tone: 'text-red-700' };
    default:
      return { text: 'Closed', tone: 'text-[#5A665E]' };
  }
}

export function matchStatusLabel(status: MatchStatus): { text: string; tone: string } {
  switch (status) {
    case 'pending':
      return { text: 'Awaiting review', tone: 'text-[#5A665E]' };
    case 'claimed':
      return { text: 'Claim submitted', tone: 'text-[#285943]' };
    case 'verifying':
      return { text: 'Verifying ownership', tone: 'text-amber-800' };
    case 'manual_review':
      return { text: 'Needs manual review', tone: 'text-amber-800' };
    case 'verified':
      return { text: 'Ownership verified', tone: 'text-[#285943] font-semibold' };
    case 'rejected':
      return { text: 'Dismissed', tone: 'text-red-700' };
    case 'recovered':
      return { text: 'Recovered', tone: 'text-[#1F4634] font-semibold' };
  }
}

export function verificationStatusLabel(status: VerificationStatus): { text: string; tone: string } {
  switch (status) {
    case 'awaiting_finder':
      return { text: 'Awaiting finder seal', tone: 'text-amber-800' };
    case 'ready':
      return { text: 'Ready for claimant', tone: 'text-[#285943]' };
    case 'passed_ai':
      return { text: 'AI evidence strong — review', tone: 'text-[#285943] font-semibold' };
    case 'manual_review':
      return { text: 'Manual review needed', tone: 'text-amber-800' };
    case 'failed':
      return { text: 'Insufficient evidence', tone: 'text-red-700' };
    case 'approved':
      return { text: 'Approved for recovery', tone: 'text-[#1F4634] font-semibold' };
    case 'rejected':
      return { text: 'Not approved', tone: 'text-red-700' };
  }
}

export function confidenceTone(label: ConfidenceLabel): string {
  switch (label) {
    case 'Strong Match':
      return 'text-[#285943]';
    case 'Possible Match':
      return 'text-amber-800';
    default:
      return 'text-[#5A665E]';
  }
}
