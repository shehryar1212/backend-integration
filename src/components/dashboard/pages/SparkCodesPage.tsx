import React, { useEffect, useMemo, useState } from 'react';
import { Edit2, ExternalLink, KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { SparkCode, SparkCodeStatus } from '../../../types/domain';
import {
  createSparkCodeRecord,
  deleteSparkCodeRecord,
  listSparkCodesRecord,
  updateSparkCodeRecord,
  revokeSparkCodeRecord,
} from '../../../services/supabase/sparkCodeService';

type FormState = {
  contentAssetId: string;
  usageRightId: string;
  code: string;
  startDate: string;
  expirationDate: string;
  durationDays: string;
  notes: string;
};

const emptyForm = (assetId = '', rightId = ''): FormState => ({
  contentAssetId: assetId,
  usageRightId: rightId,
  code: '',
  startDate: new Date().toISOString().slice(0, 10),
  expirationDate: '',
  durationDays: '30',
  notes: '',
});

function getEffectiveStatus(code: SparkCode): SparkCodeStatus {
  if (code.status === 'Revoked') return 'Revoked';
  const today = new Date().toISOString().slice(0, 10);
  if (code.expirationDate < today) return 'Expired';
  if (code.startDate > today) return 'Upcoming';
  return 'Active';
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }
  return 'Something went wrong. Please try again.';
}

export const SparkCodesPage: React.FC = () => {
  const { state, canWrite } = useWorkspace();
  const [codes, setCodes] = useState<SparkCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SparkCode | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');

  const loadCodes = async () => {
    setLoading(true);
    setPageError('');
    try {
      setCodes(await listSparkCodesRecord());
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadCodes(); }, []);

  const eligibleRights = useMemo(
    () => state.usageRights.filter((right) => right.contentAssetId === form.contentAssetId),
    [state.usageRights, form.contentAssetId]
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return codes.map((code) => {
      const asset = state.contentAssets.find((item) => item.id === code.contentAssetId);
      const right = state.usageRights.find((item) => item.id === code.usageRightId);
      const creator = state.creators.find((item) => item.id === asset?.creatorId);
      const client = state.clients.find((item) => item.id === asset?.clientId);
      return {
        code,
        assetTitle: asset?.title ?? 'Content asset unavailable',
        creatorName: creator?.fullName ?? 'Unknown creator',
        clientName: client?.brandName ?? 'Unassigned',
        rightLabel: right?.permissionType ?? 'Usage right unavailable',
        effectiveStatus: getEffectiveStatus(code),
      };
    }).filter((row) => {
      if (statusFilter !== 'ALL' && row.effectiveStatus !== statusFilter) return false;
      return !q || [row.code.code, row.assetTitle, row.creatorName, row.clientName]
        .some((value) => value.toLowerCase().includes(q));
    });
  }, [codes, state.contentAssets, state.usageRights, state.creators, state.clients, search, statusFilter]);

  const openAdd = () => {
    if (!canWrite) return;
    const assetId = state.contentAssets[0]?.id ?? '';
    const rightId = state.usageRights.find((right) => right.contentAssetId === assetId)?.id ?? '';
    setEditing(null);
    setForm(emptyForm(assetId, rightId));
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (code: SparkCode) => {
    if (!canWrite) return;
    setEditing(code);
    setForm({
      contentAssetId: code.contentAssetId,
      usageRightId: code.usageRightId,
      code: code.code,
      startDate: code.startDate,
      expirationDate: code.expirationDate,
      durationDays: String(code.durationDays),
      notes: code.notes,
    });
    setFormError('');
    setModalOpen(true);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    const durationDays = Number(form.durationDays);
    if (!form.contentAssetId || !form.usageRightId) {
      setFormError('Choose a content asset and its usage-right record.');
      return;
    }
    if (!form.code.trim() || !form.expirationDate) {
      setFormError('Spark Code and expiration date are required.');
      return;
    }
    if (!Number.isInteger(durationDays) || durationDays < 1) {
      setFormError('Duration must be a positive whole number of days.');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      const payload = { ...form, durationDays, notes: form.notes.trim() };
      if (editing) {
        const updated = await updateSparkCodeRecord(editing.id, payload);
        setCodes((current) => current.map((item) => item.id === updated.id ? updated : item));
      } else {
        const created = await createSparkCodeRecord(payload);
        setCodes((current) => [created, ...current]);
      }
      setModalOpen(false);
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (code: SparkCode) => {
    if (!canWrite || code.status === 'Revoked' || !window.confirm('Revoke this Spark Code authorization? This cannot be undone.')) return;
    setPageError('');
    try {
      const updated = await revokeSparkCodeRecord(code.id);
      setCodes((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (error) {
      setPageError(getErrorMessage(error));
    }
  };

  const remove = async (code: SparkCode) => {
    if (!canWrite || !window.confirm('Delete this Spark Code record?')) return;
    setDeletingId(code.id);
    setPageError('');
    try {
      await deleteSparkCodeRecord(code.id);
      setCodes((current) => current.filter((item) => item.id !== code.id));
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="crm-module-page space-y-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">Spark Codes</h1>
          <p className="mt-1 text-xs text-slate-500">Store TikTok Spark Ads codes and track their individual authorization dates.</p>
        </div>
        {canWrite && <button type="button" onClick={openAdd} disabled={state.contentAssets.length === 0 || state.usageRights.length === 0}
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
          <Plus className="h-3.5 w-3.5" /> Add Spark Code
        </button>}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code, asset, creator or client"
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs focus:border-indigo-600 focus:outline-none" />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter Spark Codes by status"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
          <option value="ALL">All statuses</option>
          <option value="Upcoming">Upcoming</option><option value="Active">Active</option>
          <option value="Expired">Expired</option>
          <option value="Revoked">Revoked</option>
        </select>
      </div>

      {pageError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">{pageError}</p>}
      {loading ? <p className="py-12 text-center text-xs text-slate-500">Loading Spark Codes...</p> :
        rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
            <KeyRound className="mx-auto h-7 w-7 text-slate-400" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">No Spark Codes yet</h2>
            <p className="mt-1 text-xs text-slate-500">Add a code to keep its authorization period connected to the correct content and usage rights.</p>
            {canWrite && <button type="button" onClick={openAdd} disabled={!state.contentAssets.length || !state.usageRights.length}
              className="mt-4 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Add Spark Code</button>}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[850px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Spark Code</th>
                  <th className="px-4 py-3 font-medium">Content / Creator</th>
                  <th className="px-4 py-3 font-medium">Client</th>
                  <th className="px-4 py-3 font-medium">Authorization</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(({ code, assetTitle, creatorName, clientName, rightLabel, effectiveStatus }) => (
                  <tr key={code.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="max-w-[180px] truncate font-mono font-medium text-slate-900">{code.code}</p>
                      <p className="mt-1 text-[10px] text-slate-400">{rightLabel}</p>
                    </td>
                    <td className="px-4 py-3"><p className="font-medium text-slate-800">{assetTitle}</p><p className="mt-1 text-[10px] text-slate-500">{creatorName}</p></td>
                    <td className="px-4 py-3 text-slate-600">{clientName}</td>
                    <td className="px-4 py-3 text-slate-600">{code.startDate} to {code.expirationDate}</td>
                    <td className="px-4 py-3 text-slate-600">{code.durationDays} days</td>
                    <td className="px-4 py-3"><span className={`inline-flex rounded px-2 py-1 text-[10px] font-semibold ${effectiveStatus === 'Active' ? 'bg-emerald-50 text-emerald-700' : effectiveStatus === 'Expired' ? 'bg-red-50 text-red-700' : effectiveStatus === 'Upcoming' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{effectiveStatus}</span></td>
                    <td className="px-4 py-3"><div className="flex justify-end gap-2">
                      {canWrite && <>
                      <button type="button" onClick={() => openEdit(code)} aria-label="Edit Spark Code" className="rounded p-1.5 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700"><Edit2 className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => void remove(code)} disabled={deletingId === code.id} aria-label="Delete Spark Code" className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /></button>
                      {code.status !== 'Revoked' && <button type="button" onClick={() => void revoke(code)} aria-label="Revoke Spark Code" title="Revoke authorization" className="rounded p-1.5 text-amber-600 hover:bg-amber-50"><KeyRound className="h-3.5 w-3.5" /></button>}
                      </>}
                      {state.contentAssets.find((asset) => asset.id === code.contentAssetId)?.contentUrl && <a href={state.contentAssets.find((asset) => asset.id === code.contentAssetId)?.contentUrl} target="_blank" rel="noreferrer" aria-label="Open content asset" className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><ExternalLink className="h-3.5 w-3.5" /></a>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="spark-code-form-title" className="my-8 w-full max-w-xl rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div><h2 id="spark-code-form-title" className="text-base font-semibold text-slate-900">{editing ? 'Edit Spark Code' : 'Add Spark Code'}</h2><p className="mt-1 text-xs text-slate-500">Keep this authorization separate from the broader usage-right expiration.</p></div>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100">×</button>
            </div>
            <form onSubmit={save} className="mt-5 space-y-4">
              <div><label className="mb-1 block text-xs font-medium text-slate-700">Content asset</label>
                <select required value={form.contentAssetId} onChange={(e) => {
                  const contentAssetId = e.target.value;
                  const usageRightId = state.usageRights.find((right) => right.contentAssetId === contentAssetId)?.id ?? '';
                  setForm((current) => ({ ...current, contentAssetId, usageRightId }));
                }} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs">
                  <option value="">Choose content asset</option>{state.contentAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.title}</option>)}
                </select>
              </div>
              <div><label className="mb-1 block text-xs font-medium text-slate-700">Linked usage right</label>
                <select required value={form.usageRightId} onChange={(e) => setForm((current) => ({ ...current, usageRightId: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs">
                  <option value="">Choose usage right</option>{eligibleRights.map((right) => <option key={right.id} value={right.id}>{right.permissionType} · expires {right.expirationDate}</option>)}
                </select>
                {eligibleRights.length === 0 && <p className="mt-1 text-[11px] text-amber-700">This asset has no usage-right record. Add one before recording a Spark Code.</p>}
              </div>
              <div><label className="mb-1 block text-xs font-medium text-slate-700">Spark Ads code</label><input required value={form.code} onChange={(e) => setForm((current) => ({ ...current, code: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs" placeholder="Paste authorization code" /></div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div><label className="mb-1 block text-xs font-medium text-slate-700">Start date</label><input type="date" required value={form.startDate} onChange={(e) => setForm((current) => ({ ...current, startDate: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs" /></div>
                <div><label className="mb-1 block text-xs font-medium text-slate-700">Expiration date</label><input type="date" required value={form.expirationDate} onChange={(e) => setForm((current) => ({ ...current, expirationDate: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs" /></div>
              </div>
              <div><label className="mb-1 block text-xs font-medium text-slate-700">Authorization duration (days)</label><input type="number" min="1" step="1" required value={form.durationDays} onChange={(e) => setForm((current) => ({ ...current, durationDays: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs" /></div>
              <p className="text-[11px] text-slate-500">Status is calculated from the authorization dates. Revocation is recorded as a separate action.</p>
              <div><label className="mb-1 block text-xs font-medium text-slate-700">Notes</label><textarea rows={3} value={form.notes} onChange={(e) => setForm((current) => ({ ...current, notes: e.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs" placeholder="Optional internal notes" /></div>
              {formError && <p role="alert" className="text-xs text-red-600">{formError}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700">Cancel</button>
                <button type="submit" disabled={saving || eligibleRights.length === 0} className="rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? 'Saving...' : editing ? 'Save changes' : 'Save Spark Code'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
