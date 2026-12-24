import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

interface ContractRequest {
  status: 'pending' | 'signed' | 'rejected' | 'expired' | 'revoked';
  expiresAt: string;
  contractStatus: string;
  terms: Record<string, unknown>;
  creatorName: string;
  campaignName: string;
  signedByName?: string | null;
  responseNote?: string | null;
}

export const CreatorContractPortalPage: React.FC = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [request, setRequest] = useState<ContractRequest | null>(null);
  const [signerName, setSignerName] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!token) {
        setError('This contract link is missing its access token.');
        setLoading(false);
        return;
      }
      const { data, error: invokeError } = await supabase.functions.invoke('creator-workflow-portal', {
        body: { action: 'get_contract', token },
      });
      if (!active) return;
      if (invokeError || !data?.request) {
        setError(data?.error || invokeError?.message || 'This contract link is unavailable.');
      } else {
        setRequest(data.request as ContractRequest);
      }
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [token]);

  const respond = async (decision: 'signed' | 'rejected') => {
    setSubmitting(true);
    setError('');
    const { data, error: invokeError } = await supabase.functions.invoke('creator-workflow-portal', {
      body: { action: 'respond_contract', token, decision, signerName: signerName.trim(), note: note.trim() },
    });
    if (invokeError || data?.error) {
      setError(data?.error || invokeError?.message || 'Your response could not be submitted.');
    } else {
      setRequest((current) => current ? { ...current, status: decision } : current);
    }
    setSubmitting(false);
  };

  const terms = request?.terms ?? {};
  const termsText = String(terms.contractTerms ?? terms.summary ?? 'No contract terms were provided. Contact the agency before responding.');

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-indigo-700">
          <ShieldCheck className="h-6 w-6" />
          <span className="text-sm font-semibold tracking-wide">Creator Rights Manager</span>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          {loading ? <p className="py-12 text-center text-sm text-slate-500">Loading contract…</p> : !request ? (
            <div className="py-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-4 text-xl font-semibold text-slate-900">Contract link unavailable</h1>
              <p className="mt-2 text-sm text-slate-600">{error}</p>
            </div>
          ) : (
            <>
              {request.status === 'expired' || request.status === 'revoked' || ['Expired', 'Cancelled', 'Superseded'].includes(request.contractStatus) ? (
                <div className="py-8 text-center">
                  <Clock3 className="mx-auto h-10 w-10 text-amber-600" />
                  <h1 className="mt-4 text-xl font-semibold text-slate-900">Contract link unavailable</h1>
                  <p className="mt-2 text-sm text-slate-600">This contract link has expired or been withdrawn. Contact the agency if you need an updated link.</p>
                </div>
              ) : (
                <>
              <div className="text-center">
                <h1 className="text-2xl font-semibold text-slate-900">Review creator contract</h1>
                <p className="mt-2 text-sm text-slate-600">Hello {request.creatorName}, review the terms for {request.campaignName}.</p>
                <p className="mt-1 text-xs text-slate-500">Contract status: {request.contractStatus}</p>
              </div>
              <div className="mt-7 rounded-lg bg-slate-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Contract terms</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{termsText}</p>
              </div>

              {request.status === 'signed' || request.status === 'rejected' ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-center">
                  {request.status === 'signed' ? <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" /> : <XCircle className="mx-auto h-8 w-8 text-red-600" />}
                  <p className="mt-2 text-sm font-semibold text-slate-900">Your response has been recorded: {request.status === 'signed' ? 'Acknowledged' : 'Rejected'}.</p>
                  <p className="mt-1 text-xs text-slate-600">{request.signedByName ? `Name recorded: ${request.signedByName}` : request.responseNote}</p>
                </div>
              ) : request.status === 'pending' && request.contractStatus === 'Pending Signature' && new Date(request.expiresAt).getTime() > Date.now() ? (
                <div className="mt-6 space-y-3">
                  <p className="text-xs text-slate-500">This link expires {new Date(request.expiresAt).toLocaleString()}.</p>
                  <label htmlFor="creator-signer-name" className="block text-xs font-medium text-slate-700">Full name</label>
                  <input id="creator-signer-name" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none" value={signerName} onChange={(e) => setSignerName(e.target.value)} placeholder="Enter your full name" maxLength={200} />
                  <label htmlFor="creator-contract-note" className="block text-xs font-medium text-slate-700">Note (optional)</label>
                  <textarea id="creator-contract-note" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-indigo-600 focus:outline-none" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Add a note for the agency…" />
                  <p className="text-xs text-slate-500">By acknowledging, you confirm that you have reviewed these terms. This records your typed-name acknowledgement and timestamp. It does not verify your identity or provide a certified electronic signature.</p>
                  {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button type="button" disabled={submitting || signerName.trim().length < 2} onClick={() => void respond('signed')} className="flex-1 rounded-md bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{submitting ? 'Submitting…' : 'Acknowledge contract'}</button>
                    <button type="button" disabled={submitting} onClick={() => void respond('rejected')} className="rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Reject contract</button>
                  </div>
                </div>
              ) : (
                <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-center">
                  <Clock3 className="mx-auto h-7 w-7 text-amber-600" />
                  <p className="mt-2 text-sm font-semibold text-amber-900">This contract link has expired or is no longer available.</p>
                </div>
              )}
                </>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
};
