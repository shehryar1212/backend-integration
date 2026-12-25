import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, RefreshCw } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { useDashboardClock } from '../../../hooks/useDashboardClock';
import { SparkCode, UsageRight } from '../../../types/domain';
import { listSparkCodesRecord } from '../../../services/supabase/sparkCodeService';
import { supabase } from '../../../lib/supabaseClient';
import {
  addDaysToISODate,
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

type ExpiryFilter = '7days' | 'threshold' | 'expired';

export const ExpiringSoonPage: React.FC = () => {
  const { state, canWrite } = useWorkspace();
  const { currentDate } = useDashboardClock();
  const expiryWindowDays = state.settings.expiringSoonWindowDays;
  const [filter, setFilter] = useState<ExpiryFilter>('threshold');
  const [renewTarget, setRenewTarget] = useState<UsageRight | null>(null);
  const [newExpirationDate, setNewExpirationDate] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [renewError, setRenewError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [renewalLink, setRenewalLink] = useState('');
  const [renewalEmailSent, setRenewalEmailSent] = useState(false);
  const [sparkCodes, setSparkCodes] = useState<SparkCode[]>([]);
  const [sparkCodesLoading, setSparkCodesLoading] = useState(true);
  const [sparkCodesError, setSparkCodesError] = useState('');

  useEffect(() => {
    let active = true;
    listSparkCodesRecord()
      .then((records) => { if (active) setSparkCodes(records); })
      .catch((error: unknown) => {
        if (active) setSparkCodesError(error instanceof Error ? error.message : 'Unable to load Spark Codes.');
      })
      .finally(() => { if (active) setSparkCodesLoading(false); });
    return () => { active = false; };
  }, []);

  const items = useMemo(() => {
    return state.usageRights
      .map((right) => {
        const status = computeEffectiveStatus(right, expiryWindowDays, currentDate);
        const daysLeft = daysUntil(right.expirationDate, currentDate);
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
    expiryWindowDays,
    currentDate,
  ]);

  const counts = useMemo(
    () => ({
      in7: items.filter((i) => i.status === 'Expiring Soon' && i.daysLeft <= 7).length,
      inThreshold: items.filter((i) => i.status === 'Expiring Soon').length,
      expired: items.filter((i) => i.status === 'Expired').length,
    }),
    [items]
  );

  const filteredItems = useMemo(() => {
    if (filter === '7days') {
      return items.filter((i) => i.status === 'Expiring Soon' && i.daysLeft <= 7);
    }
    if (filter === 'threshold') {
      return items.filter((i) => i.status === 'Expiring Soon');
    }
    return items.filter((i) => i.status === 'Expired');
  }, [items, filter]);

  const sparkCodeItems = useMemo(() => {
    const today = currentDate;
    return sparkCodes
      .map((code) => {
        const asset = state.contentAssets.find((item) => item.id === code.contentAssetId);
        const creator = state.creators.find((item) => item.id === asset?.creatorId);
        const client = state.clients.find((item) => item.id === asset?.clientId);
        const daysLeft = daysUntil(code.expirationDate, today);
        const status = code.status === 'Revoked' ? 'Revoked' : daysLeft < 0 ? 'Expired' : code.startDate > today ? 'Upcoming' : 'Active';
        return {
          code,
          assetTitle: asset?.title ?? 'Unknown Asset',
          creatorName: creator?.fullName ?? 'Unknown Creator',
          clientName: client?.brandName ?? 'Unknown Client',
          daysLeft,
          status,
        };
      })
      .filter((item) => item.status !== 'Revoked')
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [sparkCodes, state.contentAssets, state.creators, state.clients, currentDate]);

  const filteredSparkCodes = useMemo(() => {
    if (filter === '7days') return sparkCodeItems.filter((item) => item.status !== 'Expired' && item.daysLeft <= 7);
    if (filter === 'threshold') return sparkCodeItems.filter((item) => item.status !== 'Expired' && item.daysLeft <= expiryWindowDays);
    return sparkCodeItems.filter((item) => item.status === 'Expired');
  }, [sparkCodeItems, filter, expiryWindowDays]);

  const openRenewModal = (right: UsageRight) => {
    if (!canWrite) return;
    setRenewTarget(right);
    setNewExpirationDate(addDaysToISODate(currentDate, 180));
    setNewNotes(right.internalNotes);
    setRenewError('');
    setRenewalLink('');
    setRenewalEmailSent(false);
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!renewTarget || !newExpirationDate) {
      setRenewError('Enter an expiration date.');
      return;
    }
    if (newExpirationDate <= renewTarget.expirationDate) {
      setRenewError('The proposed renewal date must be later than the current expiration date.');
      return;
    }
    if (newExpirationDate < renewTarget.startDate) {
      setRenewError('Expiration date must be on or after the permission start date.');
      return;
    }

    setIsSaving(true);
    setRenewError('');
    try {
      const { data, error } = await supabase.rpc('create_creator_approval_request', {
        p_usage_right_id: renewTarget.id,
        p_expires_in_days: 14,
        p_proposed_expiration_date: newExpirationDate,
        p_renewal_notes: newNotes.trim() || null,
      });
      if (error) throw error;
      if (!data?.request_id || !data?.token) {
        throw new Error('The renewal request was created, but its private link was not returned.');
      }

      const link = `${window.location.origin}/creator-approval?token=${encodeURIComponent(data.token)}`;
      setRenewalLink(link);
      const { error: emailError } = await supabase.functions.invoke('send-creator-approval', {
        body: { requestId: data.request_id, token: data.token },
      });
      if (emailError) {
        setRenewError(`Renewal request created, but email could not be sent: ${emailError.message}. Copy the private link and send it manually.`);
      } else {
        setRenewalEmailSent(true);
      }
    } catch (error) {
      setRenewError(error instanceof Error ? error.message : 'Could not create the renewal request.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="crm-module-page space-y-7">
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
          onClick={() => setFilter('threshold')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            filter === 'threshold'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Expiring in {expiryWindowDays} days ({counts.inThreshold})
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
          description={`Switch filters to inspect ${expiryWindowDays}-day renewals or already expired creator permissions.`}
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
                      {canWrite && <button
                        type="button"
                        onClick={() => openRenewModal(right)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-600"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Request Renewal</span>
                      </button>}
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}

      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">Spark Code Authorizations</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Separate TikTok Spark Ads authorization dates, shown alongside usage-right expirations.
          </p>
        </div>
        {sparkCodesLoading ? (
          <p className="rounded-lg border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">Loading Spark Code expirations…</p>
        ) : sparkCodesError ? (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{sparkCodesError}</p>
        ) : filteredSparkCodes.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="No Spark Codes in this expiry window"
            description="Spark Code authorizations with matching expiration dates will appear here."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Creator</th>
                  <th className="px-4 py-3 font-medium">Content Asset</th>
                  <th className="px-4 py-3 font-medium">Client</th>
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Expiration Date</th>
                  <th className="px-4 py-3 text-right font-medium">Time Window</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSparkCodes.map(({ code, assetTitle, creatorName, clientName, daysLeft, status }) => (
                  <tr key={code.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5 font-medium text-slate-900 whitespace-nowrap">{creatorName}</td>
                    <td className="px-4 py-3.5 text-slate-900">{assetTitle}</td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">{clientName}</td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-700">{code.code}</td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-800 whitespace-nowrap">{formatDisplayDate(code.expirationDate)}</td>
                    <td className="px-4 py-3.5 text-right font-mono text-[11px] whitespace-nowrap">
                      {daysLeft < 0 ? <span className="font-semibold text-red-700">{Math.abs(daysLeft)} days overdue</span> : <span className="font-semibold text-amber-700">{daysLeft} days left</span>}
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">{status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        isOpen={Boolean(renewTarget)}
        onClose={() => setRenewTarget(null)}
        title="Request Usage-Rights Renewal"
        subtitle={renewTarget?.permissionType}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleRenewSubmit} className="space-y-4 text-xs">
          {renewError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {renewError}
            </div>
          )}
          <p className="text-slate-600">Send the creator a private 14-day link to approve or reject this renewal. The current permission end date will remain unchanged until the creator approves.</p>
          <div className="rounded-md bg-slate-50 p-3 text-slate-600">
            Current expiration: <span className="font-medium text-slate-900">{renewTarget ? formatDisplayDate(renewTarget.expirationDate) : ''}</span>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Proposed New Expiration Date *
            </label>
            <input
              type="date"
              required
              min={renewTarget ? addDaysToISODate(renewTarget.expirationDate, 1) : undefined}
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
          {renewalEmailSent && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">Renewal approval email sent successfully. The existing expiration date will change only after approval.</div>}
          {renewalLink && <div className="space-y-2"><label className="block font-medium text-slate-700">Private renewal approval link</label><div className="flex gap-2"><input readOnly value={renewalLink} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-2 text-[11px] text-slate-700" /><button type="button" onClick={() => void navigator.clipboard.writeText(renewalLink)} className="rounded-md border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50">Copy</button></div></div>}
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setRenewTarget(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {!renewalLink && <button
              type="submit"
              disabled={isSaving}
              className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700"
            >
              {isSaving ? 'Sending…' : 'Send Renewal Request'}
            </button>}
          </div>
        </form>
      </Modal>
    </div>
  );
};
