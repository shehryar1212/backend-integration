import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit2,
  Eye,
  FileText,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import {
  PermissionStatus,
  Platform,
  Territory,
  UsageRight,
  UsageType,
} from '../../../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  formatDisplayDate,
  REFERENCE_TODAY,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

const PLATFORMS: Platform[] = ['Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'];
const USAGE_TYPES: UsageType[] = [
  'organic',
  'paid advertising',
  'website',
  'email',
  'other',
];
const TERRITORIES: Territory[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'US & UK',
  'US, UK & Australia',
  'Worldwide',
];
const MANUAL_STATUSES: PermissionStatus[] = [
  'Active',
  'Expiring Soon',
  'Expired',
  'Pending Approval',
  'Restricted',
];

interface RightFormState {
  creatorId: string;
  contentAssetId: string;
  clientId: string;
  permissionType: string;
  allowedPlatforms: Platform[];
  usageTypes: UsageType[];
  territory: Territory;
  startDate: string;
  expirationDate: string;
  exclusivityTerms: string;
  usageRestrictions: string;
  documentId: string;
  documentName: string;
  permissionEvidence: string;
  internalNotes: string;
  manualStatus: PermissionStatus;
}

export const UsageRightsPage: React.FC = () => {
  const { state, addUsageRight, updateUsageRight } = useWorkspace();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [usageFilter, setUsageFilter] = useState('ALL');

  const [inspectRight, setInspectRight] = useState<UsageRight | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRight, setEditingRight] = useState<UsageRight | null>(null);
  const [formError, setFormError] = useState('');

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
      startDate: REFERENCE_TODAY,
      expirationDate: '2027-05-25',
      exclusivityTerms: 'None.',
      usageRestrictions: '',
      documentId: '',
      documentName: '',
      permissionEvidence: '',
      internalNotes: '',
      manualStatus: 'Active',
    };
  };

  const [form, setForm] = useState<RightFormState>(buildDefaultForm);

  const enrichedRights = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    return state.usageRights.map((right) => {
      const effectiveStatus = computeEffectiveStatus(right, windowDays, REFERENCE_TODAY);
      const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
      const creator = state.creators.find((c) => c.id === right.creatorId);
      const client = state.clients.find((c) => c.id === right.clientId);
      return {
        right,
        effectiveStatus,
        daysLeft: daysUntil(right.expirationDate, REFERENCE_TODAY),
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
    setEditingRight(null);
    setForm(buildDefaultForm());
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (right: UsageRight) => {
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
      manualStatus: right.manualStatus,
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
      documentName: doc ? doc.fileName : prev.documentName,
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.contentAssetId || !form.creatorId || !form.clientId) {
      setFormError('Creator, content asset, and brand client are all required.');
      return;
    }
    if (!form.startDate || !form.expirationDate) {
      setFormError('Start date and expiration date are required for every permission record.');
      return;
    }
    if (form.expirationDate < form.startDate) {
      setFormError('Expiration date must be on or after the start date.');
      return;
    }
    if (form.allowedPlatforms.length === 0 || form.usageTypes.length === 0) {
      setFormError('Select at least one allowed platform and one usage type.');
      return;
    }

    const payload = {
      ...form,
      permissionType: form.permissionType.trim() || 'Standard Digital License',
      documentId: form.documentId || undefined,
      documentName: form.documentName.trim() || 'No attachment linked',
      permissionEvidence: form.permissionEvidence.trim() || 'Pending evidence documentation',
    };

    if (editingRight) {
      updateUsageRight(editingRight.id, payload);
    } else {
      addUsageRight(payload);
    }
    setModalOpen(false);
  };

  const dateWillForceExpired =
    form.expirationDate && daysUntil(form.expirationDate, REFERENCE_TODAY) < 0;

  return (
    <div className="space-y-6">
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
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Usage Right</span>
        </button>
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
          {MANUAL_STATUSES.map((st) => (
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

      {filteredRights.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No usage-rights records match your filters"
          description="Create an independent usage-rights record for a content asset or clear your filters."
          actionLabel="New Usage Right"
          onAction={openAddModal}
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
                        onClick={() => setInspectRight(right)}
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
                          daysLeft < 0
                            ? 'text-red-600'
                            : daysLeft <= state.settings.expiringSoonWindowDays
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }
                      >
                        {daysLeft < 0
                          ? `Expired ${Math.abs(daysLeft)}d ago`
                          : `${daysLeft}d remaining`}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusTag status={effectiveStatus} compact />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectRight(right)}
                          aria-label={`Inspect ${assetTitle}`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(right)}
                          aria-label={`Edit ${assetTitle} usage right`}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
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
            REFERENCE_TODAY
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
                      {inspectRight.documentName}
                    </p>
                  </div>
                  <div>
                    <p className="font-medium text-slate-700">Permission Evidence</p>
                    <p className="mt-1 text-slate-600">{inspectRight.permissionEvidence}</p>
                  </div>
                </div>
                <div>
                  <p className="font-medium text-slate-700">Internal Notes</p>
                  <p className="mt-1 text-slate-600">
                    {inspectRight.internalNotes || 'No internal notes.'}
                  </p>
                </div>
              </div>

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
        onClose={() => setModalOpen(false)}
        title={editingRight ? 'Edit Usage-Rights Record' : 'Create Usage-Rights Record'}
        subtitle="Permissions are recorded per content asset with mandatory validity dates"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {formError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}

          {dateWillForceExpired && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Expiration date is prior to today ({formatDisplayDate(REFERENCE_TODAY)}). This
                permission will be displayed as <strong>Expired</strong> and blocked from campaign
                clearance.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Content Asset *</label>
              <select
                value={form.contentAssetId}
                onChange={(e) => handleAssetChange(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {state.contentAssets.map((asset) => (
                  <option key={asset.id} value={asset.id}>
                    {asset.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status Override</label>
              <select
                value={form.manualStatus}
                onChange={(e) =>
                  setForm({ ...form, manualStatus: e.target.value as PermissionStatus })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {MANUAL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Creator *</label>
              <select
                value={form.creatorId}
                onChange={(e) => setForm({ ...form, creatorId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {state.creators.map((cr) => (
                  <option key={cr.id} value={cr.id}>
                    {cr.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Brand / Client *</label>
              <select
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {state.clients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.brandName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Permission Type</label>
              <input
                type="text"
                value={form.permissionType}
                onChange={(e) => setForm({ ...form, permissionType: e.target.value })}
                placeholder="e.g., Paid Social & Whitelisting License"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Geographic Territory
              </label>
              <select
                value={form.territory}
                onChange={(e) => setForm({ ...form, territory: e.target.value as Territory })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {TERRITORIES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1.5">
                Allowed Platforms *
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PLATFORMS.map((platform) => {
                  const active = form.allowedPlatforms.includes(platform);
                  return (
                    <button
                      key={platform}
                      type="button"
                      onClick={() => togglePlatform(platform)}
                      className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {platform}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1.5">Usage Type *</label>
              <div className="flex flex-wrap gap-1.5">
                {USAGE_TYPES.map((usage) => {
                  const active = form.usageTypes.includes(usage);
                  return (
                    <button
                      key={usage}
                      type="button"
                      onClick={() => toggleUsageType(usage)}
                      className={`rounded border px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        active
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {usage}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Start Date *</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Expiration Date *</label>
              <input
                type="date"
                value={form.expirationDate}
                onChange={(e) => setForm({ ...form, expirationDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Exclusivity Terms</label>
              <input
                type="text"
                value={form.exclusivityTerms}
                onChange={(e) => setForm({ ...form, exclusivityTerms: e.target.value })}
                placeholder="e.g., 60-day category exclusivity"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Usage Restrictions</label>
              <input
                type="text"
                value={form.usageRestrictions}
                onChange={(e) => setForm({ ...form, usageRestrictions: e.target.value })}
                placeholder="e.g., No print or OOH; no AI voice edits"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Linked Contract / Document
              </label>
              <select
                value={form.documentId}
                onChange={(e) => handleDocumentSelect(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">Custom / Manual Reference</option>
                {state.documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.fileName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Document Reference Name
              </label>
              <input
                type="text"
                value={form.documentName}
                onChange={(e) => setForm({ ...form, documentName: e.target.value })}
                placeholder="Signed_SOW_2026.pdf"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Permission Evidence</label>
            <input
              type="text"
              value={form.permissionEvidence}
              onChange={(e) => setForm({ ...form, permissionEvidence: e.target.value })}
              placeholder="e.g., Countersigned DocuSign #DS-9921 or Creator Email Approval"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Internal Notes</label>
            <textarea
              rows={2}
              value={form.internalNotes}
              onChange={(e) => setForm({ ...form, internalNotes: e.target.value })}
              placeholder="Account manager notes, renewal pricing, or ad buying instructions..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700"
            >
              {editingRight ? 'Save Usage Right' : 'Create Usage Right'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
