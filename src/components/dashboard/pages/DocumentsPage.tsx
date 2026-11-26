import React, { useMemo, useState } from 'react';
import { FileText, Info, Plus, Search } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { DocumentRecord } from '../../../types/domain';
import { formatDisplayDate } from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';

const DOC_TYPES: DocumentRecord['documentType'][] = [
  'Creator Agreement',
  'Usage Addendum',
  'Whitelisting Approval',
  'Email Confirmation',
  'Talent Release',
];

export const DocumentsPage: React.FC = () => {
  const { state, addDocument } = useWorkspace();
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    title: '',
    documentType: 'Creator Agreement' as DocumentRecord['documentType'],
    clientId: state.clients[0]?.id ?? '',
    creatorId: state.creators[0]?.id ?? '',
    fileName: '',
    fileSizeLabel: '1.2 MB',
    notes: '',
  });
  const [formError, setFormError] = useState('');

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.documents.filter((doc) => {
      if (clientFilter !== 'ALL' && doc.clientId !== clientFilter) return false;
      if (!q) return true;
      const client = state.clients.find((c) => c.id === doc.clientId);
      const creator = state.creators.find((c) => c.id === doc.creatorId);
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.fileName.toLowerCase().includes(q) ||
        (client?.brandName.toLowerCase().includes(q) ?? false) ||
        (creator?.fullName.toLowerCase().includes(q) ?? false)
      );
    });
  }, [state.documents, state.clients, state.creators, search, clientFilter]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.fileName.trim()) {
      setFormError('Document title and file name reference are required.');
      return;
    }
    addDocument({
      ...form,
      title: form.title.trim(),
      fileName: form.fileName.trim(),
      notes: form.notes.trim(),
    });
    setModalOpen(false);
    setForm({
      ...form,
      title: '',
      fileName: '',
      notes: '',
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Contracts &amp; Evidence Documents
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Central index of creator agreements, usage addendums, and approval records linked to
            permissions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError('');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Register Document</span>
        </button>
      </div>

      {/* Prototype File Storage Notice */}
      <div className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
        <p>
          <strong>Prototype storage note:</strong> Document entries below store metadata references
          locally in your browser. Live binary file uploads and cloud bucket storage are reserved for
          backend integration.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search agreements, filenames, creators..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
          />
        </div>
        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          aria-label="Filter documents by client"
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-600 focus:outline-none"
        >
          <option value="ALL">All Brand Clients</option>
          {state.clients.map((cl) => (
            <option key={cl.id} value={cl.id}>
              {cl.brandName}
            </option>
          ))}
        </select>
      </div>

      {filteredDocs.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No documents match your filter"
          description="Register a contract or permission evidence reference to attach it to usage-rights records."
          actionLabel="Register Document"
          onAction={() => setModalOpen(true)}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">Document Title &amp; File</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Creator</th>
                <th className="px-4 py-3 font-medium">Linked Rights</th>
                <th className="px-5 py-3 font-medium text-right">Logged Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredDocs.map((doc) => {
                const client = state.clients.find((c) => c.id === doc.clientId);
                const creator = state.creators.find((c) => c.id === doc.creatorId);
                const linkedCount = state.usageRights.filter(
                  (r) => r.documentId === doc.id || r.documentName === doc.fileName
                ).length;

                return (
                  <tr key={doc.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{doc.title}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {doc.fileName} · {doc.fileSizeLabel}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {doc.documentType}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {client?.brandName ?? '—'}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">
                      {creator?.fullName ?? '—'}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-slate-700 tabular-nums">
                      {linkedCount} {linkedCount === 1 ? 'record' : 'records'}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDisplayDate(doc.uploadedAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Register Contract or Evidence Record"
        subtitle="Creates a local metadata reference for linking to usage-rights records"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {formError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}
          <div>
            <label className="block font-medium text-slate-700 mb-1">Document Title *</label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Alder Botanicals — Maya Chen Q1 Renewal"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Document Type</label>
              <select
                value={form.documentType}
                onChange={(e) =>
                  setForm({
                    ...form,
                    documentType: e.target.value as DocumentRecord['documentType'],
                  })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                {DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">File Name *</label>
              <input
                type="text"
                value={form.fileName}
                onChange={(e) => setForm({ ...form, fileName: e.target.value })}
                placeholder="Alder_MayaChen_Q1Renewal.pdf"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Client</label>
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
            <div>
              <label className="block font-medium text-slate-700 mb-1">Creator</label>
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
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
              Register Document
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
