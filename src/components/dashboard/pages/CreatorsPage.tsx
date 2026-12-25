import React, { useMemo, useState } from 'react';
import { CreatorWorkflowPanel } from './CreatorWorkflowPanel';
import { ArrowLeft, Edit2, Mail, Plus, Search, Trash2, Users } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { useDashboardClock } from '../../../hooks/useDashboardClock';
import { Country, Creator, Platform } from '../../../types/domain';
import {
  computeEffectiveStatus,
  formatDisplayDate,
  getAssetRightsStatus,
} from '../../../utils/rightsEngine';
import { AssetThumbnail } from '../../ui/AssetThumbnail';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

const PLATFORMS: Platform[] = ['Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'];
const COUNTRIES: Country[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'Canada',
  'New Zealand',
];

interface CreatorFormState {
  fullName: string;
  email: string;
  instagram: string;
  tiktok: string;
  youtube: string;
  primaryPlatform: Platform;
  country: Country;
  associatedClientIds: string[];
  notes: string;
}

const EMPTY_FORM: CreatorFormState = {
  fullName: '',
  email: '',
  instagram: '',
  tiktok: '',
  youtube: '',
  primaryPlatform: 'TikTok',
  country: 'United States',
  associatedClientIds: [],
  notes: '',
};

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return fallback;
}

export const CreatorsPage: React.FC = () => {
  const { state, addCreator, updateCreator, deleteCreator, canWrite } = useWorkspace();
  const { currentDate } = useDashboardClock();
  const [search, setSearch] = useState('');
  const [countryFilter, setCountryFilter] = useState<string>('ALL');
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [selectedCreatorId, setSelectedCreatorId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCreator, setEditingCreator] = useState<Creator | null>(null);
  const [form, setForm] = useState<CreatorFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Creator | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const filteredCreators = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.creators.filter((c) => {
      if (countryFilter !== 'ALL' && c.country !== countryFilter) return false;
      if (platformFilter !== 'ALL' && c.primaryPlatform !== platformFilter) return false;
      if (!q) return true;
      const handles = [c.socialHandles.instagram, c.socialHandles.tiktok, c.socialHandles.youtube]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        handles.includes(q)
      );
    });
  }, [state.creators, search, countryFilter, platformFilter]);

  const creatorDirectoryLookup = useMemo(() => {
    const clientNames = new Map<string, string>(
      state.clients.map((client) => [client.id, client.brandName] as const)
    );
    const clientsByCreator = new Map<string, string>();
    const assetCounts = new Map<string, number>();

    state.creators.forEach((creator) => {
      const names = creator.associatedClientIds
        .map((clientId) => clientNames.get(clientId))
        .filter((name): name is string => Boolean(name));
      clientsByCreator.set(creator.id, names.join(', '));
    });

    state.contentAssets.forEach((asset) => {
      assetCounts.set(asset.creatorId, (assetCounts.get(asset.creatorId) ?? 0) + 1);
    });

    return { clientsByCreator, assetCounts };
  }, [state.clients, state.creators, state.contentAssets]);

  const selectedCreator = useMemo(
    () => state.creators.find((c) => c.id === selectedCreatorId) ?? null,
    [state.creators, selectedCreatorId]
  );

  const openAddModal = () => {
    setEditingCreator(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (creator: Creator) => {
    setEditingCreator(creator);
    setForm({
      fullName: creator.fullName,
      email: creator.email,
      instagram: creator.socialHandles.instagram ?? '',
      tiktok: creator.socialHandles.tiktok ?? '',
      youtube: creator.socialHandles.youtube ?? '',
      primaryPlatform: creator.primaryPlatform,
      country: creator.country,
      associatedClientIds: creator.associatedClientIds,
      notes: creator.notes,
    });
    setFormError('');
    setModalOpen(true);
  };

  const toggleClientAssociation = (clientId: string) => {
    setForm((prev) => ({
      ...prev,
      associatedClientIds: prev.associatedClientIds.includes(clientId)
        ? prev.associatedClientIds.filter((id) => id !== clientId)
        : [...prev.associatedClientIds, clientId],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.email.trim()) {
      setFormError('Full name and email address are required.');
      return;
    }

    const payload = {
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      socialHandles: {
        instagram: form.instagram.trim() || undefined,
        tiktok: form.tiktok.trim() || undefined,
        youtube: form.youtube.trim() || undefined,
      },
      primaryPlatform: form.primaryPlatform,
      country: form.country,
      associatedClientIds: form.associatedClientIds,
      notes: form.notes.trim(),
    };

    setIsSaving(true);
    setFormError('');
    try {
      if (editingCreator) {
        await updateCreator(editingCreator.id, payload);
      } else {
        await addCreator(payload);
      }
      setModalOpen(false);
    } catch (error) {
      console.error('Error saving creator:', error);
      setFormError(getErrorMessage(error, 'Unable to save creator. Please try again.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteCreator(deleteTarget.id);
      if (selectedCreatorId === deleteTarget.id) {
        setSelectedCreatorId(null);
      }
      setDeleteTarget(null);
    } catch (error) {
      console.error('Error deleting creator:', error);
      setDeleteError(getErrorMessage(error, 'Unable to delete creator. Please try again.'));
    } finally {
      setIsDeleting(false);
    }
  };

  // Creator Profile View
  if (selectedCreator) {
    const creatorAssets = state.contentAssets.filter((a) => a.creatorId === selectedCreator.id);
    const creatorRights = state.usageRights.filter((r) => r.creatorId === selectedCreator.id);
    const associatedClients = state.clients.filter((cl) =>
      selectedCreator.associatedClientIds.includes(cl.id)
    );

    return (
      <div className="crm-module-page crm-creator-detail space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedCreatorId(null)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>All Creators</span>
            </button>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                {selectedCreator.fullName}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{selectedCreator.primaryPlatform}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedCreator.country}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-slate-700">
                  <Mail className="h-3 w-3 text-slate-400" />
                  {selectedCreator.email}
                </span>
              </div>
            </div>
          </div>

          {canWrite && <button
            type="button"
            onClick={() => openEditModal(selectedCreator)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 w-fit"
          >
            <Edit2 className="h-3.5 w-3.5" />
            <span>Edit Creator Profile</span>
          </button>}
        </div>

        {/* Profile Overview Grid */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs">
            <div>
              <h2 className="font-semibold text-slate-900">Social Media Handles</h2>
              <div className="mt-2 space-y-1.5 text-slate-600">
                <p>
                  Instagram:{' '}
                  <span className="font-mono text-slate-900">
                    {selectedCreator.socialHandles.instagram ?? '—'}
                  </span>
                </p>
                <p>
                  TikTok:{' '}
                  <span className="font-mono text-slate-900">
                    {selectedCreator.socialHandles.tiktok ?? '—'}
                  </span>
                </p>
                <p>
                  YouTube:{' '}
                  <span className="font-mono text-slate-900">
                    {selectedCreator.socialHandles.youtube ?? '—'}
                  </span>
                </p>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <h2 className="font-semibold text-slate-900">Associated Brand Clients</h2>
              <p className="mt-1.5 text-slate-700">
                {associatedClients.length > 0
                  ? associatedClients.map((c) => c.brandName).join(' · ')
                  : 'No clients assigned yet'}
              </p>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <h2 className="font-semibold text-slate-900">Agency Notes</h2>
              <p className="mt-1.5 leading-relaxed text-slate-600">
                {selectedCreator.notes || 'No creator notes recorded.'}
              </p>
            </div>
          </div>

          {/* Creator Content Assets */}
          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Content Assets ({creatorAssets.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {creatorAssets.length === 0 ? (
                <p className="px-5 py-6 text-xs text-slate-500">
                  No content assets registered for this creator yet.
                </p>
              ) : (
                creatorAssets.map((asset) => {
                  const client = state.clients.find((c) => c.id === asset.clientId);
                  const status = getAssetRightsStatus(
                    asset.id,
                    state.usageRights,
                    state.settings.expiringSoonWindowDays,
                    currentDate
                  );
                  return (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between gap-4 px-5 py-3 text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <AssetThumbnail
                          src={asset.thumbnailUrl}
                          alt={asset.title}
                          contentType={asset.contentType}
                          className="h-11 w-14 shrink-0 rounded border border-slate-200"
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">{asset.title}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {client?.brandName ?? 'Unassigned'} · {asset.platform} ·{' '}
                            {asset.contentType}
                          </p>
                        </div>
                      </div>
                      <StatusTag status={status} compact />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <CreatorWorkflowPanel creator={selectedCreator} campaigns={state.campaigns} contentAssets={state.contentAssets} canWrite={canWrite} />

        {/* Permission History Table */}
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Permission &amp; Licensing History ({creatorRights.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Content Asset</th>
                  <th className="px-4 py-2.5 font-medium">Client</th>
                  <th className="px-4 py-2.5 font-medium">Permission Type</th>
                  <th className="px-4 py-2.5 font-medium">Territory</th>
                  <th className="px-4 py-2.5 font-medium">Term</th>
                  <th className="px-5 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {creatorRights.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-center text-slate-500">
                      No usage-rights records logged for this creator.
                    </td>
                  </tr>
                ) : (
                  creatorRights.map((right) => {
                    const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
                    const client = state.clients.find((c) => c.id === right.clientId);
                    const status = computeEffectiveStatus(
                      right,
                      state.settings.expiringSoonWindowDays,
                      currentDate
                    );
                    return (
                      <tr key={right.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {asset?.title ?? 'Asset'}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {client?.brandName ?? 'Unknown'}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{right.permissionType}</td>
                        <td className="px-4 py-3 text-slate-600">{right.territory}</td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                          {formatDisplayDate(right.startDate)} –{' '}
                          {formatDisplayDate(right.expirationDate)}
                        </td>
                        <td className="px-5 py-3">
                          <StatusTag status={status} compact />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="crm-module-page space-y-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Creators
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Creator directory, social handles, brand associations, and licensing history.
          </p>
        </div>
        {canWrite && <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Creator</span>
        </button>}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, or handle..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
          />
        </div>
        <select
          value={countryFilter}
          onChange={(e) => setCountryFilter(e.target.value)}
          aria-label="Filter by country"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Countries</option>
          {COUNTRIES.map((country) => (
            <option key={country} value={country}>
              {country}
            </option>
          ))}
        </select>
        <select
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value)}
          aria-label="Filter by primary platform"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Platforms</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {filteredCreators.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No creators found"
          description="Try adjusting your filters or add a new creator profile to your agency roster."
          actionLabel="Add Creator"
          onAction={openAddModal}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium">Handles</th>
                <th className="px-4 py-3 font-medium">Primary Platform</th>
                <th className="px-4 py-3 font-medium">Country</th>
                <th className="px-4 py-3 font-medium">Associated Clients</th>
                <th className="px-4 py-3 font-medium text-right">Assets</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredCreators.map((creator) => {
                const handles = [
                  creator.socialHandles.instagram,
                  creator.socialHandles.tiktok,
                  creator.socialHandles.youtube,
                ]
                  .filter(Boolean)
                  .join(' · ');
                const clients = creatorDirectoryLookup.clientsByCreator.get(creator.id) ?? '';
                const assetCount = creatorDirectoryLookup.assetCounts.get(creator.id) ?? 0;

                return (
                  <tr key={creator.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() => setSelectedCreatorId(creator.id)}
                        className="font-semibold text-slate-900 hover:text-indigo-600 text-left"
                      >
                        {creator.fullName}
                      </button>
                      <div className="text-[11px] text-slate-500">{creator.email}</div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-slate-600">
                      {handles || '—'}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {creator.primaryPlatform}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {creator.country}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 max-w-[220px] truncate">
                      {clients || '—'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-800 tabular-nums">
                      {assetCount}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedCreatorId(creator.id)}
                          className="rounded px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                        >
                          Profile
                        </button>
                        {canWrite && <>
                        <button
                          type="button"
                          onClick={() => openEditModal(creator)}
                          aria-label={`Edit ${creator.fullName}`}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>

                        </>}
                        {canWrite && <button
                          type="button"
                          onClick={() => {
                            setDeleteError('');
                            setDeleteTarget(creator);
                          }}
                          aria-label={`Delete ${creator.fullName}`}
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

      {/* Add / Edit Creator Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title={editingCreator ? `Edit ${editingCreator.fullName}` : 'Add Creator'}
        subtitle="Store creator contact details, handles, and client collaborations"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {formError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="Maya Chen"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="maya@creatorstudio.com"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Primary Platform</label>
              <select
                value={form.primaryPlatform}
                onChange={(e) =>
                  setForm({ ...form, primaryPlatform: e.target.value as Platform })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Country</label>
              <select
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value as Country })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Instagram Handle</label>
              <input
                type="text"
                value={form.instagram}
                onChange={(e) => setForm({ ...form, instagram: e.target.value })}
                placeholder="@handle"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">TikTok Handle</label>
              <input
                type="text"
                value={form.tiktok}
                onChange={(e) => setForm({ ...form, tiktok: e.target.value })}
                placeholder="@handle"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">YouTube Handle</label>
              <input
                type="text"
                value={form.youtube}
                onChange={(e) => setForm({ ...form, youtube: e.target.value })}
                placeholder="@channel"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1.5">
              Associated Brand Clients
            </label>
            <div className="flex flex-wrap gap-2">
              {state.clients.map((cl) => {
                const selected = form.associatedClientIds.includes(cl.id);
                return (
                  <button
                    key={cl.id}
                    type="button"
                    onClick={() => toggleClientAssociation(cl.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {cl.brandName}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Turnaround speed, editing preferences, or contract clauses..."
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
                : editingCreator
                  ? 'Save Creator'
                  : 'Add Creator'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => {
          if (isDeleting) return;
          setDeleteTarget(null);
          setDeleteError('');
        }}
        title="Delete Creator"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs text-slate-600">
          <p>
            Are you sure you want to remove{' '}
            <strong className="text-slate-900">{deleteTarget?.fullName}</strong> from your
            creator directory?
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
              className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={isDeleting}
              className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isDeleting ? 'Deleting...' : 'Delete Creator'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
