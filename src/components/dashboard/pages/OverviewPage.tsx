import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Mail,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { supabase } from '../../../lib/supabaseClient';
import { DashboardPage, PermissionStatus } from '../../../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
  getAssetRightsStatus,
  getUTCISODate,
} from '../../../utils/rightsEngine';
import { AssetThumbnail } from '../../ui/AssetThumbnail';
import { StatusTag } from '../../ui/StatusTag';

interface CreatorApprovalSummary {
  id: string;
  usage_right_id: string;
  creator_name: string;
  status: string;
  created_at: string;
  expires_at: string;
}

interface OverviewPageProps {
  onNavigate: (page: DashboardPage) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onNavigate }) => {
  const { state } = useWorkspace();
  const windowDays = state.settings.expiringSoonWindowDays;
  const [approvalRequests, setApprovalRequests] = useState<CreatorApprovalSummary[]>([]);
  const [approvalLoadError, setApprovalLoadError] = useState('');
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const currentDate = getUTCISODate(new Date(currentTime));

  useEffect(() => {
    const intervalId = window.setInterval(() => setCurrentTime(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let active = true;
    const loadApprovalRequests = async () => {
      try {
        const { data, error } = await supabase
          .from('creator_approval_requests')
          .select('id, usage_right_id, creator_name, status, created_at, expires_at')
          .order('created_at', { ascending: false });
        if (!active) return;
        if (error) {
          setApprovalLoadError('Creator approval requests could not be loaded.');
          return;
        }
        setApprovalRequests((data ?? []) as CreatorApprovalSummary[]);
      } catch {
        if (active) setApprovalLoadError('Creator approval requests could not be loaded.');
      }
    };
    void loadApprovalRequests();
    return () => { active = false; };
  }, []);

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

    const actionItems = state.usageRights
      .map((right) => {
        const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
        const creator = state.creators.find((c) => c.id === right.creatorId);
        const client = state.clients.find((c) => c.id === right.clientId);
        const creatorMismatch = Boolean(asset && right.creatorId !== asset.creatorId);
        const clientMismatch = Boolean(asset?.clientId && right.clientId !== asset.clientId);
        const relationshipMismatch = creatorMismatch || clientMismatch;
        const status = relationshipMismatch
          ? 'Restricted'
          : computeEffectiveStatus(right, windowDays, currentDate);
        counts[status] += 1;
        const daysLeft = daysUntil(right.expirationDate, currentDate);
        if (!['Expired', 'Expiring Soon', 'Pending Approval', 'Restricted', 'Incomplete'].includes(status)) {
          return null;
        }
        const priority: Record<string, number> = {
          Expired: 0,
          'Expiring Soon': 1,
          'Pending Approval': 2,
          Incomplete: 3,
          Restricted: 4,
        };
        const action = relationshipMismatch
          ? 'Review linked records'
          : status === 'Expired'
            ? 'Start renewal'
            : status === 'Expiring Soon'
              ? 'Review renewal'
              : status === 'Pending Approval'
                ? 'Check approval'
                : status === 'Incomplete'
                  ? 'Complete record'
                  : 'Review restrictions';
        const detail = creatorMismatch
          ? 'The recorded creator does not match the creator assigned to this content.'
          : clientMismatch
            ? 'The recorded client does not match the client assigned to this content.'
            : status === 'Expired'
              ? `Expired ${Math.abs(daysLeft)} day(s) ago`
              : status === 'Expiring Soon'
                ? `Expires ${formatDisplayDate(right.expirationDate)} · ${daysLeft} day(s) left`
                : status === 'Pending Approval'
                  ? 'Creator approval is still pending'
                  : status === 'Incomplete'
                    ? 'Required permission details or evidence are missing'
                    : right.usageRestrictions || 'This permission is marked as restricted';
        return {
          id: right.id,
          title: asset?.title ?? 'Unknown Asset',
          subtitle: `${creator?.fullName ?? 'Unknown Creator'} · ${client?.brandName ?? 'Unknown Client'}`,
          status,
          detail,
          action,
          targetPage: status === 'Expired' || status === 'Expiring Soon' ? 'expiring' as DashboardPage : 'rights' as DashboardPage,
          priority: priority[status],
          daysLeft,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const assetsWithoutRights = state.contentAssets
      .filter((asset) => !state.usageRights.some((right) => right.contentAssetId === asset.id))
      .map((asset) => {
        const creator = state.creators.find((item) => item.id === asset.creatorId);
        const client = state.clients.find((item) => item.id === asset.clientId);
        return {
          id: `missing-${asset.id}`,
          title: asset.title,
          subtitle: `${creator?.fullName ?? 'Unknown Creator'} · ${client?.brandName ?? 'Unknown Client'}`,
          status: 'No Rights Recorded' as const,
          detail: 'No usage-rights record is linked to this content',
          action: 'Add usage rights',
          targetPage: 'rights' as DashboardPage,
          priority: 5,
          daysLeft: Number.MAX_SAFE_INTEGER,
        };
      });

    const latestApprovalByRight = new Map<string, CreatorApprovalSummary>();
    approvalRequests.forEach((request) => {
      if (!latestApprovalByRight.has(request.usage_right_id)) {
        latestApprovalByRight.set(request.usage_right_id, request);
      }
    });
    const now = currentTime;
    const pendingApprovalItems = Array.from(latestApprovalByRight.values())
      .filter((request) =>
        request.status === 'pending' &&
        new Date(request.expires_at).getTime() > now &&
        state.usageRights.some((right) => right.id === request.usage_right_id)
      )
      .map((request) => {
        const right = state.usageRights.find((item) => item.id === request.usage_right_id);
        const asset = state.contentAssets.find((item) => item.id === right?.contentAssetId);
        const client = state.clients.find((item) => item.id === right?.clientId);
        const expiryDate = request.expires_at.slice(0, 10);
        return {
          id: `approval-${request.id}`,
          title: asset?.title ?? right?.permissionType ?? 'Usage-right approval',
          subtitle: `${request.creator_name} · ${client?.brandName ?? 'Unknown Client'}`,
          status: 'Pending Approval' as const,
          detail: `Waiting for creator approval · link expires ${formatDisplayDate(expiryDate)}`,
          action: 'Check approval',
          targetPage: 'rights' as DashboardPage,
          priority: 2,
          daysLeft: daysUntil(expiryDate, currentDate),
        };
      });

    const prioritizedActions = [...actionItems, ...pendingApprovalItems, ...assetsWithoutRights]
      .sort((a, b) => a.priority - b.priority || a.daysLeft - b.daysLeft)
      .slice(0, 8);

    const recentAssets = [...state.contentAssets]
      .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded))
      .slice(0, 4);

    return {
      totalContent: state.contentAssets.length,
      counts,
      totalRights: state.usageRights.length,
      pendingApprovalCount: pendingApprovalItems.length,
      actionItems: prioritizedActions,
      totalActions: actionItems.length + pendingApprovalItems.length + assetsWithoutRights.length,
      recentAssets,
    };
  }, [state.contentAssets, state.usageRights, state.creators, state.clients, windowDays, approvalRequests, currentDate, currentTime]);

  const statusBreakdownRows: Array<{
    label: PermissionStatus;
    count: number;
    barClass: string;
  }> = [
    { label: 'Active', count: metrics.counts.Active, barClass: 'bg-emerald-600' },
    { label: 'Expiring Soon', count: metrics.counts['Expiring Soon'], barClass: 'bg-amber-500' },
    { label: 'Expired', count: metrics.counts.Expired, barClass: 'bg-red-600' },
    { label: 'Restricted', count: metrics.counts.Restricted, barClass: 'bg-orange-500' },
    { label: 'Upcoming', count: metrics.counts.Upcoming, barClass: 'bg-sky-600' },
    { label: 'Incomplete', count: metrics.counts.Incomplete, barClass: 'bg-slate-500' },
  ];

  return (
    <div className="crm-overview-page space-y-7">
      {/* Page Header */}
      <div className="crm-overview-header flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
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
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <button
          type="button"
          onClick={() => onNavigate('content')}
          className="crm-metric-card rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300"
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
          className="crm-metric-card rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-amber-300"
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
          onClick={() => onNavigate('rights')}
          className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-indigo-300"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Creator Approvals Pending</span>
            <Mail className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-indigo-700 tabular-nums">
            {approvalLoadError ? '—' : metrics.pendingApprovalCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Active, unexpired creator requests
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('expiring')}
          className="crm-metric-card rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-red-300"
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

      {approvalLoadError && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          {approvalLoadError} The pending approval count is unavailable.
        </p>
      )}

      {/* Main Grid: Action Queue + Rights Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="crm-overview-panel lg:col-span-8 rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Action Required</h2>
              <p className="text-xs text-slate-500">
                {metrics.totalActions} records need attention before their rights can be relied on
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('rights')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 whitespace-nowrap"
            >
              <span>Manage rights</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200">
            {metrics.actionItems.length === 0 ? (
              <div className="px-5 py-9 text-center">
                <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-600" />
                <p className="mt-2 text-sm font-medium text-slate-900">No rights actions pending</p>
                <p className="mt-1 text-xs text-slate-500">Your recorded permissions are active and complete.</p>
              </div>
            ) : (
              metrics.actionItems.map((item) => (
                <div key={item.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-xs font-semibold text-slate-900">{item.title}</p>
                      <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        item.status === 'Expired' ? 'bg-red-50 text-red-700' :
                        item.status === 'Expiring Soon' ? 'bg-amber-50 text-amber-700' :
                        item.status === 'Pending Approval' ? 'bg-indigo-50 text-indigo-700' :
                        item.status === 'No Rights Recorded' ? 'bg-slate-100 text-slate-700' :
                        'bg-orange-50 text-orange-700'
                      }`}>{item.status}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">{item.subtitle}</p>
                    <p className="mt-1 text-xs text-slate-600">{item.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetPage)}
                    className="inline-flex shrink-0 items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {item.action}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
          {metrics.totalActions > metrics.actionItems.length && (
            <div className="border-t border-slate-200 px-5 py-3 text-center">
              <button type="button" onClick={() => onNavigate('rights')} className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
                View all {metrics.totalActions} actions
              </button>
            </div>
          )}
        </div>

        {/* Rights Status Breakdown */}
        <div className="crm-overview-panel lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Rights Status Breakdown</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {metrics.totalRights} total permission records tracked
            </p>

            <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded bg-slate-100">
              {statusBreakdownRows.map((row) => {
                const pct = metrics.totalRights > 0 ? (row.count / metrics.totalRights) * 100 : 0;
                if (pct === 0) return null;
                return <div key={row.label} style={{ width: `${pct}%` }} className={row.barClass} title={`${row.label}: ${row.count}`} />;
              })}
            </div>

            <div className="mt-5 divide-y divide-slate-100">
              {statusBreakdownRows.map((row) => {
                const pct = metrics.totalRights > 0 ? Math.round((row.count / metrics.totalRights) * 100) : 0;
                return (
                  <div key={row.label} className="flex items-center justify-between py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-sm ${row.barClass}`} />
                      <span className="font-medium text-slate-700">{row.label}</span>
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="font-semibold text-slate-900">{row.count}</span>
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
              <p>Expired, incomplete, restricted, and pending permissions may block campaign clearance.</p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recently Added Content + Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="crm-overview-panel lg:col-span-7 rounded-lg border border-slate-200 bg-white">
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
              const linkedRights = state.usageRights.filter((right) => right.contentAssetId === asset.id);
              const matchingRights = linkedRights.filter((right) =>
                right.creatorId === asset.creatorId &&
                (!asset.clientId || right.clientId === asset.clientId)
              );
              const status = matchingRights.length > 0
                ? getAssetRightsStatus(asset.id, matchingRights, windowDays, REFERENCE_TODAY)
                : linkedRights.length > 0
                  ? 'Restricted'
                  : 'No Rights Recorded';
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
