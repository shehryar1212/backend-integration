import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { DashboardPage, PermissionStatus } from '../../../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
  getAssetRightsStatus,
  REFERENCE_TODAY,
} from '../../../utils/rightsEngine';
import { AssetThumbnail } from '../../ui/AssetThumbnail';
import { StatusTag } from '../../ui/StatusTag';

interface OverviewPageProps {
  onNavigate: (page: DashboardPage) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onNavigate }) => {
  const { state } = useWorkspace();
  const windowDays = state.settings.expiringSoonWindowDays;

  const metrics = useMemo(() => {
    const counts: Record<PermissionStatus, number> = {
      Active: 0,
      'Expiring Soon': 0,
      Expired: 0,
      'Pending Approval': 0,
      Restricted: 0,
      Upcoming: 0,
      Incomplete: 0,
    };

    const upcoming = state.usageRights
      .map((right) => {
        const status = computeEffectiveStatus(right, windowDays, REFERENCE_TODAY);
        counts[status] += 1;
        const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
        const creator = state.creators.find((c) => c.id === right.creatorId);
        const client = state.clients.find((c) => c.id === right.clientId);
        return {
          right,
          status,
          daysLeft: daysUntil(right.expirationDate, REFERENCE_TODAY),
          assetTitle: asset?.title ?? 'Unknown Asset',
          creatorName: creator?.fullName ?? 'Unknown Creator',
          clientName: client?.brandName ?? 'Unknown Client',
        };
      })
      .filter((item) => item.status === 'Expiring Soon' || item.status === 'Expired')
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const recentAssets = [...state.contentAssets]
      .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded))
      .slice(0, 4);

    return {
      totalContent: state.contentAssets.length,
      counts,
      totalRights: state.usageRights.length,
      upcoming,
      recentAssets,
    };
  }, [state.contentAssets, state.usageRights, state.creators, state.clients, windowDays]);

  const statusBreakdownRows: Array<{
    label: PermissionStatus;
    count: number;
    barClass: string;
  }> = [
    { label: 'Active', count: metrics.counts.Active, barClass: 'bg-emerald-600' },
    { label: 'Expiring Soon', count: metrics.counts['Expiring Soon'], barClass: 'bg-amber-500' },
    { label: 'Expired', count: metrics.counts.Expired, barClass: 'bg-red-600' },
    { label: 'Pending Approval', count: metrics.counts['Pending Approval'], barClass: 'bg-indigo-600' },
    { label: 'Restricted', count: metrics.counts.Restricted, barClass: 'bg-orange-500' },
    { label: 'Upcoming', count: metrics.counts.Upcoming, barClass: 'bg-sky-600' },
    { label: 'Incomplete', count: metrics.counts.Incomplete, barClass: 'bg-slate-500' },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Workspace Overview
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Licensing posture, upcoming expirations, and recent asset activity for{' '}
            {state.settings.agencyName}.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('rights')}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Manage Usage Rights
          </button>
          <button
            type="button"
            onClick={() => onNavigate('campaigns')}
            className="rounded-md bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap"
          >
            Check Campaign Clearance
          </button>
        </div>
      </div>

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('content')}
          className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Total Content Records</span>
            <FolderOpen className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalContent}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Across {state.clients.length} brand clients
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('rights')}
          className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Active Permissions</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {metrics.counts.Active}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Valid beyond {windowDays}-day renewal window
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('expiring')}
          className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-amber-300"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Expiring Soon</span>
            <CalendarClock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {metrics.counts['Expiring Soon']}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Within next {windowDays} days
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('expiring')}
          className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-red-300"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Expired Permissions</span>
            <XCircle className="h-4 w-4 text-red-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-red-700 tabular-nums">
            {metrics.counts.Expired}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Requires pause or renewal
          </p>
        </button>
      </div>

      {/* Main Grid: Expirations Table + Rights Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Upcoming Permission Expirations
              </h2>
              <p className="text-xs text-slate-500">
                Licenses expired or expiring within {windowDays} days
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('expiring')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap"
            >
              <span>View all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Content &amp; Creator</th>
                  <th className="px-4 py-2.5 font-medium">Client</th>
                  <th className="px-4 py-2.5 font-medium">Expiration</th>
                  <th className="px-4 py-2.5 font-medium text-right">Window</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {metrics.upcoming.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                      No upcoming or expired permissions in this window.
                    </td>
                  </tr>
                ) : (
                  metrics.upcoming.map((row) => (
                    <tr
                      key={row.right.id}
                      onClick={() => onNavigate('expiring')}
                      className="cursor-pointer transition-colors hover:bg-slate-50"
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900">{row.assetTitle}</div>
                        <div className="text-[11px] text-slate-500">{row.creatorName}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {row.clientName}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                        {formatDisplayDate(row.right.expirationDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {row.daysLeft < 0 ? (
                          <span className="font-medium text-red-700">
                            {Math.abs(row.daysLeft)}d overdue
                          </span>
                        ) : (
                          <span className="font-medium text-amber-700">
                            {row.daysLeft}d left
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <StatusTag status={row.status} compact />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Rights Status Breakdown */}
        <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Rights Status Breakdown</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {metrics.totalRights} total permission records tracked
            </p>

            {/* Stacked Progress Bar */}
            <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded bg-slate-100">
              {statusBreakdownRows.map((row) => {
                const pct =
                  metrics.totalRights > 0 ? (row.count / metrics.totalRights) * 100 : 0;
                if (pct === 0) return null;
                return (
                  <div
                    key={row.label}
                    style={{ width: `${pct}%` }}
                    className={row.barClass}
                    title={`${row.label}: ${row.count}`}
                  />
                );
              })}
            </div>

            <div className="mt-5 divide-y divide-slate-100">
              {statusBreakdownRows.map((row) => {
                const pct =
                  metrics.totalRights > 0
                    ? Math.round((row.count / metrics.totalRights) * 100)
                    : 0;
                return (
                  <div
                    key={row.label}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-sm ${row.barClass}`} />
                      <span className="font-medium text-slate-700">{row.label}</span>
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="text-slate-900 font-semibold">{row.count}</span>
                      <span className="w-9 text-right text-slate-400">{pct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <div className="flex items-start gap-2 text-xs text-slate-600">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <p>
                Expired permissions are automatically flagged and block campaign clearance until
                renewed.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recently Added Content + Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">Recently Added Content</h2>
            <button
              type="button"
              onClick={() => onNavigate('content')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              <span>Open library</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {metrics.recentAssets.map((asset) => {
              const creator = state.creators.find((c) => c.id === asset.creatorId);
              const client = state.clients.find((c) => c.id === asset.clientId);
              const status = getAssetRightsStatus(
                asset.id,
                state.usageRights,
                windowDays,
                REFERENCE_TODAY
              );
              return (
                <div
                  key={asset.id}
                  className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-slate-50/70"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <AssetThumbnail
                      src={asset.thumbnailUrl}
                      alt={asset.title}
                      contentType={asset.contentType}
                      className="h-12 w-16 shrink-0 rounded border border-slate-200"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {asset.title}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span>{creator?.fullName ?? 'Unknown Creator'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{client?.brandName ?? 'Unassigned'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{asset.platform}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <StatusTag status={status} compact />
                    <a
                      href={asset.contentUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${asset.title} source URL`}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">Recent Activity</h2>
          </div>
          <div className="divide-y divide-slate-200">
            {state.activityLog.length === 0 ? (
              <p className="px-5 py-8 text-center text-slate-500">
                No recent activity yet.
              </p>
            ) : (
              state.activityLog.slice(0, 6).map((item) => (
                <div key={item.id} className="px-5 py-3">
                  <p className="text-xs font-medium text-slate-800">{item.action}</p>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{item.actor}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{item.timestamp}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
