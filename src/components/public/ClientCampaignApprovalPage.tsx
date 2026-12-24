import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface CampaignApprovalRequest {
  status: 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'expired' | 'revoked';
  expiresAt: string;
  responseNote?: string | null;
  campaignName?: string;
  campaignStatus?: string;
  startDate?: string;
  endDate?: string;
  platforms?: string[];
  usageTypes?: string[];
  territory?: string;
  clientName?: string;
  contactName?: string | null;
}

export const ClientCampaignApprovalPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [request, setRequest] = useState<CampaignApprovalRequest | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!token) {
        setError('This campaign approval link is missing its access token.');
        setLoading(false);
        return;
      }
      const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
        body: { action: 'get_campaign_approval', token },
      });
      if (!active) return;
      if (invokeError || !data?.request) setError(data?.error || invokeError?.message || 'This campaign approval link is unavailable.');
      else setRequest(data.request as CampaignApprovalRequest);
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [token]);

  const respond = async (decision: 'approved' | 'changes_requested' | 'rejected') => {
    setSubmitting(true);
    setError('');
    const { data, error: invokeError } = await supabase.functions.invoke('client-draft-review', {
      body: { action: 'respond_campaign_approval', token, decision, note: note.trim() },
    });
    if (invokeError || data?.error) setError(data?.error || invokeError?.message || 'Your decision could not be submitted.');
    else setRequest((current) => current ? { ...current, status: decision, responseNote: note.trim() || null } : current);
    setSubmitting(false);
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading campaign plan…</p> : !request ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Approval link unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : (
            <>
              {request.status === 'expired' || request.status === 'revoked' ? (
                <div className="py-8 text-center">
                  <Clock3 className="mx-auto h-10 w-10 text-amber-500" />
                  <h1 className="mt-4 text-xl font-semibold text-slate-900">Approval link {request.status}</h1>
                  <p className="mt-2 text-sm text-slate-600">This link can no longer display campaign details or accept a decision. Contact the agency if you still need to review this campaign.</p>
                </div>
              ) : <>
                <div className="text-center">
                  <h1 className="text-2xl font-semibold text-slate-900">Review campaign plan</h1>
                  <p className="mt-2 text-sm text-slate-600">Hello {request.contactName || 'there'}, review this campaign on behalf of {request.clientName}.</p>
                  <p className="mt-1 text-xs text-slate-500">Request status: {request.status}</p>
                </div>
                <div className="mt-7 rounded-lg bg-slate-50 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Campaign</p>
                  <p className="mt-1 text-base font-semibold text-slate-900">{request.campaignName}</p>
                  <p className="mt-3 text-xs text-slate-600">Dates: {request.startDate} to {request.endDate}</p>
                  <p className="mt-1 text-xs text-slate-600">Platforms: {(request.platforms ?? []).join(', ') || 'Not specified'}</p>
                  <p className="mt-1 text-xs text-slate-600">Usage: {(request.usageTypes ?? []).join(', ') || 'Not specified'}</p>
                  <p className="mt-1 text-xs text-slate-600">Territory: {request.territory || 'Not specified'}</p>
                </div>
                {['approved','changes_requested','rejected'].includes(request.status) ? (
                  <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
                    {request.status === 'approved' ? <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" /> : <XCircle className="mx-auto h-8 w-8 text-amber-600" />}
                    <p className="mt-2 text-sm font-semibold text-slate-900">Your decision has been recorded: {request.status.replace('_',' ')}.</p>
                    {request.responseNote && <p className="mt-1 text-xs text-slate-600">{request.responseNote}</p>}
                  </div>
                ) : request.status === 'pending' && new Date(request.expiresAt).getTime() > Date.now() ? (
                  <div className="mt-6 space-y-3">
                    <p className="text-xs text-slate-500">This approval link expires {new Date(request.expiresAt).toLocaleString()}.</p>
                    <label className="block text-xs font-medium text-slate-700">Note (optional)</label>
                    <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none" placeholder="Add feedback for the agency…" />
                    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <button type="button" disabled={submitting} onClick={() => void respond('approved')} className="flex-1 rounded-md bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">Approve campaign</button>
                      <button type="button" disabled={submitting} onClick={() => void respond('changes_requested')} className="flex-1 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Request changes</button>
                      <button type="button" disabled={submitting} onClick={() => void respond('rejected')} className="rounded-md border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Reject</button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-center">
                    <Clock3 className="mx-auto h-7 w-7 text-amber-600" />
                    <p className="mt-2 text-sm font-semibold text-amber-900">This approval link has expired or is no longer available.</p>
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
