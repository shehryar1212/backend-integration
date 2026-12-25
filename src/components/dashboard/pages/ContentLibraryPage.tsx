import React, { useMemo, useState } from 'react';
import {
  Edit2,
  ExternalLink,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { useDashboardClock } from '../../../hooks/useDashboardClock';
import { ContentAsset, ContentType, Platform } from '../../../types/domain';
import {
  formatDisplayDate,
  getAssetRightsStatus,
} from '../../../utils/rightsEngine';
import { AssetThumbnail } from '../../ui/AssetThumbnail';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';

const PLATFORMS: Platform[] = ['Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'];

const THUMBNAIL_PRESETS = [
  {
    label: 'Skincare Serum Asset',
    url: '/src/assets/images/ugc_skincare_serum_1795638329286.jpg',
  },
  {
    label: 'Athletic Running Shoes Asset',
    url: '/src/assets/images/ugc_running_shoes_1795638330464.jpg',
  },
  {
    label: 'Espresso Extraction Asset',
    url: '/src/assets/images/ugc_espresso_pour_1795638330153.jpg',
  },
  {
    label: 'Mineral Sunscreen Asset',
    url: '/src/assets/images/ugc_sunscreen_outdoor_1795638331084.jpg',
  },
  {
    label: 'No Thumbnail (Fallback Icon)',
    url: '',
  },
];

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

function isValidContentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

interface ContentFormState {
  title: string;
  creatorId: string;
  clientId: string;
  platform: Platform;
  contentUrl: string;
  contentType: ContentType;
  thumbnailUrl: string;
  durationOrFormat: string;
}

export const ContentLibraryPage: React.FC = () => {
  const { state, addContentAsset, updateContentAsset, deleteContentAsset, canWrite } = useWorkspace();
  const { currentDate } = useDashboardClock();
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [creatorFilter, setCreatorFilter] = useState('ALL');
  const [platformFilter, setPlatformFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<ContentAsset | null>(null);
  const [form, setForm] = useState<ContentFormState>({
    title: '',
    creatorId: state.creators[0]?.id ?? '',
    clientId: '',
    platform: 'TikTok',
    contentUrl: '',
    contentType: 'video',
    thumbnailUrl: THUMBNAIL_PRESETS[0].url,
    durationOrFormat: '',
  });
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ContentAsset | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const enrichedAssets = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    const creatorsById = new Map(state.creators.map((creator) => [creator.id, creator] as const));
    const clientsById = new Map(state.clients.map((client) => [client.id, client] as const));
    const rightsByAssetId = new Map<string, typeof state.usageRights>();

    state.usageRights.forEach((right) => {
      const assetRights = rightsByAssetId.get(right.contentAssetId) ?? [];
      assetRights.push(right);
      rightsByAssetId.set(right.contentAssetId, assetRights);
    });

    return state.contentAssets.map((asset) => {
      const creator = creatorsById.get(asset.creatorId);
      const client = clientsById.get(asset.clientId);
      const rightsStatus = getAssetRightsStatus(
        asset.id,
        rightsByAssetId.get(asset.id) ?? [],
        windowDays,
        currentDate
      );
      return {
        asset,
        creatorName: creator?.fullName ?? 'Unknown Creator',
        clientName: client?.brandName ?? 'Unassigned',
        rightsStatus,
      };
    });
  }, [state.contentAssets, state.creators, state.clients, state.usageRights, state.settings.expiringSoonWindowDays, currentDate]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedAssets.filter(({ asset, creatorName, clientName, rightsStatus }) => {
      if (clientFilter !== 'ALL' && asset.clientId !== clientFilter) return false;
      if (creatorFilter !== 'ALL' && asset.creatorId !== creatorFilter) return false;
      if (platformFilter !== 'ALL' && asset.platform !== platformFilter) return false;
      if (statusFilter !== 'ALL' && rightsStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        asset.title.toLowerCase().includes(q) ||
        creatorName.toLowerCase().includes(q) ||
        clientName.toLowerCase().includes(q)
      );
    });
  }, [enrichedAssets, search, clientFilter, creatorFilter, platformFilter, statusFilter]);

  const openAddModal = () => {
    if (!canWrite) return;
    setEditingAsset(null);
    setForm({
      title: '',
      creatorId: state.creators[0]?.id ?? '',
      clientId: '',
      platform: 'TikTok',
      contentUrl: '',
      contentType: 'video',
      thumbnailUrl: THUMBNAIL_PRESETS[0].url,
      durationOrFormat: '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (asset: ContentAsset) => {
    if (!canWrite) return;
    setEditingAsset(asset);
    setForm({
      title: asset.title,
      creatorId: asset.creatorId,
      clientId: asset.clientId,
      platform: asset.platform,
      contentUrl: asset.contentUrl,
      contentType: asset.contentType,
      thumbnailUrl: asset.thumbnailUrl ?? '',
      durationOrFormat: asset.durationOrFormat ?? '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!form.title.trim()) {
      setFormError('Content title is required.');
      return;
    }
    if (!form.creatorId) {
      setFormError('Every content asset must be associated with a creator.');
      return;
    }

    const contentUrl = form.contentUrl.trim();
    if (contentUrl && !isValidContentUrl(contentUrl)) {
      setFormError('Enter a valid http or https content URL.');
      return;
    }

    const payload = {
      title: form.title.trim(),
      creatorId: form.creatorId,
      clientId: form.clientId,
      platform: form.platform,
      contentUrl,
      contentType: form.contentType,
      thumbnailUrl: form.thumbnailUrl || undefined,
      durationOrFormat: form.durationOrFormat.trim() || undefined,
    };

    setIsSaving(true);
    setFormError('');
    try {
      if (editingAsset) {
        await updateContentAsset(editingAsset.id, payload);
      } else {
        await addContentAsset(payload);
      }
      setModalOpen(false);
    } catch (error) {
      console.error('Error saving content asset:', error);
      setFormError(getErrorMessage(error, 'Unable to save content asset. Please try again.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !deleteTarget) return;

    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteContentAsset(deleteTarget.id);
      setDeleteTarget(null);
    } catch (error) {
      console.error('Error deleting content asset:', error);
      setDeleteError(
        getErrorMessage(error, 'Unable to delete content asset. Please try again.')
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="crm-module-page space-y-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Content Library
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Searchable catalog of creator videos, images, source URLs, and computed rights status.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="flex items-center rounded-md border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`rounded px-2 py-1 text-xs ${
                viewMode === 'grid'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              className={`rounded px-2 py-1 text-xs ${
                viewMode === 'table'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
          {canWrite && <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Register Content</span>
          </button>}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search content..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
          />
        </div>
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
          value={creatorFilter}
          onChange={(e) => setCreatorFilter(e.target.value)}
          aria-label="Filter by creator"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Creators</option>
          {state.creators.map((cr) => (
            <option key={cr.id} value={cr.id}>
              {cr.fullName}
            </option>
          ))}
        </select>
        <select
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value)}
          aria-label="Filter by platform"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Platforms</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by rights status"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Rights Statuses</option>
          <option value="Active">Active</option>
          <option value="Expiring Soon">Expiring Soon</option>
          <option value="Expired">Expired</option>
          <option value="Pending Approval">Pending Approval</option>
          <option value="Upcoming">Upcoming</option>
          <option value="Restricted">Restricted</option>
          <option value="Incomplete">Incomplete</option>
          <option value="No Rights Recorded">No Rights Recorded</option>
        </select>
      </div>

      {filteredAssets.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="No content assets match your filters"
          description="Register a creator video or image asset or reset your filter selections."
          {...(canWrite ? { actionLabel: 'Register Content', onAction: openAddModal } : {})}
        />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredAssets.map(({ asset, creatorName, clientName, rightsStatus }) => (
            <div
              key={asset.id}
              className="flex flex-col justify-between overflow-hidden rounded-lg border border-slate-200 bg-white"
            >
              <div>
                <div className="relative">
                  <AssetThumbnail
                    src={asset.thumbnailUrl}
                    alt={asset.title}
                    contentType={asset.contentType}
                    className="h-44 w-full border-b border-slate-200"
                  />
                  <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                    {asset.contentType === 'video' ? (
                      <Film className="h-3 w-3" />
                    ) : (
                      <ImageIcon className="h-3 w-3" />
                    )}
                    <span className="capitalize">{asset.contentType}</span>
                  </span>
                </div>

                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      {asset.title}
                    </h3>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{creatorName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{clientName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{asset.platform}</span>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <StatusTag status={rightsStatus} compact />
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatDisplayDate(asset.dateAdded)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs">
                {asset.contentUrl ? (
                  <a
                    href={asset.contentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-indigo-600"
                  >
                    <span>Source URL</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-slate-400">No source URL</span>
                )}
                {canWrite && <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(asset)}
                    className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    <Edit2 className="h-3 w-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError('');
                      setDeleteTarget(asset);
                    }}
                    aria-label={`Delete ${asset.title}`}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Content Asset</th>
                <th className="px-4 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Platform &amp; Type</th>
                <th className="px-4 py-3 font-medium">Date Added</th>
                <th className="px-4 py-3 font-medium">Rights Status</th>
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredAssets.map(({ asset, creatorName, clientName, rightsStatus }) => (
                <tr key={asset.id} className="hover:bg-slate-50/80">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <AssetThumbnail
                        src={asset.thumbnailUrl}
                        alt={asset.title}
                        contentType={asset.contentType}
                        className="h-10 w-14 shrink-0 rounded border border-slate-200"
                      />
                      <div>
                        <p className="font-semibold text-slate-900">{asset.title}</p>
                        {asset.contentUrl ? (
                          <a
                            href={asset.contentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-indigo-600"
                          >
                            <span className="truncate max-w-[200px]">{asset.contentUrl}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-400">No source URL</span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{creatorName}</td>
                  <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{clientName}</td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                    {asset.platform} · <span className="capitalize">{asset.contentType}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                    {formatDisplayDate(asset.dateAdded)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusTag status={rightsStatus} compact />
                  </td>
                  <td className="px-5 py-3 text-right">
                    {canWrite && <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(asset)}
                        className="rounded px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError('');
                          setDeleteTarget(asset);
                        }}
                        aria-label={`Delete ${asset.title}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Content Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title={editingAsset ? 'Edit Content Asset' : 'Register Content Asset'}
        subtitle="Every content asset must be linked to its creator"
      >
        <form onSubmit={handleSave} noValidate className="space-y-4 text-xs">
          {formError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">Content Title *</label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Morning Barrier Serum Routine (9:16)"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Creator *</label>
              <select
                value={form.creatorId}
                onChange={(e) => setForm({ ...form, creatorId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">Select a creator</option>
                {state.creators.map((cr) => (
                  <option key={cr.id} value={cr.id}>
                    {cr.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Associated Client</label>
              <select
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">No client</option>
                {state.clients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.brandName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Platform</label>
              <select
                value={form.platform}
                onChange={(e) => setForm({ ...form, platform: e.target.value as Platform })}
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
              <label className="block font-medium text-slate-700 mb-1">Content Type</label>
              <select
                value={form.contentType}
                onChange={(e) =>
                  setForm({ ...form, contentType: e.target.value as ContentType })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="video">Video</option>
                <option value="image">Image</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Content Post / File URL</label>
            <input
              type="url"
              value={form.contentUrl}
              onChange={(e) => setForm({ ...form, contentUrl: e.target.value })}
              placeholder="https://tiktok.com/@creator/video/..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Thumbnail Preview Preset
              </label>
              <select
                value={form.thumbnailUrl}
                onChange={(e) => setForm({ ...form, thumbnailUrl: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {THUMBNAIL_PRESETS.map((preset) => (
                  <option key={preset.label} value={preset.url}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Format / Duration</label>
              <input
                type="text"
                value={form.durationOrFormat}
                onChange={(e) => setForm({ ...form, durationOrFormat: e.target.value })}
                placeholder="e.g., 0:30 · 9:16 4K"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                if (!isSaving) setModalOpen(false);
              }}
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
                : editingAsset
                  ? 'Save Changes'
                  : 'Register Content'}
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
        title="Delete Content Asset"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs text-slate-600">
          <p>
            Are you sure you want to delete{' '}
            <strong className="text-slate-900">{deleteTarget?.title}</strong>?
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
              {isDeleting ? 'Deleting...' : 'Delete Asset'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
