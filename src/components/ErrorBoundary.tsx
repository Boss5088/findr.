import React from 'react';
import { parseFriendlyError, isQuotaError, getQuotaUpgradeUrl } from '../lib/firebase.ts';

interface State {
  hasError: boolean;
  message: string;
  isQuota: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isQuota: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: parseFriendlyError(error),
      isQuota: isQuotaError(error),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAF7] px-6 py-16">
        <div className="w-full max-w-lg rounded-2xl border border-[#E3EAE4] bg-white p-8">
          <p className="text-xs font-medium text-[#285943]">findr. recovery notice</p>
          <h1 className="mt-2 text-2xl font-bold text-[#303A33]">Something interrupted this view</h1>
          <p className="mt-3 text-sm leading-relaxed text-[#5A665E]">{this.state.message}</p>
          {this.state.isQuota ? (
            <p className="mt-3 text-xs text-[#5A665E]">
              Manage or upgrade your Firestore tier in{' '}
              <a
                href={getQuotaUpgradeUrl()}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[#285943] underline underline-offset-2"
              >
                Firebase Console
              </a>
              .
            </p>
          ) : null}
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '', isQuota: false })}
              className="rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-[#D4DFD7] bg-white px-4 py-2 text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7] transition-colors"
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
