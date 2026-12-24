import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface ApprovalRequest {
  creator_name: string;
  client_name: string;
  asset_title: string;
  terms: {
    permissionType?: string;
    platforms?: string[];
    usageTypes?: string[];
    territory?: string;
    startDate?: string;
    expirationDate?: string;
    exclusivityTerms?: string;
    usageRestrictions?: string;
    approvalType?: 'standard' | 'renewal';
    proposedExpirationDate?: string | null;
    renewalNotes?: string | null;
  };
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'revoked';
  expires_at: string;
  responded_at?: string | null;
}

function displayDate(value?: string) {
  if (!value) return 'Not specified';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export const CreatorApprovalPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);

  useEffect(() => {
    let active = true;
    const loadRequest = async () => {
      if (!token) {
        setError('This approval link is missing its access token.');
        setLoading(false);
        return;
      }
      const { data, error: rpcError } = await supabase.rpc(
        'get_creator_approval_request',
        { p_token: token }
      );
      if (!active) return;
      if (rpcError || !data) {
        setError('This approval link is invalid or unavailable. Contact the agency that sent it.');
      } else {
        setRequest(data as ApprovalRequest);
      }
      setLoading(false);
    };
    void loadRequest();
    return () => { active = false; };
  }, [token]);

  const submitDecision = async (nextDecision: 'approved' | 'rejected') => {
    setSubmitting(true);
    setError('');
    const { data, error: rpcError } = await supabase.rpc(
      'respond_to_creator_approval_request',
      { p_token: token, p_decision: nextDecision, p_note: note.trim() || null }
    );
    if (rpcError) {
      setError(rpcError.message || 'Your response could not be submitted. Please try again.');
    } else {
      setDecision(nextDecision);
      setRequest((current) => current ? {
        ...current,
        status: nextDecision,
        responded_at: data?.responded_at ?? new Date().toISOString(),
      } : current);
    }
    setSubmitting(false);
  };

  const status = decision ?? request?.status;
  const canRespond = status === 'pending' && request
    ? new Date(request.expires_at).getTime() > Date.now()
    : false;

  return (
    <main className="crm-approval-page min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl">
        <div className="crm-approval-brand mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="crm-approval-panel rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading approval request…</div>
          ) : error && !request ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Approval link unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : request ? (
            <>
              <div className="text-center">
                <h1 className="text-2xl font-semibold text-slate-900">{status === 'expired' || status === 'revoked' ? 'Approval request unavailable' : request.terms.approvalType === 'renewal' ? 'Review permission renewal' : 'Review usage permission'}</h1>
                <p className="mt-2 text-sm text-slate-600">
                  {status === 'expired' || status === 'revoked' ? 'This approval link has expired or is no longer available. Contact the agency if you need a new link.' : `Hello ${request.creator_name}, please review ${request.terms.approvalType === 'renewal' ? 'the proposed renewal terms' : 'the terms'} below for your content.`}
                </p>
              </div>

              {status !== 'expired' && status !== 'revoked' && <>
              <div className="mt-7 rounded-lg bg-slate-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Brand / Client</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{request.client_name}</p>
                <p className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">Content asset</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{request.asset_title}</p>
              </div>

              <div className="mt-6">
                <h2 className="text-sm font-semibold text-slate-900">Permission terms</h2>
                <dl className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 px-4">
                  {[
                    ['Permission type', request.terms.permissionType || 'Not specified'],
                    ['Platforms', request.terms.platforms?.join(', ') || 'Not specified'],
                    ['Usage', request.terms.usageTypes?.join(', ') || 'Not specified'],
                    ['Territory', request.terms.territory || 'Not specified'],
                    ['Start date', displayDate(request.terms.startDate)],
                    ['Current end date', displayDate(request.terms.expirationDate)],
                    ...(request.terms.approvalType === 'renewal' ? [['Proposed new end date', displayDate(request.terms.proposedExpirationDate ?? undefined)]] : []),
                    ...(request.terms.renewalNotes ? [['Agency renewal note', request.terms.renewalNotes]] : []),
                    ['Exclusivity', request.terms.exclusivityTerms || 'Not specified'],
                    ['Restrictions', request.terms.usageRestrictions || 'None specified'],
                  ].map(([label, value]) => (
                    <div key={label} className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[150px_1fr]">
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="break-words text-sm text-slate-800">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              </>}

              {status === 'approved' || status === 'rejected' ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
                  {status === 'approved'
                    ? <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
                    : <XCircle className="mx-auto h-8 w-8 text-red-600" />}
                  <p className="mt-2 text-sm font-semibold text-slate-900">
                    You {status} this {request.terms.approvalType === 'renewal' ? 'renewal request' : 'request'}.
                  </p>
                  <p className="mt-1 text-xs text-slate-600">Your response has been recorded.</p>
                </div>
              ) : status === 'expired' || status === 'revoked' || !canRespond ? (
                <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-center">
                  <Clock3 className="mx-auto h-7 w-7 text-amber-600" />
                  <p className="mt-2 text-sm font-semibold text-amber-900">
                    This approval request has expired or is no longer available.
                  </p>
                </div>
              ) : (
                <div className="mt-6 space-y-3">
                  <p className="text-xs text-slate-500">
                    {request.terms.approvalType === 'renewal' ? 'Approve or reject the proposed new end date. The agency workspace will update the usage-right expiration only if you approve.' : 'Please approve or reject the terms.'} You can add an optional note for the agency.
                    This records your response and is not an electronic signature or identity verification.
                  </p>
                  <p className="text-xs text-slate-500">Link expires {new Date(request.expires_at).toLocaleString()}.</p>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="approval-note">
                    Note (optional)
                  </label>
                  <textarea
                    id="approval-note"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    maxLength={2000}
                    rows={3}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none"
                    placeholder="Add a comment or requested change…"
                  />
                  {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitDecision('approved')}
                      className="flex-1 rounded-md bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {submitting ? 'Submitting…' : 'Approve terms'}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitDecision('rejected')}
                      className="flex-1 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      Reject terms
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
        <p className="mt-5 text-center text-xs text-slate-500">
          Questions about these terms? Reply to the email that contained this link.
        </p>
      </div>
    </main>
  );
};
