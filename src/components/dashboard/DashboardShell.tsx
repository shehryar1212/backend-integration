import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Building2,
  CalendarClock,
  Check,
  FileText,
  FolderOpen,
  Layers,
  LayoutDashboard,
  Lock,
  KeyRound,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useDashboardClock } from '../../hooks/useDashboardClock';
import { supabase } from '../../lib/supabaseClient';
import { WORKSPACE_ROLE_META } from '../../services/supabase/teamService';
import { DashboardPage } from '../../types/domain';
import { computeEffectiveStatus } from '../../utils/rightsEngine';
import { CampaignsPage } from './pages/CampaignsPage';
import { ClientsPage } from './pages/ClientsPage';
import { ContentLibraryPage } from './pages/ContentLibraryPage';
import { CreatorsPage } from './pages/CreatorsPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { ExpiringSoonPage } from './pages/ExpiringSoonPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { SparkCodesPage } from './pages/SparkCodesPage';
import { UsageRightsPage } from './pages/UsageRightsPage';
import { BrandMark } from '../ui/BrandMark';

interface DashboardShellProps {
  activePage: DashboardPage;
  onSelectPage: (page: DashboardPage) => void;
  onExitToMarketing: () => void;
  onLogOut?: () => Promise<void>;
}

const NAV_ITEMS: Array<{
  id: DashboardPage;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Building2 },
  { id: 'creators', label: 'Creators', icon: Users },
  { id: 'content', label: 'Content Library', icon: FolderOpen },
  { id: 'rights', label: 'Usage Rights', icon: ShieldCheck },
  { id: 'spark-codes', label: 'Spark Codes', icon: KeyRound },
  { id: 'campaigns', label: 'Campaigns', icon: Layers },
  { id: 'expiring', label: 'Expiring Soon', icon: CalendarClock },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface GlobalSearchProps {
  onSelectPage: (page: DashboardPage) => void;
}

const GlobalSearch: React.FC<GlobalSearchProps> = React.memo(({ onSelectPage }) => {
  const { state } = useWorkspace();
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ id: string; label: string; category: string; page: DashboardPage }> = [];

    state.clients.forEach((client) => {
      if (client.brandName.toLowerCase().includes(q) || client.industry.toLowerCase().includes(q)) {
        results.push({ id: client.id, label: client.brandName, category: 'Client', page: 'clients' });
      }
    });
    state.creators.forEach((creator) => {
      if (creator.fullName.toLowerCase().includes(q) || creator.email.toLowerCase().includes(q)) {
        results.push({ id: creator.id, label: creator.fullName, category: 'Creator', page: 'creators' });
      }
    });
    state.contentAssets.forEach((asset) => {
      if (asset.title.toLowerCase().includes(q)) {
        results.push({ id: asset.id, label: asset.title, category: 'Content', page: 'content' });
      }
    });
    state.campaigns.forEach((campaign) => {
      if (campaign.name.toLowerCase().includes(q)) {
        results.push({ id: campaign.id, label: campaign.name, category: 'Campaign', page: 'campaigns' });
      }
    });
    return results.slice(0, 8);
  }, [globalSearch, state.clients, state.creators, state.contentAssets, state.campaigns]);

  return (
    <div className="relative flex-1 max-w-xs">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
      <input
        type="text"
        value={globalSearch}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
        onChange={(event) => setGlobalSearch(event.target.value)}
        placeholder="Search clients, creators, assets..."
        className="w-full rounded-md border border-slate-200 bg-[#f7f9fd] py-2 pl-9 pr-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
      />
      {searchFocused && globalSearch.trim() !== '' && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-[0_14px_36px_rgba(15,29,58,0.12)]">
          {searchResults.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-slate-500">No matching records found.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {searchResults.map((result) => (
                <button
                  key={`${result.category}_${result.id}`}
                  type="button"
                  onMouseDown={() => {
                    onSelectPage(result.page);
                    setGlobalSearch('');
                  }}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-blue-50/50"
                >
                  <span className="font-medium text-slate-900 truncate">{result.label}</span>
                  <span className="ml-2 text-[11px] text-slate-400 shrink-0">{result.category}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});


export const DashboardShell: React.FC<DashboardShellProps> = ({
  activePage,
  onSelectPage,
  onExitToMarketing,
  onLogOut,
}) => {
  const {
    state,
    currentRole,
    isReadOnly,
    availableWorkspaces,
    switchWorkspace,
    notifications,
    unreadCount,
    notificationsLoading,
    notificationError,
    markNotificationRead,
    markAllNotificationsRead,
  } = useWorkspace();
  const { currentDate } = useDashboardClock();

  const roleMeta = WORKSPACE_ROLE_META[currentRole];

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [ownerName, setOwnerName] = useState('Workspace Owner');
  const [signOutError, setSignOutError] = useState('');
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogOut = async () => {
    if (!onLogOut || isLoggingOut) return;

    setSignOutError('');
    setIsLoggingOut(true);
    try {
      await onLogOut();
    } catch (error) {
      console.error('Sign out failed:', error);
      setSignOutError(
        error instanceof Error
          ? error.message
          : 'Unable to sign out. Please try again.'
      );
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleReturnToMarketing = () => {
    if (onLogOut) {
      void handleLogOut();
    } else {
      onExitToMarketing();
    }
  };

  useEffect(() => {
    let active = true;

    const loadOwnerName = async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;

      if (!data.user) {
        if (active) setOwnerName('Claire Sutton');
        return;
      }

      const name = [
        data.user.user_metadata?.full_name,
        data.user.user_metadata?.name,
        data.user.user_metadata?.display_name,
      ].find(
        (value): value is string =>
          typeof value === 'string' && value.trim().length > 0
      );

      if (active) setOwnerName(name?.trim() || 'Workspace Owner');
    };

    void loadOwnerName().catch((error: unknown) => {
      if (!active) return;
      console.error('Unable to load the workspace owner name:', error);
      setOwnerName('Workspace Owner');
    });

    return () => {
      active = false;
    };
  }, []);

  const attentionCount = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    return state.usageRights.filter((r) => {
      const s = computeEffectiveStatus(r, windowDays, currentDate);
      return s === 'Expiring Soon' || s === 'Expired';
    }).length;
  }, [state.usageRights, state.settings.expiringSoonWindowDays, currentDate]);

  const activeLabel = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Overview';

  const handleNavClick = (page: DashboardPage) => {
    onSelectPage(page);
    setMobileSidebarOpen(false);
  };

  const pageContent = useMemo(() => {
    switch (activePage) {
      case 'overview': return <OverviewPage onNavigate={onSelectPage} />;
      case 'clients': return <ClientsPage />;
      case 'creators': return <CreatorsPage />;
      case 'content': return <ContentLibraryPage />;
      case 'rights': return <UsageRightsPage />;
      case 'spark-codes': return <SparkCodesPage />;
      case 'campaigns': return <CampaignsPage />;
      case 'expiring': return <ExpiringSoonPage />;
      case 'documents': return <DocumentsPage />;
      case 'settings': return <SettingsPage />;
      default: return <OverviewPage onNavigate={onSelectPage} />;
    }
  }, [activePage, onSelectPage]);

    const sidebarContent = (
    <div className="crm-sidebar flex h-full flex-col justify-between bg-white border-r border-slate-200/80">
      <div>
        {/* Brand Header */}
        <div className="flex h-16 items-center justify-between border-b border-slate-200/80 px-5">
          <button
            type="button"
            onClick={() => handleNavClick('overview')}
            className="text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <BrandMark size="sm" />
          </button>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close sidebar"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Workspace Identity */}
        <div className="border-b border-slate-200/80 bg-[#f7f9fd] px-5 py-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Agency Workspace</p>
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${roleMeta.badgeClass}`}>
              {roleMeta.shortLabel}
            </span>
          </div>
          {availableWorkspaces.length > 1 ? (
            <select
              aria-label="Switch agency workspace"
              value={
                availableWorkspaces.find((w) => w.name === state.settings.agencyName)?.organizationId ??
                availableWorkspaces[0].organizationId
              }
              onChange={(e) => switchWorkspace(e.target.value)}
              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-display text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {availableWorkspaces.map((ws) => (
                <option key={ws.organizationId} value={ws.organizationId}>
                  {ws.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="font-display text-sm font-semibold text-slate-900 truncate">
              {state.settings.agencyName}
            </p>
          )}
        </div>

        {/* Primary Navigation */}
        <nav className="space-y-1 p-3.5" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-[13px] transition-colors ${
                  isActive
                    ? 'bg-[#edf3ff] font-semibold text-blue-800'
                    : 'font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'expiring' && attentionCount > 0 && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 tabular-nums">
                    {attentionCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Footer Action: Return to Marketing Page */}
      <div className="border-t border-slate-200/80 p-3.5">
        <button
          type="button"
          onClick={handleReturnToMarketing}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
          <span>Back to Homepage</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="crm-app-shell flex min-h-screen bg-[#f7f9fd] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0">{sidebarContent}</aside>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <div className="fixed inset-0 bg-slate-900/40" />
          <aside
            className="relative z-10 w-[260px] max-w-[85vw] h-full"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/95 backdrop-blur-md px-5 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation sidebar"
              className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-[13px] text-slate-500 whitespace-nowrap">
              <span className="font-medium text-slate-600">{state.settings.agencyName}</span>
              <span aria-hidden="true" className="text-slate-300">/</span>
              <span className="font-semibold text-blue-700">{activeLabel}</span>
            </div>
          </div>

          {/* Search + Notifications + User Profile */}
          <div className="flex items-center gap-3 flex-1 justify-end max-w-xl">
            <GlobalSearch onSelectPage={onSelectPage} />

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Open notifications"
                className="relative flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50/40 hover:text-blue-700"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded bg-red-600 px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-[0_18px_48px_rgba(15,29,58,0.14)]">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                    <span className="text-xs font-semibold text-slate-900">
                      Rights Alerts ({unreadCount} unread)
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllNotificationsRead()}
                        disabled={notificationsLoading}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
                      >
                        <Check className="h-3 w-3" />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notificationError && (
                      <p role="alert" className="px-4 py-3 text-xs text-red-700">
                        {notificationError}
                      </p>
                    )}
                    {notificationsLoading ? (
                      <p className="px-4 py-6 text-center text-xs text-slate-500">
                        Loading rights alerts...
                      </p>
                    ) : notifications.length === 0 ? (
                      notificationError ? null : (
                        <p className="px-4 py-6 text-center text-xs text-slate-500">
                          No active rights alerts.
                        </p>
                      )
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            void markNotificationRead(n.id);
                            setNotificationsOpen(false);
                            onSelectPage(n.targetPage);
                          }}
                          className={`w-full px-4 py-3 text-left transition-colors hover:bg-slate-50 ${
                            n.isRead ? 'opacity-65' : 'bg-blue-50/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-semibold ${
                                n.category === 'expired'
                                  ? 'text-red-700'
                                  : n.category === 'expiring_soon'
                                  ? 'text-amber-700'
                                  : 'text-blue-700'
                              }`}
                            >
                              {n.title}
                            </span>
                            {!n.isRead && (
                              <span className="text-[10px] font-semibold text-blue-700">New</span>
                            )}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600">
                            {n.description}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotificationsOpen(false);
                }}
                className="flex items-center gap-2 rounded-md border border-slate-200 bg-white py-1 pl-1.5 pr-2.5 text-left hover:bg-slate-50"
              >
                <img
                  src="/src/assets/images/avatar_agency_lead_1795638330834.jpg"
                  alt={ownerName}
                  referrerPolicy="no-referrer"
                  className="h-6 w-6 rounded object-cover"
                />
                <span className="hidden md:block text-xs font-medium text-slate-800 whitespace-nowrap">
                  {ownerName}
                </span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg text-xs">
                  <div className="border-b border-slate-100 px-3 py-2">
                    <p className="font-semibold text-slate-900">{ownerName}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {roleMeta.label} · {state.settings.agencyName}
                    </p>
                  </div>
                  {signOutError && (
                    <p role="alert" className="px-3 py-2 text-red-600">
                      {signOutError}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onSelectPage('settings');
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded px-3 py-2 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <Settings className="h-3.5 w-3.5 text-slate-400" />
                    <span>Workspace Settings</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleReturnToMarketing();
                    }}
                    className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-slate-700 hover:bg-slate-100"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
                    <span>Return to Marketing Site</span>
                  </button>
                  {onLogOut && (
                    <button
                      type="button"
                      disabled={isLoggingOut}
                      onClick={() => void handleLogOut()}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <LogOut className="h-3.5 w-3.5 text-slate-400" />
                      <span>{isLoggingOut ? 'Logging Out…' : 'Log Out'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-5 py-7 sm:px-8 lg:px-10 lg:py-9">
          <div className="mx-auto max-w-[1360px] space-y-5">
            {isReadOnly && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                <span className="inline-flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-blue-700" />
                  <span>
                    <strong className="font-semibold text-slate-900">Read-Only Media Buyer access:</strong> you can review clearance, copy Spark Codes & ad briefs, and export reports, while record edits are managed by Account Managers and Admins.
                  </span>
                </span>
              </div>
            )}
            {pageContent}
          </div>
        </main>
      </div>
    </div>
  );
};
