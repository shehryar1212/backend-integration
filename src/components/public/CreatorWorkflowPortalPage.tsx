import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ExternalLink, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface PortalDeliverable {
  id: string;
  title: string;
  due_at: string | null;
  status: string;
  latestDraftVersion: number | null;
  agencyDecision: string | null;
  agencyNote: string | null;
  clientDecision: string | null;
  clientNote: string | null;
  latestFinalSubmission: {
    id: string;
    submission_number: number;
    final_url: string;
    creator_note: string | null;
    status: 'pending_review' | 'changes_requested' | 'accepted';
    review_note: string | null;
    submitted_at: string;
  } | null;
}
interface PortalData {
  inviteStatus: string;
  expiresAt: string;
  assignment: { status: string };
  campaign: { name: string; start_date: string; end_date: string; intended_platforms: string[]; intended_usage_types: string[]; target_territory: string };
  creator: { full_name: string };
  deliverables: PortalDeliverable[];
}

const fieldClass = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none';

export const CreatorWorkflowPortalPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});
  const [creatorNotes, setCreatorNotes] = useState<Record<string, string>>({});
  const [finalUrls, setFinalUrls] = useState<Record<string, string>>({});
  const [finalNotes, setFinalNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!token) {
      setError('This invitation link is missing its access token.');
      setLoading(false);
      return;
    }
    const { data: result, error: invokeError } = await supabase.functions.invoke('creator-workflow-portal', {
      body: { action: 'get', token },
    });
    if (invokeError || result?.error) {
      setError(result?.error || invokeError?.message || 'This invitation link is unavailable.');
    } else {
      setData(result as PortalData);
      setError('');
    }
    setLoading(false);
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    const { data: result, error: invokeError } = await supabase.functions.invoke('creator-workflow-portal', { body: { ...body, token } });
    if (invokeError || result?.error) {
      setError(result?.error || invokeError?.message || 'The action could not be completed.');
    } else {
      setNote('');
      await refresh();
    }
    setBusy(false);
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading campaign invitation…</p> : !data ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Invitation unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : data.inviteStatus === 'expired' || data.inviteStatus === 'revoked' ? (
            <div className="py-8 text-center">
              <Clock3 className="mx-auto h-10 w-10 text-amber-600" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Invitation unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">This invitation has expired or been withdrawn. Contact the agency if you need a new link.</p>
            </div>
          ) : (
            <>
              <div className="text-center">
                <h1 className="text-2xl font-semibold text-slate-900">Campaign assignment</h1>
                <p className="mt-2 text-sm text-slate-600">Hello {data.creator.full_name}, review the campaign details and manage your deliverables here.</p>
                <p className="mt-1 text-xs text-slate-500">Assignment status: {data.assignment.status}</p>
              </div>

              <div className="mt-7 rounded-lg bg-slate-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Campaign</p>
                <p className="mt-1 text-base font-semibold text-slate-900">{data.campaign.name}</p>
                <p className="mt-2 text-xs text-slate-600">Campaign period: {data.campaign.start_date} to {data.campaign.end_date}</p>
                <p className="mt-1 text-xs text-slate-600">Platforms: {data.campaign.intended_platforms.join(', ') || 'To be confirmed'}</p>
                <p className="mt-1 text-xs text-slate-600">Usage: {data.campaign.intended_usage_types.join(', ') || 'To be confirmed'}</p>
                <p className="mt-1 text-xs text-slate-600">Territory: {data.campaign.target_territory || 'To be confirmed'}</p>
              </div>

              {data.inviteStatus === 'pending' && (
                <div className="mt-6 space-y-3">
                  <p className="text-xs text-slate-500">This invitation expires {new Date(data.expiresAt).toLocaleString()}. Accepting records your campaign assignment response.</p>
                  <label className="block text-xs font-medium text-slate-700">Optional note</label>
                  <textarea className={fieldClass} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Add a note for the agency…" />
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => void run({ action: 'respond', decision: 'accepted', note })} className="flex-1 rounded-md bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{busy ? 'Submitting…' : 'Accept assignment'}</button>
                    <button type="button" disabled={busy} onClick={() => void run({ action: 'respond', decision: 'declined', note })} className="rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Decline</button>
                  </div>
                </div>
              )}

              {data.inviteStatus === 'accepted' && (
                <div className="mt-6 space-y-4">
                  <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" /> Assignment accepted.
                  </div>
                  <h2 className="text-sm font-semibold text-slate-900">Your deliverables</h2>
                  {data.deliverables.length === 0 ? <p className="text-xs text-slate-500">The agency has not added deliverables yet.</p> : data.deliverables.map((item) => (
                    <div key={item.id} className="rounded-lg border border-slate-200 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                          <p className="mt-1 text-xs text-slate-500">{item.status}{item.due_at ? ` · Due ${new Date(item.due_at).toLocaleDateString()}` : ''}</p>
                        </div>
                        {item.latestDraftVersion && <span className="text-xs text-slate-500">Latest draft v{item.latestDraftVersion}</span>}
                      </div>
                      {item.agencyDecision && <p className="mt-2 rounded-md bg-slate-50 p-2 text-xs text-slate-600">Agency review: {item.agencyDecision}{item.agencyNote ? ` · ${item.agencyNote}` : ''}</p>}
                      {item.clientDecision && <p className="mt-2 rounded-md bg-indigo-50 p-2 text-xs text-indigo-800">Client review: {item.clientDecision}{item.clientNote ? ` · ${item.clientNote}` : ''}</p>}
                      {item.status === 'Not Started' && <button type="button" disabled={busy} onClick={() => void run({ action: 'start_deliverable', deliverableId: item.id })} className="mt-3 rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">Start work</button>}
                      {['In Progress','Changes Requested','Rejected'].includes(item.status) && (
                        <div className="mt-3 space-y-2">
                          <input className={fieldClass} value={draftUrls[item.id] ?? ''} onChange={(e) => setDraftUrls((current) => ({ ...current, [item.id]: e.target.value }))} maxLength={2048} placeholder="Draft URL (Google Drive, Frame.io, review link…)" />
                          <textarea className={fieldClass} rows={2} value={creatorNotes[item.id] ?? ''} onChange={(e) => setCreatorNotes((current) => ({ ...current, [item.id]: e.target.value }))} maxLength={2000} placeholder="Note for the agency (optional)" />
                          <button type="button" disabled={busy || !(draftUrls[item.id] ?? '').trim()} onClick={() => void run({ action: 'submit_draft', deliverableId: item.id, draftUrl: draftUrls[item.id], creatorNote: creatorNotes[item.id] })} className="rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Submit draft link</button>
                        </div>
                      )}
                      {['Draft Submitted','Under Review','Awaiting Client Review'].includes(item.status) && (
                        <p className="mt-3 text-xs text-slate-500">Your draft is in the agency and client review process. The agency will notify you if changes are needed.</p>
                      )}
                      {item.latestFinalSubmission && (
                        <div className="mt-3 rounded-md bg-slate-50 p-3 text-xs text-slate-700">
                          <p className="font-semibold">Final submission v{item.latestFinalSubmission.submission_number} · {item.latestFinalSubmission.status.replace('_', ' ')}</p>
                          <a className="mt-1 inline-block text-indigo-700 underline" href={item.latestFinalSubmission.final_url} target="_blank" rel="noreferrer">Open submitted final content</a>
                          {item.latestFinalSubmission.creator_note && <p className="mt-1">{item.latestFinalSubmission.creator_note}</p>}
                          {item.latestFinalSubmission.review_note && <p className="mt-2 text-amber-800">Agency feedback: {item.latestFinalSubmission.review_note}</p>}
                        </div>
                      )}
                      {item.status === 'Approved' && (!item.latestFinalSubmission || item.latestFinalSubmission.status === 'changes_requested') && (
                        <div className="mt-3 space-y-2 rounded-md border border-indigo-100 p-3">
                          <p className="text-xs font-semibold text-slate-800">Submit your final content</p>
                          <p className="text-xs text-slate-500">The client approved your draft. Share the final content link for agency acceptance.</p>
                          <input className={fieldClass} value={finalUrls[item.id] ?? ''} onChange={(e) => setFinalUrls((current) => ({ ...current, [item.id]: e.target.value }))} maxLength={2048} placeholder="Final content URL" />
                          <textarea className={fieldClass} rows={2} value={finalNotes[item.id] ?? ''} onChange={(e) => setFinalNotes((current) => ({ ...current, [item.id]: e.target.value }))} maxLength={2000} placeholder="Note for the agency (optional)" />
                          <button type="button" disabled={busy || !(finalUrls[item.id] ?? '').trim()} onClick={() => void run({ action: 'submit_final', deliverableId: item.id, finalUrl: finalUrls[item.id], creatorNote: finalNotes[item.id] })} className="rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Submit final content</button>
                        </div>
                      )}
                      {['Final Submitted','Completed'].includes(item.status) && (
                        <p className="mt-3 text-xs text-emerald-700">Your final content has been accepted by the agency.</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {data.inviteStatus === 'declined' && <div className="mt-6 rounded-md bg-slate-50 p-4 text-center text-sm text-slate-600">You declined this campaign assignment.</div>}
              {data.inviteStatus === 'expired' || data.inviteStatus === 'revoked' ? <div className="mt-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-center text-sm text-amber-900"><Clock3 className="mx-auto mb-2 h-6 w-6" />This invitation has expired or been withdrawn.</div> : null}
              {error && <p role="alert" className="mt-4 text-xs text-red-600">{error}</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
};
