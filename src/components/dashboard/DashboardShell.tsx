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
import { supabase } from '../../lib/supabaseClient';
import { DashboardPage } from '../../types/domain';
import { computeEffectiveStatus, REFERENCE_TODAY } from '../../utils/rightsEngine';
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

export const DashboardShell: React.FC<DashboardShellProps> = ({
  activePage,
  onSelectPage,
  onExitToMarketing,
  onLogOut,
}) => {
  const {
    state,
    notifications,
    unreadCount,
    notificationsLoading,
    notificationError,
    markNotificationRead,
    markAllNotificationsRead,
  } = useWorkspace();

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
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
      const s = computeEffectiveStatus(r, windowDays, REFERENCE_TODAY);
      return s === 'Expiring Soon' || s === 'Expired';
    }).length;
  }, [state.usageRights, state.settings.expiringSoonWindowDays]);

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      id: string;
      label: string;
      category: string;
      page: DashboardPage;
    }> = [];

    state.clients.forEach((c) => {
      if (c.brandName.toLowerCase().includes(q) || c.industry.toLowerCase().includes(q)) {
        results.push({ id: c.id, label: c.brandName, category: 'Client', page: 'clients' });
      }
    });
    state.creators.forEach((cr) => {
      if (cr.fullName.toLowerCase().includes(q) || cr.email.toLowerCase().includes(q)) {
        results.push({ id: cr.id, label: cr.fullName, category: 'Creator', page: 'creators' });
      }
    });
    state.contentAssets.forEach((a) => {
      if (a.title.toLowerCase().includes(q)) {
        results.push({ id: a.id, label: a.title, category: 'Content', page: 'content' });
      }
    });
    state.campaigns.forEach((camp) => {
      if (camp.name.toLowerCase().includes(q)) {
        results.push({ id: camp.id, label: camp.name, category: 'Campaign', page: 'campaigns' });
      }
    });
    return results.slice(0, 8);
  }, [globalSearch, state.clients, state.creators, state.contentAssets, state.campaigns]);

  const activeLabel = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Overview';

  const handleNavClick = (page: DashboardPage) => {
    onSelectPage(page);
    setMobileSidebarOpen(false);
  };

  const renderPage = () => {
    switch (activePage) {
      case 'overview':
        return <OverviewPage onNavigate={onSelectPage} />;
      case 'clients':
        return <ClientsPage />;
      case 'creators':
        return <CreatorsPage />;
      case 'content':
        return <ContentLibraryPage />;
      case 'rights':
        return <UsageRightsPage />;
      case 'spark-codes':
        return <SparkCodesPage />;
      case 'campaigns':
        return <CampaignsPage />;
      case 'expiring':
        return <ExpiringSoonPage />;
      case 'documents':
        return <DocumentsPage />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  const sidebarContent = (
    <div className="crm-sidebar flex h-full flex-col justify-between bg-white border-r border-slate-200">
      <div>
        {/* Brand Header */}
        <div className="flex h-[76px] items-center justify-between border-b border-slate-200 px-6">
          <button
            type="button"
            onClick={() => handleNavClick('overview')}
            className="crm-brand font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            Creator Rights Manager
          </button>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close sidebar"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Workspace Identity */}
        <div className="crm-workspace-identity border-b border-slate-200 px-5 py-4">
          <p className="text-[11px] font-medium text-slate-400">Agency Workspace</p>
          <p className="mt-0.5 text-xs font-semibold text-slate-900 truncate">
            {state.settings.agencyName}
          </p>
        </div>

        {/* Primary Navigation */}
        <nav className="space-y-0.5 p-3" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`crm-nav-item flex w-full items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-indigo-600' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'expiring' && attentionCount > 0 && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 tabular-nums">
                    {attentionCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Footer Action: Return to Marketing Page */}
      <div className="border-t border-slate-200 p-3">
        <button
          type="button"
          onClick={handleReturnToMarketing}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
          <span>Back to Homepage</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="crm-app-shell flex min-h-screen bg-slate-50/70 text-slate-900">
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
        <header className="crm-topbar sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation sidebar"
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
              <span className="font-medium text-slate-700">{state.settings.agencyName}</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-900">{activeLabel}</span>
            </div>
          </div>

          {/* Search + Notifications + User Profile */}
          <div className="flex items-center gap-3 flex-1 justify-end max-w-xl">
            {/* Global Search */}
            <div className="relative flex-1 max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={globalSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search clients, creators, assets..."
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:bg-white focus:outline-none"
              />
              {searchFocused && globalSearch.trim() !== '' && (
                <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-md border border-slate-200 bg-white shadow-lg">
                  {searchResults.length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-slate-500">
                      No matching records found.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {searchResults.map((res) => (
                        <button
                          key={`${res.category}_${res.id}`}
                          type="button"
                          onMouseDown={() => {
                            onSelectPage(res.page);
                            setGlobalSearch('');
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-slate-50"
                        >
                          <span className="font-medium text-slate-900 truncate">{res.label}</span>
                          <span className="ml-2 text-[11px] text-slate-400 shrink-0">
                            {res.category}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Open notifications"
                className="relative flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded bg-red-600 px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-lg border border-slate-200 bg-white shadow-lg">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                    <span className="text-xs font-semibold text-slate-900">
                      Rights Alerts ({unreadCount} unread)
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllNotificationsRead()}
                        disabled={notificationsLoading}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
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
                            n.isRead ? 'opacity-65' : 'bg-indigo-50/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                n.category === 'expired'
                                  ? 'text-red-700'
                                  : n.category === 'expiring_soon'
                                  ? 'text-amber-700'
                                  : 'text-indigo-700'
                              }`}
                            >
                              {n.title}
                            </span>
                            {!n.isRead && (
                              <span className="text-[10px] font-medium text-indigo-600">New</span>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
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
                    <p className="text-[11px] text-slate-500">
                      Agency Director · {state.settings.agencyName}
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
        <main className="crm-page-viewport flex-1">
          <div className="mx-auto max-w-7xl">{renderPage()}</div>
        </main>
      </div>
    </div>
  );
};
