/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { DashboardShell } from './components/dashboard/DashboardShell';
import { MarketingPage } from './components/marketing/MarketingPage';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { DashboardPage } from './types/domain';

export default function App() {
  const [view, setView] = useState<'marketing' | 'dashboard'>('marketing');
  const [dashboardPage, setDashboardPage] = useState<DashboardPage>('overview');

  const enterDashboard = (page: DashboardPage = 'overview') => {
    setDashboardPage(page);
    setView('dashboard');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const exitToMarketing = () => {
    setView('marketing');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <WorkspaceProvider>
      {view === 'marketing' ? (
        <MarketingPage onEnterDashboard={enterDashboard} />
      ) : (
        <DashboardShell
          activePage={dashboardPage}
          onSelectPage={setDashboardPage}
          onExitToMarketing={exitToMarketing}
        />
      )}
    </WorkspaceProvider>
  );
}
