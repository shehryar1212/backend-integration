import React, { useMemo, useState } from 'react';
import { Download, Eye, FileText, History, Plus, Search, Trash2 } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { DocumentAuditEntry, DocumentRecord } from '../../../types/domain';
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

const AUDIT_FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  document_type: 'Document type',
  client_id: 'Client',
  creator_id: 'Creator',
  file_name: 'File name',
};

function getAuditSnapshot(entry: DocumentAuditEntry): Record<string, unknown> {
  const key = entry.action === 'DELETE' ? 'before' : 'after';
  const value = entry.details[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function getAuditChangedFields(entry: DocumentAuditEntry): string[] {
  const value = entry.details.changed_fields;
  return Array.isArray(value)
    ? value.filter((field): field is string => typeof field === 'string')
    : [];
}

export const DocumentsPage: React.FC = () => {
  const { state, addDocument, getDocumentSignedUrl, getDocumentAuditHistory, deleteDocument, canWrite } = useWorkspace();
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    documentType: 'Creator Agreement' as DocumentRecord['documentType'],
    clientId: state.clients[0]?.id ?? '',
    creatorId: state.creators[0]?.id ?? '',
    notes: '',
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [formError, setFormError] = useState('');
  const [pageError, setPageError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [documentToDelete, setDocumentToDelete] = useState<DocumentRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [fileActionId, setFileActionId] = useState<string | null>(null);
  const [historyDocument, setHistoryDocument] = useState<DocumentRecord | null>(null);
  const [documentHistory, setDocumentHistory] = useState<DocumentAuditEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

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

  const openRegisterModal = () => {
    if (!canWrite) return;
    setFormError('');
    setForm({
      title: '',
      documentType: 'Creator Agreement',
      clientId: state.clients[0]?.id ?? '',
      creatorId: state.creators[0]?.id ?? '',
      notes: '',
    });
    setSelectedFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (!form.title.trim()) {
      setFormError('Document title is required.');
      return;
    }
    if (!selectedFile) {
      setFormError('Choose a document file to upload.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    try {
      const fileSizeLabel =
        selectedFile.size < 1024 * 1024
          ? `${Math.max(1, Math.round(selectedFile.size / 1024))} KB`
          : `${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB`;
      await addDocument(
        {
          ...form,
          title: form.title.trim(),
          fileName: selectedFile.name,
          fileSizeLabel,
          notes: form.notes.trim(),
        },
        selectedFile
      );
      setModalOpen(false);
      setSelectedFile(null);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Unable to register this document.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileAction = async (doc: DocumentRecord, download: boolean) => {
    setPageError('');
    setFileActionId(doc.id);
    try {
      const signedUrl = await getDocumentSignedUrl(doc.id, download);
      const link = document.createElement('a');
      link.href = signedUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      if (download) link.download = doc.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Unable to open this document.');
    } finally {
      setFileActionId(null);
    }
  };

  const openDocumentHistory = async (doc: DocumentRecord) => {
    setHistoryDocument(doc);
    setDocumentHistory([]);
    setHistoryError('');
    setHistoryLoading(true);
    try {
      setDocumentHistory(await getDocumentAuditHistory(doc.id));
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : 'Unable to load document history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !documentToDelete) return;
    setIsDeleting(true);
    setPageError('');
    try {
      await deleteDocument(documentToDelete.id);
      setDocumentToDelete(null);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Unable to delete this document.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="crm-module-page space-y-7">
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
        {canWrite && <button
          type="button"
          onClick={openRegisterModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Register Document</span>
        </button>}
      </div>

      {pageError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {pageError}
        </div>
      )}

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
          description="Upload a contract or permission evidence file to link it to usage-rights records."
          {...(canWrite ? { actionLabel: 'Register Document', onAction: openRegisterModal } : {})}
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
                <th className="px-5 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredDocs.map((doc) => {
                const client = state.clients.find((c) => c.id === doc.clientId);
                const creator = state.creators.find((c) => c.id === doc.creatorId);
                const linkedRights = state.usageRights.filter(
                  (right) => right.documentId === doc.id || right.documentName === doc.fileName
                );
                const linkedCount = linkedRights.length;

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
                    <td className="px-4 py-3.5 text-slate-700">
                      <span className="font-mono tabular-nums">
                        {linkedCount} {linkedCount === 1 ? 'record' : 'records'}
                      </span>
                      {linkedRights.length > 0 && (
                        <div className="mt-1 space-y-1 text-[10px] text-slate-500">
                          {linkedRights.map((right) => {
                            const asset = state.contentAssets.find((item) => item.id === right.contentAssetId);
                            return (
                              <p key={right.id}>{asset?.title ?? 'Content asset'} · {right.permissionType}</p>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDisplayDate(doc.uploadedAt)}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        {doc.storagePath ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleFileAction(doc, false)}
                              disabled={fileActionId === doc.id}
                              aria-label={`View ${doc.title}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Eye className="h-3 w-3" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleFileAction(doc, true)}
                              disabled={fileActionId === doc.id}
                              aria-label={`Download ${doc.title}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Download className="h-3 w-3" />
                              Download
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">Metadata only</span>
                        )}
                        <button
                          type="button"
                          onClick={() => void openDocumentHistory(doc)}
                          aria-label={`View history for ${doc.title}`}
                          title="View document history"
                          className="inline-flex items-center rounded border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-50"
                        >
                          <History className="h-3 w-3" />
                        </button>
                        {canWrite && <button
                          type="button"
                          onClick={() => {
                            setPageError('');
                            setDocumentToDelete(doc);
                          }}
                          disabled={linkedCount > 0 || isDeleting}
                          title={
                            linkedCount > 0
                              ? 'Unlink this document from usage rights before deleting.'
                              : 'Delete document'
                          }
                          aria-label={`Delete ${doc.title}`}
                          className="inline-flex items-center rounded border border-red-200 p-1.5 text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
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

      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title="Register Contract or Evidence Record"
        subtitle="Upload a document and link it to workspace records"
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
              required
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
              <label className="block font-medium text-slate-700 mb-1">Client</label>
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
              <label className="block font-medium text-slate-700 mb-1">Creator</label>
              <select
                value={form.creatorId}
                onChange={(e) => setForm({ ...form, creatorId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">No creator</option>
                {state.creators.map((cr) => (
                  <option key={cr.id} value={cr.id}>
                    {cr.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Document File *</label>
            <input
              type="file"
              required
              accept=".pdf,.doc,.docx,.odt,.rtf,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/rtf,text/rtf,text/plain"
              onChange={(e) => {
                setSelectedFile(e.target.files?.[0] ?? null);
                setFormError('');
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-xs file:font-medium"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              PDF, Word, OpenDocument, RTF, or plain text · 25 MB maximum
            </p>
            {selectedFile && (
              <p className="mt-1 font-mono text-[11px] text-slate-600">
                {selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
              </p>
            )}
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
              disabled={isSaving}
              className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60"
            >
              {isSaving ? 'Uploading...' : 'Register Document'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={historyDocument !== null}
        onClose={() => {
          if (!historyLoading) setHistoryDocument(null);
        }}
        title="Document Activity"
        subtitle={historyDocument?.title}
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3 text-xs">
          {historyLoading ? (
            <p className="text-slate-500">Loading document activity…</p>
          ) : historyError ? (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {historyError}
            </p>
          ) : documentHistory.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-300 p-4 text-slate-500">
              No document activity has been recorded for this file yet. New uploads, metadata changes and deletions are recorded automatically.
            </p>
          ) : (
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {documentHistory.map((entry) => {
                const snapshot = getAuditSnapshot(entry);
                const changedFields = getAuditChangedFields(entry);
                return (
                  <article key={entry.id} className="rounded-md border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {entry.action === 'CREATE' ? 'Document uploaded' : entry.action === 'DELETE' ? 'Document deleted' : 'Document updated'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(entry.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      {entry.actorId ? `Member ID: ${entry.actorId}` : 'Actor not available'}
                    </p>
                    {entry.action === 'UPDATE' ? (
                      changedFields.length > 0 && (
                        <p className="mt-2 text-[11px] text-slate-700">
                          Changed: {changedFields.map((field) => AUDIT_FIELD_LABELS[field] ?? field).join(', ')}
                        </p>
                      )
                    ) : (
                      <p className="mt-2 text-[11px] text-slate-700">
                        {snapshot.document_type ? `Type: ${String(snapshot.document_type)} · ` : ''}
                        {snapshot.file_name ? `File: ${String(snapshot.file_name)}` : 'File details unavailable'}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          <div className="flex justify-end border-t border-slate-200 pt-3">
            <button type="button" onClick={() => setHistoryDocument(null)} className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50">
              Close
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={!!documentToDelete}
        onClose={() => {
          if (!isDeleting) setDocumentToDelete(null);
        }}
        title="Delete Document"
        subtitle="The document file and metadata will be removed."
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-700">
            Delete <strong>{documentToDelete?.title}</strong>? This cannot be undone.
          </p>
          {pageError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {pageError}
            </div>
          )}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setDocumentToDelete(null)}
              disabled={isDeleting}
              className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={isDeleting}
              className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:cursor-wait disabled:opacity-60"
            >
              {isDeleting ? 'Deleting...' : 'Delete Document'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
