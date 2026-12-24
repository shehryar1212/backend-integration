import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ExternalLink, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface PendingDraft {
  draftVersionId: string;
  versionNumber: number;
  draftUrl: string;
  creatorNote?: string | null;
  deliverableTitle: string;
  campaignName: string;
  creatorName: string;
  expiresAt: string;
}
interface PortalState {
  status: 'Invited' | 'Active' | 'Expired' | 'Revoked';
  role: 'Reviewer' | 'Viewer';
  email: string;
  clientName?: string;
  contactName?: string | null;
  pendingDrafts?: PendingDraft[];
}

export const ClientPortalPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [portal, setPortal] = useState<PortalState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    if (!token) {
      setError('This portal link is missing its access token.');
      setLoading(false);
      return;
    }
    const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
      body: { action: 'get_portal', token },
    });
    if (invokeError || !data?.portal) {
      setError(data?.error || invokeError?.message || 'This client portal link is unavailable.');
    } else {
      setPortal(data.portal as PortalState);
      setError('');
    }
    setLoading(false);
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  const accept = async () => {
    setBusy(true);
    const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
      body: { action: 'accept_portal', token },
    });
    if (invokeError || data?.error) setError(data?.error || invokeError?.message || 'Could not activate portal access.');
    else await refresh();
    setBusy(false);
  };

  const review = async (draftVersionId: string, decision: 'approved' | 'changes_requested' | 'rejected') => {
    setBusy(true);
    setError('');
    const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
      body: { action: 'review_via_portal', token, draftVersionId, decision, note: notes[draftVersionId]?.trim() || '' },
    });
    if (invokeError || data?.error) setError(data?.error || invokeError?.message || 'Could not submit your review.');
    else {
      setNotes((current) => ({ ...current, [draftVersionId]: '' }));
      await refresh();
    }
    setBusy(false);
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading client portal…</p> : !portal ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Portal unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : portal.status === 'Invited' ? (
            <div className="py-8 text-center">
              <h1 className="text-2xl font-semibold text-slate-900">Client portal invitation</h1>
              <p className="mt-3 text-sm text-slate-600">You have been invited as a {portal.role.toLowerCase()} for {portal.email}.</p>
              <p className="mt-2 text-xs text-slate-500">Accepting activates your access. The agency can revoke it at any time.</p>
              {error && <p className="mt-4 text-xs text-red-600">{error}</p>}
              <button type="button" disabled={busy} onClick={() => void accept()} className="mt-5 rounded-md bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{busy ? 'Activating…' : 'Accept invitation'}</button>
            </div>
          ) : portal.status !== 'Active' ? (
            <div className="py-8 text-center">
              <Clock3 className="mx-auto h-10 w-10 text-amber-600" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Portal access {portal.status.toLowerCase()}</h1>
              <p className="mt-2 text-sm text-slate-600">Contact the agency if you need access restored.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-5">
                <div>
                  <h1 className="text-2xl font-semibold text-slate-900">{portal.clientName} portal</h1>
                  <p className="mt-1 text-sm text-slate-600">Signed in through secure invitation for {portal.email}.</p>
                </div>
                <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">{portal.role}</span>
              </div>
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-slate-900">Drafts awaiting review</h2>
                <p className="mt-1 text-xs text-slate-500">Each decision applies only to the exact draft version shown.</p>
              </div>
              {(portal.pendingDrafts ?? []).length === 0 ? (
                <div className="mt-4 rounded-lg bg-slate-50 p-6 text-center">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
                  <p className="mt-2 text-sm font-medium text-slate-800">No drafts are waiting for review.</p>
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  {(portal.pendingDrafts ?? []).map((draft) => (
                    <article key={draft.draftVersionId} className="rounded-lg border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{draft.deliverableTitle}</p>
                          <p className="mt-1 text-xs text-slate-500">{draft.campaignName} · {draft.creatorName} · Draft v{draft.versionNumber}</p>
                        </div>
                        <a href={draft.draftUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 underline">Open draft <ExternalLink className="h-3 w-3" /></a>
                      </div>
                      {draft.creatorNote && <p className="mt-2 text-xs text-slate-600">{draft.creatorNote}</p>}
                      {portal.role === 'Reviewer' ? (
                        <div className="mt-4 space-y-2">
                          <textarea className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none" rows={2} maxLength={2000} value={notes[draft.draftVersionId] ?? ''} onChange={(e) => setNotes((current) => ({ ...current, [draft.draftVersionId]: e.target.value }))} placeholder="Review feedback (optional)" />
                          <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={busy} onClick={() => void review(draft.draftVersionId, 'approved')} className="rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Approve</button>
                            <button type="button" disabled={busy} onClick={() => void review(draft.draftVersionId, 'changes_requested')} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Request changes</button>
                            <button type="button" disabled={busy} onClick={() => void review(draft.draftVersionId, 'rejected')} className="rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Reject</button>
                          </div>
                        </div>
                      ) : <p className="mt-3 text-xs text-slate-500">Viewer access. You can review content but cannot submit approval decisions.</p>}
                    </article>
                  ))}
                </div>
              )}
              {error && <p role="alert" className="mt-4 text-xs text-red-600">{error}</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
};
