import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Edit2,
  ExternalLink,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { useDashboardClock } from '../../../hooks/useDashboardClock';
import { Client } from '../../../types/domain';
import { ClientPortalAccessPanel } from './ClientPortalAccessPanel';
import {
  computeEffectiveStatus,
  evaluateCampaignClearance,
  formatDisplayDate,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

interface ClientFormState {
  brandName: string;
  website: string;
  industry: string;
  primaryMarket: string;
  contactName: string;
  contactEmail: string;
  notes: string;
}

const EMPTY_CLIENT_FORM: ClientFormState = {
  brandName: '',
  website: '',
  industry: '',
  primaryMarket: 'United States',
  contactName: '',
  contactEmail: '',
  notes: '',
};

export const ClientsPage: React.FC = () => {
  const { state, addClient, updateClient, deleteClient, canWrite } = useWorkspace();
  const { currentDate } = useDashboardClock();
  const [search, setSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [form, setForm] = useState<ClientFormState>(EMPTY_CLIENT_FORM);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const clientMetrics = useMemo(() => {
    const map = new Map<
      string,
      { creatorsCount: number; assetsCount: number; activeCampaignsCount: number }
    >();

    for (const client of state.clients) {
      const associatedCreatorIds = new Set<string>();
      state.creators.forEach((cr) => {
        if (cr.associatedClientIds.includes(client.id)) associatedCreatorIds.add(cr.id);
      });
      state.contentAssets.forEach((asset) => {
        if (asset.clientId === client.id) associatedCreatorIds.add(asset.creatorId);
      });

      const assetsCount = state.contentAssets.filter((a) => a.clientId === client.id).length;
      const activeCampaignsCount = state.campaigns.filter(
        (camp) =>
          camp.clientId === client.id &&
          (!['Draft', 'Planning', 'Awaiting Approval', 'Paused', 'Completed', 'Cancelled', 'Archived'].includes(camp.status) && camp.endDate >= currentDate)
      ).length;

      map.set(client.id, {
        creatorsCount: associatedCreatorIds.size,
        assetsCount,
        activeCampaignsCount,
      });
    }
    return map;
  }, [state.clients, state.creators, state.contentAssets, state.campaigns, currentDate]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.clients;
    return state.clients.filter(
      (c) =>
        c.brandName.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.primaryMarket.toLowerCase().includes(q)
    );
  }, [state.clients, search]);

  const selectedClient = useMemo(
    () => state.clients.find((c) => c.id === selectedClientId) ?? null,
    [state.clients, selectedClientId]
  );

  const openAddModal = () => {
    if (!canWrite) return;
    setEditingClient(null);
    setForm(EMPTY_CLIENT_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (client: Client) => {
    if (!canWrite) return;
    setEditingClient(client);
    setForm({
      brandName: client.brandName,
      website: client.website,
      industry: client.industry,
      primaryMarket: client.primaryMarket,
      contactName: client.contactName,
      contactEmail: client.contactEmail,
      notes: client.notes,
    });
    setFormError('');
    setModalOpen(true);
  };

  
const handleSave = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!canWrite) return;

  if (!form.brandName.trim() || !form.industry.trim()) {
    setFormError('Brand name and industry are required.');
    return;
  }

  const normalizedWebsite =
    form.website.trim() && !/^https?:\/\//i.test(form.website.trim())
      ? `https://${form.website.trim()}`
      : form.website.trim();

  setIsSaving(true);
  setFormError('');

  try {
    if (editingClient) {
      await updateClient(editingClient.id, {
        ...form,
        website: normalizedWebsite,
      });
    } else {
      await addClient({
        ...form,
        website: normalizedWebsite,
      });
    }

    setModalOpen(false);
  } catch (error) {
    console.error('Error saving client:', error);
    setFormError(
      error instanceof Error ? error.message : 'Unable to save client. Please try again.'
    );
  } finally {
    setIsSaving(false);
  }
};


  // Client Detail View
  if (selectedClient) {
    const clientCreators = state.creators.filter(
      (cr) =>
        cr.associatedClientIds.includes(selectedClient.id) ||
        state.contentAssets.some(
          (a) => a.clientId === selectedClient.id && a.creatorId === cr.id
        )
    );
    const clientAssets = state.contentAssets.filter((a) => a.clientId === selectedClient.id);
    const clientRights = state.usageRights.filter((r) => r.clientId === selectedClient.id);
    const clientCampaigns = state.campaigns.filter((c) => c.clientId === selectedClient.id);

    return (
      <div className="crm-client-detail space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedClientId(null)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>All Clients</span>
            </button>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                {selectedClient.brandName}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{selectedClient.industry}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedClient.primaryMarket}</span>
                {selectedClient.website && (
                  <>
                    <span aria-hidden="true">·</span>
                    <a
                      href={selectedClient.website}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                    >
                      <span>{selectedClient.website.replace(/^https?:\/\//, '')}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </>
                )}
              </div>
            </div>
          </div>

          {canWrite && <button
            type="button"
            onClick={() => openEditModal(selectedClient)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 w-fit"
          >
            <Edit2 className="h-3.5 w-3.5" />
            <span>Edit Client</span>
          </button>}
        </div>

        {/* Client Info + Summary */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Account Contact &amp; Notes
            </h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Primary Contact</dt>
                <dd className="font-medium text-slate-900">
                  {selectedClient.contactName || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Email</dt>
                <dd className="font-medium text-slate-900">
                  {selectedClient.contactEmail || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Added</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {formatDisplayDate(selectedClient.createdAt)}
                </dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-slate-200 pt-3">
              <p className="text-xs font-medium text-slate-700">Licensing Notes</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {selectedClient.notes || 'No licensing notes recorded for this client.'}
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Creators</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {clientCreators.length}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Content Assets</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {clientAssets.length}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Rights Records</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {clientRights.length}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Campaigns</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {clientCampaigns.length}
              </p>
            </div>
          </div>
        </div>

        <ClientPortalAccessPanel clientId={selectedClient.id} contactEmail={selectedClient.contactEmail} canWrite={canWrite} />

        {/* Client Usage Rights & Campaigns */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Licensed Content &amp; Usage Rights
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {clientRights.length === 0 ? (
                <p className="px-5 py-6 text-xs text-slate-500">
                  No usage-rights records logged for this client yet.
                </p>
              ) : (
                clientRights.map((right) => {
                  const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
                  const creator = state.creators.find((c) => c.id === right.creatorId);
                  const status = computeEffectiveStatus(
                    right,
                    state.settings.expiringSoonWindowDays,
                    currentDate
                  );
                  return (
                    <div
                      key={right.id}
                      className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">
                          {asset?.title ?? 'Asset'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {creator?.fullName} · {right.territory} · Expires{' '}
                          <span className="font-mono tabular-nums">
                            {formatDisplayDate(right.expirationDate)}
                          </span>
                        </p>
                      </div>
                      <StatusTag status={status} compact />
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">Client Campaigns</h2>
            </div>
            <div className="divide-y divide-slate-200">
              {clientCampaigns.length === 0 ? (
                <p className="px-5 py-6 text-xs text-slate-500">
                  No campaigns created for this client yet.
                </p>
              ) : (
                clientCampaigns.map((camp) => {
                  const report = evaluateCampaignClearance(
                    camp,
                    state.contentAssets,
                    state.creators,
                    state.usageRights,
                    state.settings.expiringSoonWindowDays,
                    currentDate
                  );
                  return (
                    <div
                      key={camp.id}
                      className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{camp.name}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatDisplayDate(camp.startDate)} – {formatDisplayDate(camp.endDate)} ·{' '}
                          {report.clearedCount}/{report.totalAssets} assets cleared
                        </p>
                      </div>
                      <StatusTag
                        status={report.isCleared ? 'Cleared' : 'Action Required'}
                        compact
                      />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="crm-module-page space-y-7">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Brand Clients
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Manage brand accounts, active creator rosters, and client-level asset counts.
          </p>
        </div>
        {canWrite && <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Client</span>
        </button>}
      </div>

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search clients by brand, industry, or market..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
          />
        </div>
        <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
          {filteredClients.length} clients
        </span>
      </div>

      {/* Table */}
      {filteredClients.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No brand clients match your search"
          description="Add a new brand client or clear your search filter to see all accounts."
          {...(canWrite ? { actionLabel: 'Add Client', onAction: openAddModal } : {})}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Brand Name</th>
                <th className="px-4 py-3 font-medium">Website</th>
                <th className="px-4 py-3 font-medium">Industry</th>
                <th className="px-4 py-3 font-medium text-right">Creators</th>
                <th className="px-4 py-3 font-medium text-right">Content Assets</th>
                <th className="px-4 py-3 font-medium text-right">Active Campaigns</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredClients.map((client) => {
                const counts = clientMetrics.get(client.id) ?? {
                  creatorsCount: 0,
                  assetsCount: 0,
                  activeCampaignsCount: 0,
                };
                return (
                  <tr key={client.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => setSelectedClientId(client.id)}
                        className="font-semibold text-slate-900 hover:text-indigo-600 text-left"
                      >
                        {client.brandName}
                      </button>
                      <div className="text-[11px] text-slate-500">{client.primaryMarket}</div>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                      {client.website ? (
                        <a
                          href={client.website}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 hover:text-indigo-600"
                        >
                          <span>{client.website.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="h-3 w-3 text-slate-400" />
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {client.industry}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums">
                      {counts.creatorsCount}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums">
                      {counts.assetsCount}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums">
                      {counts.activeCampaignsCount}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedClientId(client.id)}
                          className="rounded px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                        >
                          Details
                        </button>
                        {canWrite && <button
                          type="button"
                          onClick={() => openEditModal(client)}
                          aria-label={`Edit ${client.brandName}`}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>}
                        {canWrite && <button
                          type="button"
                          onClick={() => setDeleteTarget(client)}
                          aria-label={`Delete ${client.brandName}`}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Client Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title={editingClient ? `Edit ${editingClient.brandName}` : 'Add Brand Client'}
        subtitle="Create or update a brand account in your agency workspace"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {formError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Brand Name *</label>
              <input
                type="text"
                value={form.brandName}
                onChange={(e) => setForm({ ...form, brandName: e.target.value })}
                placeholder="e.g., Alder Botanicals"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Industry *</label>
              <input
                type="text"
                value={form.industry}
                onChange={(e) => setForm({ ...form, industry: e.target.value })}
                placeholder="e.g., Skincare & Beauty"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Website</label>
              <input
                type="text"
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                placeholder="https://brand.com"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Primary Market</label>
              <input
                type="text"
                value={form.primaryMarket}
                onChange={(e) => setForm({ ...form, primaryMarket: e.target.value })}
                placeholder="United States, UK, Australia"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Primary Contact</label>
              <input
                type="text"
                value={form.contactName}
                onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                placeholder="Hannah Brooks"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Contact Email</label>
              <input
                type="email"
                value={form.contactEmail}
                onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                placeholder="hannah@brand.com"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Licensing &amp; Brand Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Any exclusivity rules, whitelisting requirements, or compliance notes..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
<div className="flex justify-end gap-2.5 pt-2">
  <button
    type="button"
    onClick={() => setModalOpen(false)}
    disabled={isSaving}
    className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
  >
    Cancel
  </button>

  <button
    type="submit"
    disabled={isSaving}
    className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
  >
    {isSaving
      ? 'Saving...'
      : editingClient
        ? 'Save Changes'
        : 'Create Client'}
  </button>
</div>
</form>
</Modal>

{/* Delete Confirmation Modal */}
<Modal
  isOpen={Boolean(deleteTarget)}
  onClose={() => {
    if (isDeleting) return;
    setDeleteTarget(null);
    setDeleteError('');
  }}
  title="Delete Brand Client"
  maxWidthClass="max-w-md"
>
  <div className="space-y-4 text-xs text-slate-600">
    <p>
      Are you sure you want to remove{' '}
      <strong className="text-slate-900">{deleteTarget?.brandName}</strong> from your active
      clients list?
    </p>

    {deleteError && (
      <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
        {deleteError}
      </div>
    )}

    <div className="flex justify-end gap-2.5">
      <button
        type="button"
        onClick={() => {
          if (isDeleting) return;
          setDeleteTarget(null);
          setDeleteError('');
        }}
        disabled={isDeleting}
        className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
      >
        Cancel
      </button>

      <button
        type="button"
        disabled={isDeleting}
        onClick={async () => {
          if (!canWrite || !deleteTarget) return;

          setIsDeleting(true);
          setDeleteError('');

          try {
            await deleteClient(deleteTarget.id);

            if (selectedClientId === deleteTarget.id) {
              setSelectedClientId(null);
            }

            setDeleteTarget(null);
          } catch (error) {
            console.error('Error deleting client:', error);
            setDeleteError(
              error instanceof Error
                ? error.message
                : 'Unable to delete client. Please try again.'
            );
          } finally {
            setIsDeleting(false);
          }
        }}
        className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isDeleting ? 'Deleting...' : 'Delete Client'}
      </button>
    </div>
  </div>
</Modal>

    </div>
  );
};
