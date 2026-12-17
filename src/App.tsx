
import { useEffect, useState } from 'react';
import { DashboardShell } from './components/dashboard/DashboardShell';
import { MarketingPage } from './components/marketing/MarketingPage';
import { FeaturesPage } from './components/marketing/FeaturesPage';
import { AuthPage } from './components/auth/AuthPage';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { DashboardPage } from './types/domain';
import { loadWorkspace } from './services/supabase/workspaceService';
import { setActiveOrganizationId } from './services/supabase/teamService';
import { supabase } from './lib/supabaseClient';
import { WorkspaceState } from './data/seedData';
import { CreatorApprovalPage } from './components/public/CreatorApprovalPage';
import { ClientDraftReviewPage } from './components/public/ClientDraftReviewPage';
import { CreatorWorkflowPortalPage } from './components/public/CreatorWorkflowPortalPage';
import { CreatorContractPortalPage } from './components/public/CreatorContractPortalPage';
import { ClientPortalPage } from './components/public/ClientPortalPage';
import { ClientCampaignApprovalPage } from './components/public/ClientCampaignApprovalPage';
import { TeamInvitePage } from './components/public/TeamInvitePage';

type AuthMode = 'signup' | 'signin' | 'reset';
interface AuthenticatedDashboardProps {
  activePage: DashboardPage;
  onSelectPage: (page: DashboardPage) => void;
  onExitToMarketing: () => Promise<void>;
  onLogOut: () => Promise<void>;
}

function AuthenticatedDashboard({
  activePage,
  onSelectPage,
  onExitToMarketing,
  onLogOut,
}: AuthenticatedDashboardProps) {
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [workspaceNonce, setWorkspaceNonce] = useState(0);
  const [error, setError] = useState('');
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    let cancelled = false;

    const fetchWorkspace = async () => {
      try {
        const data = await loadWorkspace();

        if (!cancelled) {
          setWorkspace(data);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to load your agency workspace.'
          );
        }
      }
    };

    fetchWorkspace();

    return () => {
      cancelled = true;
    };
  }, [workspaceNonce]);

  const handleSwitchWorkspace = (organizationId: string) => {
    setActiveOrganizationId(organizationId);
    setWorkspace(null);
    setWorkspaceNonce((n) => n + 1);
  };

  if (error) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50 px-5">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">
            Unable to load your workspace
          </h1>
          <p className="mt-3 text-sm text-red-600">{error}</p>
          {signOutError && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {signOutError}
            </p>
          )}
          <button
            onClick={async () => {
              setSignOutError('');
              try {
                await onExitToMarketing();
              } catch (signOutFailure) {
                console.error('Sign out failed:', signOutFailure);
                setSignOutError(
                  signOutFailure instanceof Error
                    ? signOutFailure.message
                    : 'Unable to sign out. Please try again.'
                );
              }
            }}
            className="mt-6 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Return to website
          </button>
        </div>
      </main>
    );
  }

  if (!workspace) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">
          Loading your agency workspace...
        </p>
      </main>
    );
  }

  return (
    <WorkspaceProvider
      key={`authenticated-workspace-${workspaceNonce}`}
      initialState={workspace}
      persistToLocalStorage={false}
      persistToSupabase={true}
      onSwitchWorkspace={handleSwitchWorkspace}
    >
      <DashboardShell
        activePage={activePage}
        onSelectPage={onSelectPage}
        onExitToMarketing={onExitToMarketing}
        onLogOut={onLogOut}
      />
    </WorkspaceProvider>
  );
}

export default function App() {
  const isCreatorApprovalPage = window.location.pathname === '/creator-approval';
  const isClientDraftReviewPage = window.location.pathname === '/client-draft-review';
  const isCreatorWorkflowPortalPage = window.location.pathname === '/creator-workflow';
  const isCreatorContractPortalPage = window.location.pathname === '/creator-contract';
  const isClientPortalPage = window.location.pathname === '/client-portal';
  const isClientCampaignApprovalPage = window.location.pathname === '/client-campaign-approval';
  const [isTeamInvitePage, setIsTeamInvitePage] = useState(
    () => window.location.pathname === '/team-invite'
  );
  const currentPath = window.location.pathname;
  const isPasswordReset = currentPath === '/reset-password';
  const isSignupPage = currentPath === '/signup';
  const isSigninPage = currentPath === '/signin';
  const isAuthRoute = isPasswordReset || isSignupPage || isSigninPage;
  const isFeaturesPage = currentPath === '/features';
  const publicView = isFeaturesPage ? 'features' : 'marketing';

  useEffect(() => {
    const title = isFeaturesPage
      ? 'Creator Rights Management Features | Creator Rights Manager'
      : 'Creator Rights Manager | Creator Content Usage Rights & Licensing';
    const description = isFeaturesPage
      ? 'Explore creator rights management features for influencer and UGC agencies, including usage permissions, license dates, expiration monitoring and campaign clearance.'
      : 'Track creator content licenses, usage permissions, expiration dates and campaign clearance in one workspace built for influencer and UGC agencies.';
    const canonicalUrl = isFeaturesPage
      ? 'https://backend-integration-five.vercel.app/features'
      : 'https://backend-integration-five.vercel.app/';

    document.title = title;

    const descriptionTag = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]'
    );
    if (descriptionTag) descriptionTag.content = description;

    const canonicalTag = document.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]'
    );
    if (canonicalTag) canonicalTag.href = canonicalUrl;

    const updateMeta = (selector: string, content: string) => {
      const tag = document.querySelector<HTMLMetaElement>(selector);
      if (tag) tag.content = content;
    };

    updateMeta('meta[property="og:title"]', title);
    updateMeta('meta[property="og:description"]', description);
    updateMeta('meta[property="og:url"]', canonicalUrl);
    updateMeta('meta[name="twitter:title"]', title);
    updateMeta('meta[name="twitter:description"]', description);
  }, [isFeaturesPage]);

  const [view, setView] = useState<
    'marketing' | 'features' | 'dashboard' | 'auth' | 'checking'
  >(isAuthRoute ? 'auth' : publicView);

  const [authMode, setAuthMode] = useState<AuthMode>(
    isPasswordReset ? 'reset' : isSigninPage ? 'signin' : 'signup'
  );
  const [dashboardPage, setDashboardPage] =
    useState<DashboardPage>(() => {
      return (
        (sessionStorage.getItem('dashboardPage') as DashboardPage) ||
        'overview'
      );
    });

  const selectDashboardPage = (page: DashboardPage) => {
    sessionStorage.setItem('dashboardPage', page);
    setDashboardPage(page);
  };

  const openAuth = (mode: AuthMode) => {
    setAuthMode(mode);
    window.history.pushState({}, '', mode === 'signin' ? '/signin' : '/signup');
    setView('auth');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted || isTeamInvitePage) return;
      const currentAuthRoute = ['/signup', '/signin', '/reset-password'].includes(window.location.pathname);

      if (event === 'SIGNED_OUT') {
        sessionStorage.removeItem('dashboardPage');
        if (!currentAuthRoute) setView(publicView);
      } else if (session && !currentAuthRoute) {
        setView('dashboard');
      }
    });

    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (!mounted || isCreatorApprovalPage || isClientDraftReviewPage || isCreatorWorkflowPortalPage || isCreatorContractPortalPage || isClientPortalPage || isClientCampaignApprovalPage || isTeamInvitePage) return;
      const currentAuthRoute = ['/signup', '/signin', '/reset-password'].includes(window.location.pathname);
      if (currentAuthRoute) return;

      if (error) {
        console.error('Session check failed:', error.message);
      }

      setView(session ? 'dashboard' : publicView);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [isAuthRoute, isPasswordReset, isCreatorApprovalPage, isClientDraftReviewPage, isCreatorWorkflowPortalPage, isCreatorContractPortalPage, isClientPortalPage, isClientCampaignApprovalPage, isTeamInvitePage, publicView]);

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path === '/signup' || path === '/signin' || path === '/reset-password') {
        setAuthMode(path === '/reset-password' ? 'reset' : path === '/signin' ? 'signin' : 'signup');
        setView('auth');
      } else {
        setView(path === '/features' ? 'features' : 'marketing');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const exitToMarketing = () => {
    window.history.pushState({}, '', isFeaturesPage ? '/features' : '/');
    setView(publicView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleAuthenticated = () => {
    window.history.replaceState({}, '', '/');
    sessionStorage.setItem('dashboardPage', 'overview');
    setDashboardPage('overview');
    setView('dashboard');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error('Sign out failed:', error.message);
      throw error;
    }

    setActiveOrganizationId(null);
    sessionStorage.removeItem('dashboardPage');
    setView(publicView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (isCreatorApprovalPage) {
    return <CreatorApprovalPage />;
  }

  if (isClientDraftReviewPage) {
    return <ClientDraftReviewPage />;
  }

  if (isCreatorWorkflowPortalPage) {
    return <CreatorWorkflowPortalPage />;
  }

  if (isCreatorContractPortalPage) {
    return <CreatorContractPortalPage />;
  }

  if (isClientPortalPage) {
    return <ClientPortalPage />;
  }

  if (isClientCampaignApprovalPage) {
    return <ClientCampaignApprovalPage />;
  }

  if (isTeamInvitePage) {
    return (
      <TeamInvitePage
        onJoined={() => {
          window.history.replaceState({}, '', '/');
          setIsTeamInvitePage(false);
          handleAuthenticated();
        }}
        onGoToWebsite={() => {
          window.history.replaceState({}, '', '/');
          setIsTeamInvitePage(false);
          setView('marketing');
        }}
      />
    );
  }

  if (view === 'checking') {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50">
      <p className="text-sm text-slate-500">
        Checking your session...
      </p>
    </main>
  );
}
  if (view === 'features') {
    return (
      <FeaturesPage onOpenAuth={openAuth} />
    );
  }

  if (view === 'marketing') {
  return (
    <WorkspaceProvider key="marketing-workspace">
      <MarketingPage onOpenAuth={openAuth} />
    </WorkspaceProvider>
  );
}

  if (view === 'auth') {
    return (
      <AuthPage
        initialMode={authMode}
        onBack={exitToMarketing}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <AuthenticatedDashboard
      activePage={dashboardPage}
      onSelectPage={selectDashboardPage}
      onExitToMarketing={handleSignOut}
      onLogOut={handleSignOut}
    />
  );
}
