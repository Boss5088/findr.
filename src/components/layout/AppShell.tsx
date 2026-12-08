import React, { useState } from 'react';
import {
  Bell,
  Compass,
  GitCompare,
  Handshake,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  PlusCircle,
  Shield,
  ShieldCheck,
  UserCircle,
  X,
} from 'lucide-react';
import { BrandLogo } from '../ui/Primitives.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import type { AppView } from '../../shared/types.ts';

interface PublicHeaderProps {
  currentView: AppView;
  onNavigate: (view: AppView, anchor?: string) => void;
}

/**
 * Strict 3-zone Top Bar Contract:
 * [Brand logo] — [4 single-line text links] — [1 primary CTA]
 */
export function PublicHeader({ currentView, onNavigate }: PublicHeaderProps) {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ label: string; view: AppView; anchor?: string }> = [
    { label: 'Home', view: 'landing' },
    { label: 'How it works', view: 'landing', anchor: 'how-it-works' },
    { label: 'Explore', view: 'explore' },
    { label: 'Match demo', view: 'matches' },
  ];

  const handleLink = (view: AppView, anchor?: string) => {
    setMobileOpen(false);
    onNavigate(view, anchor);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#E3EAE4] bg-white/95 backdrop-blur-[2px]">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single clean brand wordmark */}
        <button
          type="button"
          onClick={() => handleLink('landing')}
          className="inline-flex items-center whitespace-nowrap shrink-0 rounded-lg focus-visible:outline-[#285943]"
          aria-label="findr. home"
        >
          <BrandLogo size="md" />
        </button>

        {/* Zone 2: 4 clean single-line text links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5A665E]">
          {navItems.map((item) => {
            const active = !item.anchor && currentView === item.view;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => handleLink(item.view, item.anchor)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-[#303A33] ${
                  active ? 'text-[#285943] underline underline-offset-8 decoration-2 decoration-[#285943]' : ''
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleLink(user ? 'dashboard' : 'auth')}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap shrink-0"
          >
            {user ? 'Open dashboard' : 'Sign in'}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="inline-flex md:hidden items-center justify-center rounded-lg p-2 text-[#303A33] hover:bg-[#F8FAF7]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div className="border-t border-[#E3EAE4] bg-white px-4 py-4 md:hidden">
          <nav className="flex flex-col gap-1">
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => handleLink(item.view, item.anchor)}
                className="rounded-lg px-3 py-2.5 text-left text-sm font-medium text-[#303A33] hover:bg-[#F8FAF7]"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleLink(user ? 'dashboard' : 'auth')}
              className="mt-2 rounded-lg bg-[#285943] px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-[#1f4634]"
            >
              {user ? 'Open dashboard' : 'Sign in'}
            </button>
          </nav>
        </div>
      ) : null}
    </header>
  );
}

export function SiteFooter({ onNavigate }: { onNavigate: (view: AppView, anchor?: string) => void }) {
  return (
    <footer className="border-t border-[#E3EAE4] bg-[#F8FAF7]">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <BrandLogo size="sm" />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-[#5A665E]">
              Lost something? Let findr find it. Multimodal AI matching and private ownership verification built for college campuses, offices, and transit hubs.
            </p>
            <p className="mt-4 text-xs text-[#5A665E]">
              Support &amp; campus partnerships:{' '}
              <a
                href="mailto:hello@findr-campus.org"
                className="font-medium text-[#285943] hover:underline underline-offset-2"
              >
                hello@findr-campus.org
              </a>
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[#303A33]">Product</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-[#5A665E]">
              <li>
                <button type="button" onClick={() => onNavigate('explore')} className="hover:text-[#285943] transition-colors">
                  Explore items
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('report-lost')} className="hover:text-[#285943] transition-colors">
                  Report a lost item
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('report-found')} className="hover:text-[#285943] transition-colors">
                  Report a found item
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('matches')} className="hover:text-[#285943] transition-colors">
                  AI Match Centre
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-[#303A33]">Trust &amp; Access</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-[#5A665E]">
              <li>
                <button type="button" onClick={() => onNavigate('landing', 'how-it-works')} className="hover:text-[#285943] transition-colors">
                  How verification works
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('landing', 'trust-safety')} className="hover:text-[#285943] transition-colors">
                  Privacy &amp; safety rules
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('verification')} className="hover:text-[#285943] transition-colors">
                  Ownership verification
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate('auth')} className="hover:text-[#285943] transition-colors">
                  Sign in / Campus access
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-[#E3EAE4] pt-6 text-xs text-[#5A665E] sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} findr. Built for honest campus recoveries.</p>
          <p>Private item details are isolated and sealed prior to verification.</p>
        </div>
      </div>
    </footer>
  );
}

interface WorkspaceShellProps {
  currentView: AppView;
  pageTitle: string;
  onNavigate: (view: AppView) => void;
  children: React.ReactNode;
}

export function WorkspaceShell({
  currentView,
  pageTitle,
  onNavigate,
  children,
}: WorkspaceShellProps) {
  const { user, profile, isAdmin, unreadCount, logout, resendVerificationEmail, refreshUserSession } = useAuth();
  const { notify } = useToast();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [resending, setResending] = useState(false);

  const navGroups: Array<{
    label: string;
    items: Array<{ view: AppView; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }>;
  }> = [
    {
      label: 'Overview',
      items: [
        { view: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { view: 'explore', label: 'Explore items', icon: Compass },
        { view: 'notifications', label: 'Notifications', icon: Bell, badge: unreadCount },
      ],
    },
    {
      label: 'Reporting',
      items: [
        { view: 'report-lost', label: 'Report lost item', icon: PlusCircle },
        { view: 'report-found', label: 'Report found item', icon: PackageCheck },
      ],
    },
    {
      label: 'AI Workflows',
      items: [
        { view: 'matches', label: 'AI Match Centre', icon: GitCompare },
        { view: 'verification', label: 'Verification Agent', icon: ShieldCheck },
        { view: 'recovery', label: 'Recovery cases', icon: Handshake },
      ],
    },
  ];

  if (isAdmin) {
    navGroups.push({
      label: 'Moderation',
      items: [{ view: 'admin', label: 'Admin dashboard', icon: Shield }],
    });
  }

  const handleNav = (view: AppView) => {
    setSidebarOpen(false);
    onNavigate(view);
  };

  const handleSignOut = async () => {
    await logout();
    notify('info', 'Signed out', 'You have been signed out safely.');
    onNavigate('landing');
  };

  const handleResend = async () => {
    setResending(true);
    try {
      await resendVerificationEmail();
      notify('success', 'Verification email sent', 'Check your inbox and then click Refresh status.');
    } catch (err) {
      notify('error', 'Could not send email', err instanceof Error ? err.message : 'Try again shortly.');
    } finally {
      setResending(false);
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-[#E3EAE4] px-5">
          <button
            type="button"
            onClick={() => handleNav('landing')}
            className="inline-flex items-center rounded-lg"
            aria-label="findr. home"
          >
            <BrandLogo size="sm" />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-[#5A665E] hover:bg-[#DCE9DF]/50 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="space-y-6 px-3 py-5">
          {navGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 text-xs font-medium text-[#5A665E]">{group.label}</p>
              <div className="mt-1.5 space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = currentView === item.view || (item.view === 'explore' && currentView === 'item-detail');
                  return (
                    <button
                      key={item.view}
                      type="button"
                      onClick={() => handleNav(item.view)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#DCE9DF] text-[#173728]'
                          : 'text-[#303A33] hover:bg-[#EDF4EE]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#285943]' : 'text-[#5A665E]'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge && item.badge > 0 ? (
                        <span className="font-mono text-xs font-semibold text-[#285943] tabular-nums">
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-[#E3EAE4] p-3">
        <button
          type="button"
          onClick={() => handleNav('profile')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors ${
            currentView === 'profile' ? 'bg-[#DCE9DF] text-[#173728]' : 'hover:bg-[#EDF4EE]'
          }`}
        >
          <UserCircle className="h-5 w-5 text-[#285943] shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[#303A33]">
              {profile?.displayName || user?.displayName || 'Account'}
            </p>
            <p className="truncate text-xs text-[#5A665E]">
              {profile?.campus || user?.email || 'Set campus'}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={handleSignOut}
          className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#5A665E] hover:bg-[#EDF4EE] hover:text-[#303A33] transition-colors"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-white">
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block lg:w-[252px] lg:shrink-0 border-r border-[#E3EAE4] bg-[#F8FAF7]">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile slide-over drawer */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#17211A]/35"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-[270px] max-w-[85vw] flex-col bg-[#F8FAF7] border-r border-[#E3EAE4]">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E3EAE4] bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open workspace navigation"
              className="rounded-lg p-2 text-[#303A33] hover:bg-[#F8FAF7] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#5A665E] whitespace-nowrap">findr.</span>
              <span className="hidden sm:inline text-[#B8C4BC]" aria-hidden="true">/</span>
              <span className="truncate font-semibold text-[#303A33]">{pageTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="rounded-lg bg-[#285943] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors whitespace-nowrap shrink-0"
            >
              Report lost item
            </button>
          </div>
        </header>

        {/* Unverified email/password banner */}
        {user && !user.emailVerified ? (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
              <p className="text-xs sm:text-sm">
                Verify your email address (<span className="font-medium">{user.email}</span>) to submit reports, run AI matching, and verify claims.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  className="rounded-md border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 transition-colors whitespace-nowrap"
                >
                  {resending ? 'Sending…' : 'Resend email'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await refreshUserSession();
                    notify('info', 'Session refreshed', 'Checked your latest email verification status.');
                  }}
                  className="rounded-md bg-amber-900 px-3 py-1 text-xs font-medium text-white hover:bg-amber-950 transition-colors whitespace-nowrap"
                >
                  Refresh status
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
