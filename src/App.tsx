import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider } from './context/ToastContext.tsx';
import { PublicHeader, SiteFooter, WorkspaceShell } from './components/layout/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { AuthPage, OnboardingPage, ProfilePage } from './pages/AuthPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ReportWizardPage } from './pages/ReportWizardPage.tsx';
import { ExplorePage } from './pages/ExplorePage.tsx';
import { ItemDetailPage } from './pages/ItemDetailPage.tsx';
import { MatchCentrePage } from './pages/MatchCentrePage.tsx';
import { VerificationPage } from './pages/VerificationPage.tsx';
import { RecoveryPage } from './pages/RecoveryPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import type { AppView, ItemReport } from './shared/types.ts';

const PROTECTED_VIEWS = new Set<AppView>([
  'dashboard',
  'report-lost',
  'report-found',
  'notifications',
  'profile',
  'admin',
  'onboarding',
]);

const PAGE_TITLES: Record<AppView, string> = {
  landing: 'Home',
  auth: 'Sign in',
  onboarding: 'Setup profile',
  dashboard: 'Dashboard',
  'report-lost': 'Report lost item',
  'report-found': 'Report found item',
  explore: 'Explore items',
  'item-detail': 'Item details',
  matches: 'AI Match Centre',
  verification: 'Verification Agent',
  recovery: 'Recovery cases',
  notifications: 'Notifications',
  profile: 'Account & privacy',
  admin: 'Admin dashboard',
};

function AppRouter() {
  const { user, profile, authReady } = useAuth();
  const [view, setView] = useState<AppView>('landing');
  const [postAuthView, setPostAuthView] = useState<AppView>('dashboard');
  const [selectedItem, setSelectedItem] = useState<ItemReport | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<{ id: string | null; isDemo: boolean }>({
    id: null,
    isDemo: false,
  });
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

  const navigate = useCallback(
    (target: AppView, anchor?: string) => {
      if (PROTECTED_VIEWS.has(target) && !user) {
        setPostAuthView(target);
        setView('auth');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setView(target);
      if (anchor) {
        window.setTimeout(() => {
          document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [user],
  );

  // Redirect signed-in users missing campus onboarding when entering workspace
  useEffect(() => {
    if (!authReady) return;
    if (user && profile && !profile.onboardingComplete && PROTECTED_VIEWS.has(view) && view !== 'onboarding') {
      setView('onboarding');
    }
    if (!user && PROTECTED_VIEWS.has(view)) {
      setPostAuthView(view);
      setView('auth');
    }
  }, [authReady, user, profile, view]);

  const handleSelectItem = (item: ItemReport) => {
    setSelectedItem(item);
    setView('item-detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!authReady && PROTECTED_VIEWS.has(view)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[#DCE9DF] border-t-[#285943]" />
          <p className="text-xs text-[#5A665E]">Loading workspace…</p>
        </div>
      </div>
    );
  }

  if (view === 'landing') {
    return <LandingPage onNavigate={navigate} onSelectItem={handleSelectItem} />;
  }

  if (view === 'auth') {
    return (
      <AuthPage
        onNavigate={navigate}
        onSuccess={() => {
          const dest = postAuthView === 'auth' ? 'dashboard' : postAuthView;
          setView(dest);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    );
  }

  if (view === 'onboarding' && user) {
    return (
      <OnboardingPage
        onComplete={() => {
          setView(postAuthView === 'onboarding' ? 'dashboard' : postAuthView);
        }}
      />
    );
  }

  const renderContent = () => {
    switch (view) {
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={navigate}
            onSelectItem={handleSelectItem}
            onOpenMatch={(matchId) => {
              setActiveMatchId(matchId);
              navigate('matches');
            }}
            onOpenRecovery={(caseId) => {
              setActiveCaseId(caseId);
              navigate('recovery');
            }}
          />
        );
      case 'report-lost':
        return (
          <ReportWizardPage
            reportType="lost"
            onCancel={() => navigate('dashboard')}
            onCompleted={(report, matchCount) => {
              if (matchCount > 0) {
                navigate('matches');
              } else {
                handleSelectItem(report);
              }
            }}
          />
        );
      case 'report-found':
        return (
          <ReportWizardPage
            reportType="found"
            onCancel={() => navigate('dashboard')}
            onCompleted={(report, matchCount) => {
              if (matchCount > 0) {
                navigate('matches');
              } else {
                handleSelectItem(report);
              }
            }}
          />
        );
      case 'explore':
        return <ExplorePage onSelectItem={handleSelectItem} onNavigate={navigate} />;
      case 'item-detail':
        return selectedItem ? (
          <ItemDetailPage
            item={selectedItem}
            onBack={() => navigate('explore')}
            onNavigate={navigate}
            onDeleted={() => {
              setSelectedItem(null);
              navigate('dashboard');
            }}
          />
        ) : (
          <ExplorePage onSelectItem={handleSelectItem} onNavigate={navigate} />
        );
      case 'matches':
        return (
          <MatchCentrePage
            initialMatchId={activeMatchId}
            onNavigate={navigate}
            onStartVerification={(sessionId, isDemo) => {
              setActiveSession({ id: sessionId, isDemo });
              setView('verification');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        );
      case 'verification':
        return (
          <VerificationPage
            initialSessionId={activeSession.id}
            initialDemo={activeSession.isDemo}
            onNavigate={navigate}
            onOpenRecovery={(caseId) => {
              setActiveCaseId(caseId);
              setView('recovery');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        );
      case 'recovery':
        return <RecoveryPage initialCaseId={activeCaseId} onNavigate={navigate} />;
      case 'notifications':
        return (
          <NotificationsPage
            onOpenTarget={(targetView, entityId) => {
              if (targetView === 'matches' && entityId) setActiveMatchId(entityId);
              if (targetView === 'verification' && entityId) {
                setActiveSession({ id: entityId, isDemo: false });
              }
              if (targetView === 'recovery' && entityId) setActiveCaseId(entityId);
              navigate(targetView);
            }}
          />
        );
      case 'profile':
        return <ProfilePage />;
      case 'admin':
        return <AdminDashboardPage />;
      default:
        return <LandingPage onNavigate={navigate} onSelectItem={handleSelectItem} />;
    }
  };

  // Signed-in users enjoy the persistent sidebar workspace shell;
  // Unauthenticated visitors exploring Explore / Demo Match / Demo Verification get the crisp 3-zone public shell.
  if (user) {
    return (
      <WorkspaceShell
        currentView={view}
        pageTitle={PAGE_TITLES[view]}
        onNavigate={navigate}
      >
        {renderContent()}
      </WorkspaceShell>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <PublicHeader currentView={view} onNavigate={navigate} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
        {renderContent()}
      </main>
      <SiteFooter onNavigate={navigate} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
