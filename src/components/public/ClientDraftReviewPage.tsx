import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ExternalLink, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface ReviewRequest {
  status: 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'expired' | 'revoked';
  expiresAt: string;
  responseNote?: string | null;
  clientName?: string;
  contactName?: string | null;
  campaignName?: string;
  creatorName?: string;
  deliverableTitle?: string;
  versionNumber?: number;
  draftUrl?: string;
  creatorNote?: string | null;
}

const statusLabel: Record<ReviewRequest['status'], string> = {
  pending: 'Awaiting your review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  expired: 'Expired',
  revoked: 'Revoked',
};

export const ClientDraftReviewPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [request, setRequest] = useState<ReviewRequest | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!token) {
        setError('This review link is missing its access token.');
        setLoading(false);
        return;
      }
      const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
        body: { action: 'get', token },
      });
      if (!active) return;
      if (invokeError || !data?.request) {
        setError(data?.error || invokeError?.message || 'This review link is unavailable.');
      } else {
        setRequest(data.request as ReviewRequest);
      }
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [token]);

  const respond = async (decision: 'approved' | 'changes_requested' | 'rejected') => {
    setSubmitting(true);
    setError('');
    const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
      body: { action: 'respond', token, decision, note: note.trim() },
    });
    if (invokeError || data?.error) {
      setError(data?.error || invokeError?.message || 'Your review could not be submitted.');
    } else {
      setRequest((current) => current ? {
        ...current,
        status: decision,
        responseNote: note.trim() || null,
      } : current);
    }
    setSubmitting(false);
  };

  const canRespond = request?.status === 'pending'
    && new Date(request.expiresAt).getTime() > Date.now();

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? (
            <p className="py-12 text-center text-sm text-slate-500">Loading draft for review…</p>
          ) : !request ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Review link unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : (
            <>
              {request.status === 'expired' || request.status === 'revoked' ? (
                <div className="py-8 text-center">
                  <Clock3 className="mx-auto h-10 w-10 text-amber-500" />
                  <h1 className="mt-4 text-xl font-semibold text-slate-900">Review link {request.status}</h1>
                  <p className="mt-2 text-sm text-slate-600">This link can no longer display the draft or accept a decision. Contact the agency if you still need to review this content.</p>
                </div>
              ) : <>
              <div className="text-center">
                <h1 className="text-2xl font-semibold text-slate-900">Review creator draft</h1>
                <p className="mt-2 text-sm text-slate-600">
                  {request.creatorName} submitted a draft for {request.campaignName}.
                </p>
                <p className="mt-1 text-xs text-slate-500">{statusLabel[request.status]}</p>
              </div>

              <div className="mt-7 rounded-lg bg-slate-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Client</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{request.clientName}</p>
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">Deliverable</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{request.deliverableTitle}</p>
                <p className="mt-1 text-xs text-slate-500">Draft version {request.versionNumber}</p>
              </div>

              <div className="mt-6">
                <h2 className="text-sm font-semibold text-slate-900">Draft content</h2>
                <a href={request.draftUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-100">
                  Open draft <ExternalLink className="h-4 w-4" />
                </a>
                {request.creatorNote && <p className="mt-3 text-sm text-slate-600">{request.creatorNote}</p>}
              </div>

              {request.status === 'approved' || request.status === 'changes_requested' || request.status === 'rejected' ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
                  {request.status === 'approved'
                    ? <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
                    : <XCircle className="mx-auto h-8 w-8 text-amber-600" />}
                  <p className="mt-2 text-sm font-semibold text-slate-900">Your decision has been recorded: {statusLabel[request.status]}.</p>
                  {request.responseNote && <p className="mt-1 text-xs text-slate-600">{request.responseNote}</p>}
                  <p className="mt-1 text-xs text-slate-500">This decision applies only to draft version {request.versionNumber}.</p>
                </div>
              ) : canRespond ? (
                <div className="mt-6 space-y-3">
                  <p className="text-xs text-slate-500">Your decision applies only to this draft version. Add a note if you want the agency or creator to make changes.</p>
                  <p className="text-xs text-slate-500">This link expires {new Date(request.expiresAt).toLocaleString()}.</p>
                  <label htmlFor="client-review-note" className="block text-xs font-medium text-slate-700">Review note (optional)</label>
                  <textarea id="client-review-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={3} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none" placeholder="Add feedback for the agency…" />
                  {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button type="button" disabled={submitting} onClick={() => void respond('approved')} className="flex-1 rounded-md bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{submitting ? 'Submitting…' : 'Approve draft'}</button>
                    <button type="button" disabled={submitting} onClick={() => void respond('changes_requested')} className="flex-1 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Request changes</button>
                    <button type="button" disabled={submitting} onClick={() => void respond('rejected')} className="rounded-md border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Reject</button>
                  </div>
                </div>
              ) : (
                <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-center">
                  <Clock3 className="mx-auto h-7 w-7 text-amber-600" />
                  <p className="mt-2 text-sm font-semibold text-amber-900">This review link has expired or is no longer available.</p>
                </div>
              )}
              </>}
            </>
          )}
        </section>
      </div>
    </main>
  );
};
