import React, { useCallback, useEffect, useState } from 'react';
import { ClientPortalInvite, ClientPortalRole } from '../../../types/domain';
import { loadClientPortalInvites, revokeClientPortalInvite, sendClientPortalInvite } from '../../../services/supabase/clientPortalService';

interface Props { clientId: string; contactEmail: string; canWrite: boolean; }

const buttonClass = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

export const ClientPortalAccessPanel: React.FC<Props> = ({ clientId, contactEmail, canWrite }) => {
  const [invites, setInvites] = useState<ClientPortalInvite[]>([]);
  const [role, setRole] = useState<ClientPortalRole>('Reviewer');
  const [inviteEmail, setInviteEmail] = useState(contactEmail);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setInvites(await loadClientPortalInvites(clientId));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load client portal access.');
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setInviteEmail(contactEmail); }, [contactEmail]);

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
      setMessage(success);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The access action failed.');
    } finally {
      setBusy(false);
    }
  };

  const send = () => void run(() => sendClientPortalInvite(clientId, role, inviteEmail), 'Client portal invitation sent.');
  const revoke = (inviteId: string) => void run(() => revokeClientPortalInvite(inviteId), 'Client portal access revoked.');

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">Client portal access</h2>
        <p className="mt-1 text-xs text-slate-500">Invite a client contact with Reviewer or Viewer permissions.</p>
      </div>
      <div className="space-y-3 p-5">
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        {message && <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</p>}
        {canWrite && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Client contact email" />
            <select className="rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800" value={role} onChange={(e) => setRole(e.target.value as ClientPortalRole)}>
              <option value="Reviewer">Reviewer</option>
              <option value="Viewer">Viewer</option>
            </select>
            <button type="button" className={buttonClass} disabled={busy || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(inviteEmail.trim())} onClick={send}>Send invitation</button>
          </div>
        )}
        {loading ? <p className="text-xs text-slate-500">Loading access records…</p> : invites.length === 0 ? (
          <p className="text-xs text-slate-500">No client portal invitations have been sent.</p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {invites.map((invite) => (
              <div key={invite.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div>
                  <p className="text-xs font-medium text-slate-900">{invite.email}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{invite.role} · {invite.status}</p>
                </div>
                {canWrite && ['Invited','Active'].includes(invite.status) && (
                  <button type="button" className={buttonClass} disabled={busy} onClick={() => revoke(invite.id)}>Revoke access</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
