import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit2,
  Eye,
  FileText,
  Loader2,
  Mail,
  Copy,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { supabase } from '../../../lib/supabaseClient';
import {
  Platform,
  Territory,
  UsageRight,
  UsageRightVersion,
  UsageType,
} from '../../../types/domain';
import {
  addDaysToISODate,
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
  getUTCISODate,
  isValidISODate,
  RIGHTS_PLATFORMS,
  RIGHTS_TERRITORIES,
  RIGHTS_USAGE_TYPES,
  validateUsageRight,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

const PLATFORMS: Platform[] = RIGHTS_PLATFORMS;
const USAGE_TYPES: UsageType[] = RIGHTS_USAGE_TYPES;
const TERRITORIES: Territory[] = RIGHTS_TERRITORIES;
const DISPLAY_STATUSES = ['Active', 'Upcoming', 'Expiring Soon', 'Expired', 'Incomplete'] as const;

interface RightFormState {
  creatorId: string;
  contentAssetId: string;
  clientId: string;
  permissionType: string;
  allowedPlatforms: Platform[];
  usageTypes: UsageType[];
  territory: Territory | '';
  startDate: string;
  expirationDate: string;
  exclusivityTerms: string;
  usageRestrictions: string;
  documentId: string;
  documentName: string;
  permissionEvidence: string;
  internalNotes: string;
}

export const UsageRightsPage: React.FC = () => {
  const {
    state,
    canWrite,
    addUsageRight,
    updateUsageRight,
    deleteUsageRight,
    getUsageRightVersions,
  } = useWorkspace();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [usageFilter, setUsageFilter] = useState('ALL');

  const [inspectRight, setInspectRight] = useState<UsageRight | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRight, setEditingRight] = useState<UsageRight | null>(null);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UsageRight | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [history, setHistory] = useState<UsageRightVersion[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [today, setToday] = useState(getUTCISODate);
  const [approvalHistory, setApprovalHistory] = useState<Array<{
    id: string;
    usage_right_id: string;
    creator_name: string;
    status: string;
    response_note: string | null;
    created_at: string;
    expires_at: string;
    responded_at: string | null;
    terms_snapshot: Record<string, unknown>;
  }>>([]);
  const [approvalRight, setApprovalRight] = useState<UsageRight | null>(null);
  const [approvalType, setApprovalType] = useState<'standard' | 'renewal'>('standard');
  const [renewalDate, setRenewalDate] = useState('');
  const [renewalNotes, setRenewalNotes] = useState('');
  const [approvalLink, setApprovalLink] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [approvalEmailSent, setApprovalEmailSent] = useState(false);
  const [isCreatingApproval, setIsCreatingApproval] = useState(false);
  const [isUpdatingApprovalRequest, setIsUpdatingApprovalRequest] = useState(false);
  const [approvalActionMessage, setApprovalActionMessage] = useState('');

  const refreshApprovalHistory = async () => {
    const { data, error } = await supabase
      .from('creator_approval_requests')
      .select('id, usage_right_id, creator_name, status, response_note, created_at, expires_at, responded_at, terms_snapshot')
      .order('created_at', { ascending: false });
    if (!error && data) setApprovalHistory(data);
  };

  useEffect(() => {
    void refreshApprovalHistory();
  }, []);

  const latestApprovalByRight = useMemo(() => {
    const latest = new Map<string, (typeof approvalHistory)[number]>();
    approvalHistory.forEach((request) => {
      if (!latest.has(request.usage_right_id)) latest.set(request.usage_right_id, request);
    });
    return latest;
  }, [approvalHistory]);

  const handleRevokeApprovalRequest = async (request: (typeof approvalHistory)[number]) => {
    if (!canWrite || !window.confirm('Revoke this creator approval link? The creator will no longer be able to use it.')) return;
    setIsUpdatingApprovalRequest(true);
    setApprovalActionMessage('');
    try {
      const { error } = await supabase.rpc('revoke_creator_approval_request', {
        p_request_id: request.id,
      });
      if (error) throw error;
      await refreshApprovalHistory();
      setApprovalActionMessage('The creator approval link has been revoked.');
    } catch (error) {
      setApprovalActionMessage(error instanceof Error ? error.message : 'Could not revoke the approval link.');
    } finally {
      setIsUpdatingApprovalRequest(false);
    }
  };

  const handleReissueApprovalRequest = async (request: (typeof approvalHistory)[number]) => {
    if (!canWrite) return;
    const right = state.usageRights.find((item) => item.id === request.usage_right_id);
    if (!right) {
      setApprovalActionMessage('The usage-rights record linked to this request is no longer available.');
      return;
    }
    setApprovalRight(right);
    const terms = request.terms_snapshot ?? {};
    const isRenewal = terms.approvalType === 'renewal';
    setApprovalType(isRenewal ? 'renewal' : 'standard');
    setRenewalDate(typeof terms.proposedExpirationDate === 'string' ? terms.proposedExpirationDate : '');
    setRenewalNotes(typeof terms.renewalNotes === 'string' ? terms.renewalNotes : '');
    setApprovalLink('');
    setApprovalError('');
    setApprovalEmailSent(false);
    setIsCreatingApproval(true);
    setApprovalActionMessage('');
    try {
      const { data, error } = await supabase.rpc('reissue_creator_approval_request', {
        p_request_id: request.id,
        p_expires_in_days: 14,
      });
      if (error) throw error;
      if (!data?.request_id || !data?.token) {
        throw new Error('The new approval request was created, but its secure link was not returned.');
      }
      const link = `${window.location.origin}/creator-approval?token=${encodeURIComponent(data.token)}`;
      setApprovalLink(link);
      const { error: emailError } = await supabase.functions.invoke('send-creator-approval', {
        body: { requestId: data.request_id, token: data.token },
      });
      if (emailError) {
        setApprovalError(`The request was reissued, but the email could not be sent: ${emailError.message}. Copy the link below and send it manually.`);
      } else {
        setApprovalEmailSent(true);
      }
      await refreshApprovalHistory();
    } catch (error) {
      setApprovalError(error instanceof Error ? error.message : 'Could not reissue the approval request.');
    } finally {
      setIsCreatingApproval(false);
    }
  };

  const handleCreateApprovalRequest = async () => {
    if (!canWrite || !approvalRight) return;
    if (approvalType === 'renewal' && (!renewalDate || renewalDate <= approvalRight.expirationDate)) {
      setApprovalError('Choose a new expiration date later than the current end date.');
      return;
    }
    setIsCreatingApproval(true);
    setApprovalError('');
    setApprovalLink('');
    setApprovalEmailSent(false);
    try {
      const { data, error } = await supabase.rpc('create_creator_approval_request', {
        p_usage_right_id: approvalRight.id,
        p_expires_in_days: 14,
        p_proposed_expiration_date: approvalType === 'renewal' ? renewalDate : null,
        p_renewal_notes: approvalType === 'renewal' ? renewalNotes.trim() || null : null,
      });
      if (error) throw error;
      if (!data?.request_id || !data?.token) {
        throw new Error('The approval request was created, but its secure link was not returned.');
      }
      const link = `${window.location.origin}/creator-approval?token=${encodeURIComponent(data.token)}`;
      setApprovalLink(link);

      const { error: emailError } = await supabase.functions.invoke('send-creator-approval', {
        body: { requestId: data.request_id, token: data.token },
      });
      if (emailError) {
        setApprovalError(`The request was created, but the email could not be sent: ${emailError.message}. Copy the link below and send it manually.`);
      } else {
        setApprovalEmailSent(true);
      }
      await refreshApprovalHistory();
    } catch (error) {
      setApprovalError(error instanceof Error ? error.message : 'Could not create the approval request.');
    } finally {
      setIsCreatingApproval(false);
    }
  };

  useEffect(() => {
    const nextUtcDay = addDaysToISODate(today, 1);
    const timeUntilNextUtcDay =
      Date.parse(`${nextUtcDay}T00:00:00.000Z`) - Date.now();
    const timeout = window.setTimeout(
      () => setToday(getUTCISODate()),
      Math.max(0, timeUntilNextUtcDay)
    );

    return () => window.clearTimeout(timeout);
  }, [today]);

  const buildDefaultForm = (): RightFormState => {
    const firstAsset = state.contentAssets[0];
    return {
      creatorId: firstAsset?.creatorId ?? state.creators[0]?.id ?? '',
      contentAssetId: firstAsset?.id ?? '',
      clientId: firstAsset?.clientId ?? state.clients[0]?.id ?? '',
      permissionType: 'Paid Social & Whitelisting License',
      allowedPlatforms: ['Instagram', 'Meta Ads'],
      usageTypes: ['paid advertising', 'organic'],
      territory: state.settings.defaultTerritory,
      startDate: today,
      expirationDate: addDaysToISODate(today, 30),
      exclusivityTerms: 'None.',
      usageRestrictions: '',
      documentId: '',
      documentName: '',
      permissionEvidence: '',
      internalNotes: '',
    };
  };

  const [form, setForm] = useState<RightFormState>(buildDefaultForm);
  const [formStep, setFormStep] = useState(0);

  const enrichedRights = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    const assetsById = new Map(state.contentAssets.map((asset) => [asset.id, asset] as const));
    const creatorsById = new Map(state.creators.map((creator) => [creator.id, creator] as const));
    const clientsById = new Map(state.clients.map((client) => [client.id, client] as const));

    return state.usageRights.map((right) => {
      const effectiveStatus = computeEffectiveStatus(right, windowDays, today);
      const asset = assetsById.get(right.contentAssetId);
      const creator = creatorsById.get(right.creatorId);
      const client = clientsById.get(right.clientId);
      return {
        right,
        effectiveStatus,
        daysLeft: daysUntil(right.expirationDate, today),
        assetTitle: asset?.title ?? 'Unknown Asset',
        creatorName: creator?.fullName ?? 'Unknown Creator',
        clientName: client?.brandName ?? 'Unknown Client',
      };
    });
  }, [
    state.usageRights,
    state.contentAssets,
    state.creators,
    state.clients,
    state.settings.expiringSoonWindowDays,
    today,
  ]);

  const filteredRights = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedRights.filter(
      ({ right, effectiveStatus, assetTitle, creatorName, clientName }) => {
        if (statusFilter !== 'ALL' && effectiveStatus !== statusFilter) return false;
        if (clientFilter !== 'ALL' && right.clientId !== clientFilter) return false;
        if (usageFilter !== 'ALL' && !right.usageTypes.includes(usageFilter as UsageType))
          return false;
        if (!q) return true;
        return (
          assetTitle.toLowerCase().includes(q) ||
          creatorName.toLowerCase().includes(q) ||
          clientName.toLowerCase().includes(q) ||
          right.permissionType.toLowerCase().includes(q)
        );
      }
    );
  }, [enrichedRights, search, statusFilter, clientFilter, usageFilter]);

  const openAddModal = () => {
    if (!canWrite) return;
    setFormStep(0);
    setEditingRight(null);
    setForm(buildDefaultForm());
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (right: UsageRight) => {
    if (!canWrite) return;
    setFormStep(0);
    setEditingRight(right);
    setForm({
      creatorId: right.creatorId,
      contentAssetId: right.contentAssetId,
      clientId: right.clientId,
      permissionType: right.permissionType,
      allowedPlatforms: right.allowedPlatforms,
      usageTypes: right.usageTypes,
      territory: right.territory,
      startDate: right.startDate,
      expirationDate: right.expirationDate,
      exclusivityTerms: right.exclusivityTerms,
      usageRestrictions: right.usageRestrictions,
      documentId: right.documentId ?? '',
      documentName: right.documentName,
      permissionEvidence: right.permissionEvidence,
      internalNotes: right.internalNotes,
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleAssetChange = (assetId: string) => {
    const asset = state.contentAssets.find((a) => a.id === assetId);
    setForm((prev) => ({
      ...prev,
      contentAssetId: assetId,
      creatorId: asset?.creatorId ?? prev.creatorId,
      clientId: asset?.clientId ?? prev.clientId,
    }));
  };

  const togglePlatform = (platform: Platform) => {
    setForm((prev) => ({
      ...prev,
      allowedPlatforms: prev.allowedPlatforms.includes(platform)
        ? prev.allowedPlatforms.filter((p) => p !== platform)
        : [...prev.allowedPlatforms, platform],
    }));
  };

  const toggleUsageType = (usage: UsageType) => {
    setForm((prev) => ({
      ...prev,
      usageTypes: prev.usageTypes.includes(usage)
        ? prev.usageTypes.filter((u) => u !== usage)
        : [...prev.usageTypes, usage],
    }));
  };

  const handleDocumentSelect = (docId: string) => {
    const doc = state.documents.find((d) => d.id === docId);
    setForm((prev) => ({
      ...prev,
      documentId: docId,
      documentName: doc?.fileName ?? '',
    }));
  };

  const openInspectModal = async (right: UsageRight) => {
    setInspectRight(right);
    setHistory([]);
    setHistoryError('');
    setIsLoadingHistory(true);
    try {
      setHistory(await getUsageRightVersions(right.id));
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : 'Could not load rights history.');
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    const asset = state.contentAssets.find((item) => item.id === form.contentAssetId);
    if (!asset || asset.creatorId !== form.creatorId) {
      setFormError('Choose the creator assigned to the selected content asset.');
      return;
    }
    if (asset.clientId && asset.clientId !== form.clientId) {
      setFormError('Choose the client assigned to the selected content asset.');
      return;
    }
    if (form.documentId && !state.documents.some((document) => document.id === form.documentId)) {
      setFormError('Choose a document reference from this workspace.');
      return;
    }
    const payload = {
      ...form,
      permissionType: form.permissionType.trim(),
      documentId: form.documentId || undefined,
      documentName: form.documentName.trim(),
      permissionEvidence: form.permissionEvidence.trim(),
    };
    const validationErrors = validateUsageRight(payload);
    if (validationErrors.length > 0) {
      setFormError(validationErrors[0]);
      return;
    }

    setIsSaving(true);
    setFormError('');
    try {
      if (editingRight) {
        await updateUsageRight(editingRight.id, payload);
      } else {
        await addUsageRight(payload);
      }
      setModalOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save this permission.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !deleteTarget) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteUsageRight(deleteTarget.id);
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete this permission.');
    } finally {
      setIsDeleting(false);
    }
  };

  const dateWillForceExpired =
    isValidISODate(form.expirationDate) &&
    daysUntil(form.expirationDate, today) < 0;

  return (
    <div className="crm-module-page space-y-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Usage Rights
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Per-asset licensing records, platform permissions, territories, validity dates, and
            contract evidence.
          </p>
        </div>
        {canWrite && <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Usage Right</span>
        </button>}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search asset, creator, license..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Permission Statuses</option>
          {DISPLAY_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          aria-label="Filter by client"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Brand Clients</option>
          {state.clients.map((cl) => (
            <option key={cl.id} value={cl.id}>
              {cl.brandName}
            </option>
          ))}
        </select>
        <select
          value={usageFilter}
          onChange={(e) => setUsageFilter(e.target.value)}
          aria-label="Filter by usage type"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Usage Types</option>
          {USAGE_TYPES.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>

      {approvalActionMessage && (
        <div role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          {approvalActionMessage}
        </div>
      )}

      {filteredRights.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No usage-rights records match your filters"
          description="Create an independent usage-rights record for a content asset or clear your filters."
          {...(canWrite ? { actionLabel: 'New Usage Right', onAction: openAddModal } : {})}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Content Asset &amp; Creator</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Allowed Platforms &amp; Usage</th>
                <th className="px-4 py-3 font-medium">Territory</th>
                <th className="px-4 py-3 font-medium">Validity Window</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRights.map(
                ({
                  right,
                  effectiveStatus,
                  daysLeft,
                  assetTitle,
                  creatorName,
                  clientName,
                }) => (
                  <tr key={right.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => void openInspectModal(right)}
                        className="font-semibold text-slate-900 hover:text-indigo-600 text-left"
                      >
                        {assetTitle}
                      </button>
                      <div className="text-[11px] text-slate-500">
                        {creatorName} · {right.permissionType}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {clientName}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-slate-800">{right.allowedPlatforms.join(', ')}</div>
                      <div className="mt-0.5 text-[11px] capitalize text-slate-500">
                        {right.usageTypes.join(' · ')}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {right.territory}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                      <div className="text-slate-800">
                        {formatDisplayDate(right.startDate)} –{' '}
                        {formatDisplayDate(right.expirationDate)}
                      </div>
                      <div
                        className={
                          Number.isNaN(daysLeft)
                            ? 'text-slate-500'
                            : daysLeft < 0
                            ? 'text-red-600'
                            : daysLeft <= state.settings.expiringSoonWindowDays
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }
                      >
                        {Number.isNaN(daysLeft)
                          ? 'Dates incomplete'
                          : daysLeft < 0
                          ? `Expired ${Math.abs(daysLeft)}d ago`
                          : `${daysLeft}d remaining`}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusTag status={effectiveStatus} compact />
                      {latestApprovalByRight.get(right.id) && (() => {
                        const approval = latestApprovalByRight.get(right.id)!;
                        return (
                          <div className="mt-1 max-w-[180px] text-[10px] text-slate-500">
                            Creator: <span className="font-medium capitalize text-slate-700">{approval.status === 'pending' && new Date(approval.expires_at).getTime() <= Date.now() ? 'expired' : approval.status}</span>
                            {approval.responded_at && <div>{new Date(approval.responded_at).toLocaleString()}</div>}
                            {approval.response_note && <div className="mt-0.5 truncate" title={approval.response_note}>Note: {approval.response_note}</div>}
                            {canWrite && (() => {
                              const expired = approval.status === 'expired' ||
                                (approval.status === 'pending' && new Date(approval.expires_at).getTime() <= Date.now());
                              if (approval.status === 'pending' && !expired) {
                                return (
                                  <button
                                    type="button"
                                    disabled={isUpdatingApprovalRequest}
                                    onClick={() => void handleRevokeApprovalRequest(approval)}
                                    className="mt-1 block text-[10px] font-semibold text-red-600 hover:text-red-700 disabled:opacity-50"
                                  >
                                    {isUpdatingApprovalRequest ? 'Updating…' : 'Revoke link'}
                                  </button>
                                );
                              }
                              if (expired) {
                                return (
                                  <button
                                    type="button"
                                    disabled={isCreatingApproval || isUpdatingApprovalRequest}
                                    onClick={() => void handleReissueApprovalRequest(approval)}
                                    className="mt-1 block text-[10px] font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                                  >
                                    {isCreatingApproval ? 'Reissuing…' : 'Reissue request'}
                                  </button>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openInspectModal(right)}
                          aria-label={`Inspect ${assetTitle}`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {canWrite && <button
                          type="button"
                          onClick={() => openEditModal(right)}
                          aria-label={`Edit ${assetTitle} usage right`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>}
                        {canWrite && <>
                        <button
                          type="button"
                          onClick={() => {
                            setApprovalRight(right);
                            setApprovalType('standard');
                            setRenewalDate('');
                            setRenewalNotes('');
                            setApprovalLink('');
                            setApprovalError('');
                            setApprovalEmailSent(false);
                          }}
                          aria-label={`Request creator approval for ${assetTitle}`}
                          title="Request creator approval"
                          className="rounded p-1.5 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700"
                        >
                          <Mail className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setApprovalRight(right);
                            setApprovalType('renewal');
                            setRenewalDate(addDaysToISODate(right.expirationDate, 30));
                            setRenewalNotes('');
                            setApprovalLink('');
                            setApprovalError('');
                            setApprovalEmailSent(false);
                          }}
                          aria-label={`Request permission renewal for ${assetTitle}`}
                          title="Request permission renewal"
                          className="rounded p-1.5 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        </>}
                        {canWrite && <button
                          type="button"
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(right);
                          }}
                          aria-label={`Delete ${assetTitle} usage right`}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>}
                      </div>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Inspect Full 14-Field Record Modal */}
      <Modal
        isOpen={Boolean(inspectRight)}
        onClose={() => setInspectRight(null)}
        title="Usage-Rights Record"
        subtitle={inspectRight?.permissionType}
        maxWidthClass="max-w-2xl"
      >
        {inspectRight && (() => {
          const asset = state.contentAssets.find((a) => a.id === inspectRight.contentAssetId);
          const creator = state.creators.find((c) => c.id === inspectRight.creatorId);
          const client = state.clients.find((c) => c.id === inspectRight.clientId);
          const effectiveStatus = computeEffectiveStatus(
            inspectRight,
            state.settings.expiringSoonWindowDays,
            today
          );

          return (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="font-semibold text-slate-900">{asset?.title ?? 'Content Asset'}</p>
                  <p className="mt-0.5 text-slate-500">
                    {creator?.fullName} · {client?.brandName}
                  </p>
                </div>
                <StatusTag status={effectiveStatus} />
              </div>

              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Permission Type</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {inspectRight.permissionType}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Geographic Territory</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{inspectRight.territory}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Allowed Platforms</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">
                    {inspectRight.allowedPlatforms.join(', ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Usage Type</dt>
                  <dd className="mt-0.5 font-medium capitalize text-slate-900">
                    {inspectRight.usageTypes.join(', ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Start Date</dt>
                  <dd className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                    {formatDisplayDate(inspectRight.startDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Expiration Date</dt>
                  <dd className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                    {formatDisplayDate(inspectRight.expirationDate)}
                  </dd>
                </div>
              </dl>

              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div>
                  <p className="font-medium text-slate-700">Exclusivity Terms</p>
                  <p className="mt-1 text-slate-600">{inspectRight.exclusivityTerms || 'None'}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-700">Usage Restrictions</p>
                  <p className="mt-1 text-slate-600">
                    {inspectRight.usageRestrictions || 'No additional restrictions logged.'}
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <p className="font-medium text-slate-700">Contract / Document Attachment</p>
                    <p className="mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-800">
                      <FileText className="h-3.5 w-3.5 text-indigo-600" />
                      {inspectRight.documentName || 'No document reference linked.'}
                    </p>
                  </div>
                  <div>
                    <p className="font-medium text-slate-700">Permission Evidence</p>
                    <p className="mt-1 text-slate-600">
                      {inspectRight.permissionEvidence || 'No permission evidence recorded.'}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Linked documents are stored privately in this workspace. Their presence does not independently verify consent or legal validity.
                </p>
                <div>
                  <p className="font-medium text-slate-700">Internal Notes</p>
                  <p className="mt-1 text-slate-600">
                    {inspectRight.internalNotes || 'No internal notes.'}
                  </p>
                </div>
              </div>

              <section className="space-y-2 border-t border-slate-200 pt-4">
                <h3 className="font-semibold text-slate-900">Previous Versions</h3>
                {isLoadingHistory ? (
                  <p className="text-slate-500">Loading rights history…</p>
                ) : historyError ? (
                  <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
                    {historyError}
                  </p>
                ) : history.length === 0 ? (
                  <p className="text-slate-500">No previous versions have been recorded.</p>
                ) : (
                  <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
                    {history.map((version) => {
                      const previousCreator = state.creators.find(
                        (item) => item.id === version.snapshot.creatorId
                      );
                      const previousAsset = state.contentAssets.find(
                        (item) => item.id === version.snapshot.contentAssetId
                      );
                      const previousClient = state.clients.find(
                        (item) => item.id === version.snapshot.clientId
                      );
                      return (
                        <article key={version.id} className="rounded-md border border-slate-200 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-medium text-slate-900">
                                {new Date(version.createdAt).toLocaleString()}
                              </p>
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                {version.createdBy ? `Member ID: ${version.createdBy}` : 'Actor not available'}
                              </p>
                            </div>
                            <StatusTag
                              status={computeEffectiveStatus(version.snapshot, state.settings.expiringSoonWindowDays, today)}
                              compact
                            />
                          </div>
                          <dl className="mt-2 grid grid-cols-1 gap-2 text-slate-600 sm:grid-cols-2">
                            <div>
                              <dt className="font-medium text-slate-700">Creator / Asset / Client</dt>
                              <dd>
                                {previousCreator?.fullName ?? 'Unknown creator'} /{' '}
                                {previousAsset?.title ?? 'Unknown asset'} /{' '}
                                {previousClient?.brandName ?? 'Unknown client'}
                              </dd>
                            </div>
                            <div>
                              <dt className="font-medium text-slate-700">Permission</dt>
                              <dd>
                                {version.snapshot.permissionType || 'Unspecified'} ·{' '}
                                {version.snapshot.allowedPlatforms.join(', ') || 'No platforms'} ·{' '}
                                {version.snapshot.usageTypes.join(', ') || 'No usage types'}
                              </dd>
                            </div>
                            <div>
                              <dt className="font-medium text-slate-700">Territory / Term</dt>
                              <dd>
                                {version.snapshot.territory || 'Unspecified'} ·{' '}
                                {version.snapshot.startDate || 'No start'} to{' '}
                                {version.snapshot.expirationDate || 'No expiry'}
                              </dd>
                            </div>
                            <div>
                              <dt className="font-medium text-slate-700">Evidence</dt>
                              <dd>
                                {version.snapshot.permissionEvidence ||
                                  version.snapshot.documentName ||
                                  'No evidence reference'}
                              </dd>
                            </div>
                            <div className="sm:col-span-2">
                              <dt className="font-medium text-slate-700">Restrictions</dt>
                              <dd>
                                {version.snapshot.usageRestrictions || 'None recorded'}
                                {version.snapshot.exclusivityTerms
                                  ? ` · Exclusivity: ${version.snapshot.exclusivityTerms}`
                                  : ''}
                              </dd>
                            </div>
                          </dl>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setInspectRight(null)}
                  className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectRight;
                    setInspectRight(null);
                    openEditModal(target);
                  }}
                  className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700"
                >
                  Edit Usage Right
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Create / Edit Usage Right Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title={editingRight ? 'Edit Usage-Rights Record' : 'Create Usage-Rights Record'}
        subtitle="Permissions are recorded per content asset with mandatory validity dates"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} noValidate className="space-y-5 text-xs">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="font-semibold text-slate-900">Step {formStep + 1} of 5</p>
              <p className="text-slate-500">{['Creator & Client', 'Content Asset', 'Usage Scope', 'License Period', 'Evidence & Review'][formStep]}</p>
            </div>
            <div className="flex gap-1.5" aria-label="Form progress">
              {[0, 1, 2, 3, 4].map((step) => (
                <div key={step} className={`h-1.5 flex-1 rounded-full ${step <= formStep ? 'bg-indigo-600' : 'bg-slate-200'}`} />
              ))}
            </div>
          </div>

          {formError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}

          {dateWillForceExpired && formStep === 3 && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Expiration date is prior to today ({formatDisplayDate(today)}). This permission will be displayed as <strong>Expired</strong> and blocked from campaign clearance.
              </span>
            </div>
          )}

          {formStep === 0 && (
            <section className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900">Who is this permission for?</h3>
                <p className="mt-1 text-slate-500">Choose the creator and the brand client before selecting an asset.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Creator *</label>
                <select required value={form.creatorId} onChange={(e) => setForm({ ...form, creatorId: e.target.value, contentAssetId: '' })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none">
                  <option value="">Select a creator</option>
                  {state.creators.map((creator) => <option key={creator.id} value={creator.id}>{creator.fullName}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Brand / Client *</label>
                <select required value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value, contentAssetId: '' })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none">
                  <option value="">Select a client</option>
                  {state.clients.map((client) => <option key={client.id} value={client.id}>{client.brandName}</option>)}
                </select>
              </div>
            </section>
          )}

          {formStep === 1 && (
            <section className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900">Select the content asset</h3>
                <p className="mt-1 text-slate-500">Only assets assigned to the selected creator and client are shown.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Content Asset *</label>
                <select required value={form.contentAssetId} onChange={(e) => setForm({ ...form, contentAssetId: e.target.value })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none">
                  <option value="">Select a content asset</option>
                  {state.contentAssets.filter((asset) => asset.creatorId === form.creatorId && (!asset.clientId || asset.clientId === form.clientId)).map((asset) => (
                    <option key={asset.id} value={asset.id}>{asset.title}</option>
                  ))}
                </select>
                {form.creatorId && form.clientId && !state.contentAssets.some((asset) => asset.creatorId === form.creatorId && (!asset.clientId || asset.clientId === form.clientId)) && (
                  <p className="mt-2 text-amber-700">No content assets are linked to this creator and client yet. Add or update an asset in Content Library first.</p>
                )}
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Permission Type *</label>
                <input type="text" required value={form.permissionType} onChange={(e) => setForm({ ...form, permissionType: e.target.value })} placeholder="e.g., Paid Social & Whitelisting License" className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
            </section>
          )}

          {formStep === 2 && (
            <section className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900">Define the usage scope</h3>
                <p className="mt-1 text-slate-500">Record where and how the client is permitted to use this content.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Geographic Territory *</label>
                <select required value={form.territory} onChange={(e) => setForm({ ...form, territory: e.target.value as Territory | '' })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none">
                  <option value="">Select a territory</option>
                  {TERRITORIES.map((territory) => <option key={territory} value={territory}>{territory}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block font-medium text-slate-700">Allowed Platforms *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {PLATFORMS.map((platform) => {
                      const active = form.allowedPlatforms.includes(platform);
                      return <button key={platform} type="button" onClick={() => togglePlatform(platform)} className={`rounded border px-2.5 py-1 text-xs font-medium ${active ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{platform}</button>;
                    })}
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block font-medium text-slate-700">Usage Type *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {USAGE_TYPES.map((usage) => {
                      const active = form.usageTypes.includes(usage);
                      return <button key={usage} type="button" onClick={() => toggleUsageType(usage)} className={`rounded border px-2.5 py-1 text-xs font-medium capitalize ${active ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{usage}</button>;
                    })}
                  </div>
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Exclusivity Terms</label>
                <input type="text" value={form.exclusivityTerms} onChange={(e) => setForm({ ...form, exclusivityTerms: e.target.value })} placeholder="e.g., 60-day category exclusivity" className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Usage Restrictions</label>
                <textarea rows={2} value={form.usageRestrictions} onChange={(e) => setForm({ ...form, usageRestrictions: e.target.value })} placeholder="e.g., No print or OOH; no AI voice edits" className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
            </section>
          )}

          {formStep === 3 && (
            <section className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900">Set the license period</h3>
                <p className="mt-1 text-slate-500">Set when the recorded permission starts and expires.</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Start Date *</label>
                  <input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Expiration Date *</label>
                  <input type="date" required value={form.expirationDate} onChange={(e) => setForm({ ...form, expirationDate: e.target.value })} className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none" />
                </div>
              </div>
              <p className="text-xs text-slate-500">Status is calculated automatically from the license dates and whether the required rights information and evidence are recorded.</p>
            </section>
          )}

          {formStep === 4 && (
            <section className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900">Evidence and final review</h3>
                <p className="mt-1 text-slate-500">Add the reference your team uses to locate the permission evidence.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Linked Contract / Document</label>
                <select value={form.documentId} onChange={(e) => handleDocumentSelect(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none">
                  <option value="">Custom / Manual Reference</option>
                  {state.documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title} · {doc.fileName}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Document Reference Name</label>
                <input type="text" value={form.documentName} onChange={(e) => setForm({ ...form, documentName: e.target.value })} placeholder="Signed_SOW_2026.pdf" className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
              <p className="text-[11px] text-amber-800">Linked document entries are metadata references only. This app does not upload or verify files.</p>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Permission Evidence or Link a Document *</label>
                <input type="text" required value={form.permissionEvidence} onChange={(e) => setForm({ ...form, permissionEvidence: e.target.value })} placeholder="e.g., Countersigned DocuSign #DS-9921 or Creator Email Approval" className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Internal Notes</label>
                <textarea rows={2} value={form.internalNotes} onChange={(e) => setForm({ ...form, internalNotes: e.target.value })} placeholder="Account manager notes, renewal pricing, or ad buying instructions..." className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none" />
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <h4 className="font-semibold text-slate-900">Permission summary</h4>
                <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div><dt className="text-slate-500">Creator</dt><dd className="font-medium text-slate-900">{state.creators.find((item) => item.id === form.creatorId)?.fullName || 'Not selected'}</dd></div>
                  <div><dt className="text-slate-500">Client</dt><dd className="font-medium text-slate-900">{state.clients.find((item) => item.id === form.clientId)?.brandName || 'Not selected'}</dd></div>
                  <div><dt className="text-slate-500">Content Asset</dt><dd className="font-medium text-slate-900">{state.contentAssets.find((item) => item.id === form.contentAssetId)?.title || 'Not selected'}</dd></div>
                  <div><dt className="text-slate-500">Permission Type</dt><dd className="font-medium text-slate-900">{form.permissionType || 'Not specified'}</dd></div>
                  <div><dt className="text-slate-500">Platforms</dt><dd className="font-medium text-slate-900">{form.allowedPlatforms.join(', ') || 'None selected'}</dd></div>
                  <div><dt className="text-slate-500">Usage</dt><dd className="font-medium text-slate-900">{form.usageTypes.join(', ') || 'None selected'}</dd></div>
                  <div><dt className="text-slate-500">Territory</dt><dd className="font-medium text-slate-900">{form.territory || 'Not selected'}</dd></div>
                  <div><dt className="text-slate-500">License Period</dt><dd className="font-medium text-slate-900">{form.startDate} to {form.expirationDate}</dd></div>
                </dl>
              </div>
            </section>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-4">
            <button type="button" disabled={formStep === 0 || isSaving} onClick={() => { setFormError(''); setFormStep((step) => Math.max(0, step - 1)); }} className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40">Back</button>
            <div className="flex gap-2">
              <button type="button" disabled={isSaving} onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              {formStep < 4 ? (
                <button type="button" onClick={() => {
                  setFormError('');
                  if (formStep === 0 && (!form.creatorId || !form.clientId)) { setFormError('Select a creator and client to continue.'); return; }
                  if (formStep === 1) {
                    const asset = state.contentAssets.find((item) => item.id === form.contentAssetId);
                    if (!asset || asset.creatorId !== form.creatorId || asset.clientId !== form.clientId) { setFormError('Select a content asset linked to the chosen creator and client.'); return; }
                    if (!form.permissionType.trim()) { setFormError('Enter a permission type to continue.'); return; }
                  }
                  if (formStep === 2 && (!form.territory || form.allowedPlatforms.length === 0 || form.usageTypes.length === 0)) { setFormError('Select a territory, at least one platform, and at least one usage type.'); return; }
                  if (formStep === 3 && (!isValidISODate(form.startDate) || !isValidISODate(form.expirationDate))) { setFormError('Enter valid start and expiration dates.'); return; }
                  setFormStep((step) => Math.min(4, step + 1));
                }} className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700">Continue</button>
              ) : (
                <button type="submit" disabled={isSaving} className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                  {isSaving && <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" />}
                  {isSaving ? 'Saving…' : editingRight ? 'Save Usage Right' : 'Create Usage Right'}
                </button>
              )}
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(approvalRight)}
        onClose={() => {
          if (!isCreatingApproval) {
            setApprovalRight(null);
            setApprovalLink('');
            setApprovalError('');
          }
        }}
        title={approvalType === 'renewal' ? "Request permission renewal" : "Request creator approval"}
        subtitle={approvalRight?.permissionType}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600">
            {approvalType === 'renewal' ? 'Send a 14-day private link asking the creator to approve a proposed extension of the current permission.' : 'Send a 14-day private approval link to the creator. They can review the terms and approve or reject them without creating an account.'}
          </p>
          {approvalRight && (() => {
            const creator = state.creators.find((item) => item.id === approvalRight.creatorId);
            return (
              <div className="rounded-md bg-slate-50 p-3">
                <p className="font-semibold text-slate-900">{creator?.fullName ?? 'Creator'}</p>
                <p className="mt-1 text-slate-600">{creator?.email || 'No creator email saved'}</p>
              </div>
            );
          })()}
          {approvalType === 'renewal' && approvalRight && (
            <div className="space-y-3 rounded-md border border-slate-200 p-3">
              <div>
                <label className="mb-1 block font-medium text-slate-700" htmlFor="renewal-expiration-date">Proposed new end date</label>
                <input
                  id="renewal-expiration-date"
                  type="date"
                  min={addDaysToISODate(approvalRight.expirationDate, 1)}
                  value={renewalDate}
                  onChange={(event) => setRenewalDate(event.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-slate-500">Current end date: {formatDisplayDate(approvalRight.expirationDate)}</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700" htmlFor="renewal-notes">Renewal note (optional)</label>
                <textarea
                  id="renewal-notes"
                  rows={2}
                  maxLength={2000}
                  value={renewalNotes}
                  onChange={(event) => setRenewalNotes(event.target.value)}
                  placeholder="Explain the proposed extension or any updated conditions."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none"
                />
              </div>
            </div>
          )}
          {approvalError && (
            <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              {approvalError}
            </div>
          )}
          {approvalEmailSent && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
              Approval email sent successfully.
            </div>
          )}
          {approvalLink && (
            <div className="space-y-2">
              <label className="block font-medium text-slate-700">Private approval link</label>
              <div className="flex gap-2">
                <input readOnly value={approvalLink} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-2 text-[11px] text-slate-700" />
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(approvalLink)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={isCreatingApproval}
              onClick={() => setApprovalRight(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Close
            </button>
            {!approvalLink && (
              <button
                type="button"
                disabled={isCreatingApproval || !state.creators.find((item) => item.id === approvalRight?.creatorId)?.email}
                onClick={() => void handleCreateApprovalRequest()}
                className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {isCreatingApproval ? 'Creating…' : approvalType === 'renewal' ? 'Send renewal request' : 'Create and send link'}
              </button>
            )}
          </div>
          <p className="text-[10px] text-slate-500">
            {approvalType === 'renewal' ? 'The usage-right end date changes only after the creator approves. Rejection leaves the current terms unchanged.' : 'A creator response is recorded separately. It does not mark the usage right as active or count as a signed contract.'}
          </p>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        title="Delete Usage-Rights Record?"
        subtitle={deleteTarget?.permissionType}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600">
            This removes the recorded permission. Campaigns that relied on it may no longer be
            cleared. Database foreign-key rules may also prevent deletion when version history is
            retained.
          </p>
          {deleteError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {deleteError}
            </div>
          )}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => void handleDelete()}
              className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {isDeleting ? 'Deleting…' : 'Delete Permission'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};