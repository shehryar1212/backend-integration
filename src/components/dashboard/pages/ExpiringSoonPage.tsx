import React, { useMemo, useState } from 'react';
import { CalendarClock, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { UsageRight } from '../../../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
  REFERENCE_TODAY,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

type ExpiryFilter = '7days' | '30days' | 'expired';

export const ExpiringSoonPage: React.FC = () => {
  const { state, updateUsageRight } = useWorkspace();
  const [filter, setFilter] = useState<ExpiryFilter>('30days');
  const [renewTarget, setRenewTarget] = useState<UsageRight | null>(null);
  const [newExpirationDate, setNewExpirationDate] = useState('');
  const [newNotes, setNewNotes] = useState('');

  const items = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    return state.usageRights
      .map((right) => {
        const status = computeEffectiveStatus(right, windowDays, REFERENCE_TODAY);
        const daysLeft = daysUntil(right.expirationDate, REFERENCE_TODAY);
        const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
        const creator = state.creators.find((c) => c.id === right.creatorId);
        const client = state.clients.find((c) => c.id === right.clientId);
        return {
          right,
          status,
          daysLeft,
          assetTitle: asset?.title ?? 'Unknown Asset',
          creatorName: creator?.fullName ?? 'Unknown Creator',
          clientName: client?.brandName ?? 'Unknown Client',
        };
      })
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [
    state.usageRights,
    state.contentAssets,
    state.creators,
    state.clients,
    state.settings.expiringSoonWindowDays,
  ]);

  const counts = useMemo(
    () => ({
      in7: items.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 7).length,
      in30: items.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 30).length,
      expired: items.filter((i) => i.daysLeft < 0 || i.status === 'Expired').length,
    }),
    [items]
  );

  const filteredItems = useMemo(() => {
    if (filter === '7days') {
      return items.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 7);
    }
    if (filter === '30days') {
      return items.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 30);
    }
    return items.filter((i) => i.daysLeft < 0 || i.status === 'Expired');
  }, [items, filter]);

  const openRenewModal = (right: UsageRight) => {
    setRenewTarget(right);
    setNewExpirationDate('2027-05-25');
    setNewNotes(right.internalNotes);
  };

  const handleRenewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget || !newExpirationDate) return;
    updateUsageRight(renewTarget.id, {
      expirationDate: newExpirationDate,
      manualStatus: 'Active',
      internalNotes: newNotes.trim(),
    });
    setRenewTarget(null);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
          Expiring Soon &amp; Lapsed Rights
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Monitor creator permissions approaching expiration and pause or renew expired licenses.
        </p>
      </div>

      {/* Segmented Filter Controls */}
      <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => setFilter('7days')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            filter === '7days'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Expiring in 7 days ({counts.in7})
        </button>
        <button
          type="button"
          onClick={() => setFilter('30days')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            filter === '30days'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Expiring in 30 days ({counts.in30})
        </button>
        <button
          type="button"
          onClick={() => setFilter('expired')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            filter === 'expired'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Already expired ({counts.expired})
        </button>
      </div>

      {filteredItems.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No permissions in this expiry window"
          description="Switch filters to inspect 30-day renewals or already expired creator permissions."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium">Content Asset</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Expiration Date</th>
                <th className="px-4 py-3 font-medium text-right">Time Window</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredItems.map(
                ({ right, status, daysLeft, assetTitle, creatorName, clientName }) => (
                  <tr key={right.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5 font-medium text-slate-900 whitespace-nowrap">
                      {creatorName}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900">{assetTitle}</div>
                      <div className="text-[11px] text-slate-500">{right.permissionType}</div>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {clientName}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-800 tabular-nums whitespace-nowrap">
                      {formatDisplayDate(right.expirationDate)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-[11px] tabular-nums whitespace-nowrap">
                      {daysLeft < 0 ? (
                        <span className="font-semibold text-red-700">
                          {Math.abs(daysLeft)} days overdue
                        </span>
                      ) : (
                        <span className="font-semibold text-amber-700">
                          {daysLeft} days left
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusTag status={status} compact />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openRenewModal(right)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Renew Term</span>
                      </button>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        isOpen={Boolean(renewTarget)}
        onClose={() => setRenewTarget(null)}
        title="Renew Usage-Rights Term"
        subtitle={renewTarget?.permissionType}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleRenewSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              New Expiration Date *
            </label>
            <input
              type="date"
              required
              value={newExpirationDate}
              onChange={(e) => setNewExpirationDate(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Renewal Notes</label>
            <textarea
              rows={3}
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setRenewTarget(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700"
            >
              Update Expiration
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
