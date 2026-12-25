import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Lock,
  Mail,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { supabase } from '../../../lib/supabaseClient';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { useDashboardClock } from '../../../hooks/useDashboardClock';
import {
  OrganizationInvite,
  Territory,
  WorkspaceMember,
  WorkspaceRole,
} from '../../../types/domain';
import {
  createOrganizationInviteRecord,
  listOrganizationInvitesRecord,
  listWorkspaceMembersRecord,
  removeMemberSeatRecord,
  revokeOrganizationInviteRecord,
  updateMemberRoleRecord,
  WORKSPACE_ROLE_META,
} from '../../../services/supabase/teamService';
import { getCurrentOrganization } from '../../../services/supabase/workspaceService';
import { Modal } from '../../ui/Modal';

const TERRITORIES: Territory[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'US & UK',
  'US, UK & Australia',
  'Worldwide',
];

const WORKSPACE_ROLES: WorkspaceRole[] = [
  'owner_admin',
  'account_manager',
  'media_buyer',
];

function formatShortDate(value: string): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const SettingsPage: React.FC = () => {
  const {
    state,
    updateSettings,
    isAdmin,
    currentRole,
    isAuthenticatedWorkspace,
  } = useWorkspace();

  const { currentTime } = useDashboardClock();
  const [agencyName, setAgencyName] = useState(state.settings.agencyName);
  const [workspaceRegion, setWorkspaceRegion] = useState(state.settings.workspaceRegion);
  const [expiringSoonWindowDays, setExpiringSoonWindowDays] = useState(
    state.settings.expiringSoonWindowDays
  );
  const [defaultTerritory, setDefaultTerritory] = useState(state.settings.defaultTerritory);
  const [emailRemindersEnabled, setEmailRemindersEnabled] = useState(
    state.settings.emailRemindersEnabled ?? true
  );
  const [emailReminderRecipients, setEmailReminderRecipients] = useState(
    (state.settings.emailReminderRecipients ?? []).join('\n')
  );
  const [accountEmail, setAccountEmail] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Team management state
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<OrganizationInvite[]>([]);
  const [teamLoading, setTeamLoading] = useState(isAuthenticatedWorkspace);
  const [teamSchemaReady, setTeamSchemaReady] = useState(true);
  const [teamError, setTeamError] = useState('');
  const [teamNotice, setTeamNotice] = useState('');

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('account_manager');
  const [isInviting, setIsInviting] = useState(false);
  const [latestInviteLink, setLatestInviteLink] = useState('');
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);

  const [updatingRoleUserId, setUpdatingRoleUserId] = useState<string | null>(null);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<WorkspaceMember | null>(null);
  const [isRemovingMember, setIsRemovingMember] = useState(false);

  useEffect(() => {
    setAgencyName(state.settings.agencyName);
    setWorkspaceRegion(state.settings.workspaceRegion);
    setExpiringSoonWindowDays(state.settings.expiringSoonWindowDays);
    setDefaultTerritory(state.settings.defaultTerritory);
    setEmailRemindersEnabled(state.settings.emailRemindersEnabled ?? true);
    setEmailReminderRecipients(
      (state.settings.emailReminderRecipients ?? []).length
        ? state.settings.emailReminderRecipients.join('\n')
        : accountEmail
    );
  }, [state.settings, accountEmail]);

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setAccountEmail(data.user?.email ?? '');
    });
    return () => {
      active = false;
    };
  }, []);

  const loadTeamData = useCallback(async () => {
    if (!isAuthenticatedWorkspace) {
      setTeamLoading(false);
      return;
    }

    setTeamLoading(true);
    setTeamError('');
    try {
      const org = await getCurrentOrganization();
      setOrganizationId(org.organizationId);

      const membersResult = await listWorkspaceMembersRecord(org.organizationId);
      setTeamSchemaReady(membersResult.schemaReady);
      setMembers(membersResult.members);

      if (membersResult.schemaReady && isAdmin) {
        const inviteRows = await listOrganizationInvitesRecord(org.organizationId);
        setInvites(inviteRows);
      } else {
        setInvites([]);
      }
    } catch (error) {
      setTeamError(
        error instanceof Error ? error.message : 'Unable to load workspace team.'
      );
    } finally {
      setTeamLoading(false);
    }
  }, [isAuthenticatedWorkspace, isAdmin]);

  useEffect(() => {
    void loadTeamData();
  }, [loadTeamData]);

  const ownerCount = useMemo(
    () => members.filter((member) => member.role === 'owner_admin').length,
    [members]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavedNotice(false);
    setSaveError('');

    if (
      !Number.isInteger(expiringSoonWindowDays) ||
      expiringSoonWindowDays < 7 ||
      expiringSoonWindowDays > 90
    ) {
      setSaveError('Expiring Soon Threshold must be a whole number from 7 to 90.');
      return;
    }

    const recipients = [
      ...new Set(
        emailReminderRecipients
          .split(/[\n,;]+/)
          .map((email) => email.trim().toLowerCase())
          .filter(Boolean)
      ),
    ];
    const invalidEmail = recipients.find(
      (email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    );
    if (emailRemindersEnabled && recipients.length === 0) {
      setSaveError('Add at least one email address for expiry reminders.');
      return;
    }
    if (invalidEmail) {
      setSaveError('Enter valid email addresses, one per line.');
      return;
    }

    setIsSaving(true);
    try {
      await updateSettings({
        agencyName: agencyName.trim() || 'Northbridge Social',
        workspaceRegion,
        expiringSoonWindowDays,
        defaultTerritory,
        emailRemindersEnabled,
        emailReminderRecipients: recipients,
      });
      setNoticeMessage('Settings saved.');
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Unable to save workspace settings.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !isAdmin) return;

    const trimmedEmail = inviteEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setTeamError('Enter a valid teammate email address.');
      return;
    }

    setIsInviting(true);
    setTeamError('');
    setTeamNotice('');
    setLatestInviteLink('');
    setCopiedInviteLink(false);

    try {
      const result = await createOrganizationInviteRecord(
        organizationId,
        trimmedEmail,
        inviteRole
      );
      setLatestInviteLink(result.inviteUrl);
      setTeamNotice(result.deliveryNotice);
      setInviteEmail('');
      await loadTeamData();
    } catch (error) {
      setTeamError(
        error instanceof Error ? error.message : 'Unable to create team invitation.'
      );
    } finally {
      setIsInviting(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!latestInviteLink) return;
    try {
      await navigator.clipboard.writeText(latestInviteLink);
      setCopiedInviteLink(true);
      window.setTimeout(() => setCopiedInviteLink(false), 2500);
    } catch {
      setTeamError('Could not copy to clipboard. Copy the link directly from the field.');
    }
  };

  const handleRoleChange = async (userId: string, nextRole: WorkspaceRole) => {
    if (!organizationId || !isAdmin) return;
    setUpdatingRoleUserId(userId);
    setTeamError('');
    setTeamNotice('');
    try {
      await updateMemberRoleRecord(organizationId, userId, nextRole);
      setMembers((prev) =>
        prev.map((member) =>
          member.userId === userId ? { ...member, role: nextRole } : member
        )
      );
      setTeamNotice('Member role updated.');
    } catch (error) {
      setTeamError(
        error instanceof Error ? error.message : 'Unable to update member role.'
      );
    } finally {
      setUpdatingRoleUserId(null);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!isAdmin) return;
    setRevokingInviteId(inviteId);
    setTeamError('');
    setTeamNotice('');
    try {
      await revokeOrganizationInviteRecord(inviteId);
      setInvites((prev) =>
        prev.map((inv) => (inv.id === inviteId ? { ...inv, status: 'revoked' } : inv))
      );
      setTeamNotice('Invitation revoked.');
    } catch (error) {
      setTeamError(
        error instanceof Error ? error.message : 'Unable to revoke invitation.'
      );
    } finally {
      setRevokingInviteId(null);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!organizationId || !memberToRemove || !isAdmin) return;
    setIsRemovingMember(true);
    setTeamError('');
    setTeamNotice('');
    try {
      await removeMemberSeatRecord(organizationId, memberToRemove.userId);
      const removedName = memberToRemove.fullName;
      setMembers((prev) => prev.filter((m) => m.userId !== memberToRemove.userId));
      setMemberToRemove(null);
      setTeamNotice(`${removedName} was removed from the workspace.`);
    } catch (error) {
      setTeamError(
        error instanceof Error ? error.message : 'Unable to remove workspace seat.'
      );
    } finally {
      setIsRemovingMember(false);
    }
  };

  const roleMeta = WORKSPACE_ROLE_META[currentRole];

  return (
    <div className="crm-module-page max-w-4xl space-y-7">
      <div className="flex flex-col gap-3 border-b border-slate-200/80 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
            Workspace Settings
          </h1>
          <p className="mt-1 text-[13px] text-slate-500">
            Configure organization defaults, expiry alert thresholds, and team permissions.
          </p>
        </div>
        <span className={`inline-flex w-fit items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${roleMeta.badgeClass}`}>
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Your role: {roleMeta.label}</span>
        </span>
      </div>

      {/* Organization Defaults & Reminders */}
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200/90 bg-white p-6 sm:p-7 space-y-6 text-[13px]"
      >
        {!isAdmin && (
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-[#f7f9fd] px-4 py-3 text-xs text-slate-600">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            <span>
              Organization settings are view-only for {roleMeta.label} seats. Ask a workspace Owner / Admin to update defaults or email reminder recipients.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Agency Workspace Name
            </label>
            <input
              type="text"
              value={agencyName}
              disabled={!isAdmin}
              onChange={(e) => setAgencyName(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Primary Agency Market
            </label>
            <select
              value={workspaceRegion}
              disabled={!isAdmin}
              onChange={(e) =>
                setWorkspaceRegion(
                  e.target.value as 'United States' | 'United Kingdom' | 'Australia'
                )
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
            >
              <option value="United States">United States</option>
              <option value="United Kingdom">United Kingdom</option>
              <option value="Australia">Australia</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Expiring Soon Threshold (Days)
            </label>
            <input
              type="number"
              min={7}
              max={90}
              disabled={!isAdmin}
              value={expiringSoonWindowDays}
              onChange={(e) => setExpiringSoonWindowDays(Number(e.target.value))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Default Territory
            </label>
            <select
              value={defaultTerritory}
              disabled={!isAdmin}
              onChange={(e) => setDefaultTerritory(e.target.value as Territory)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
            >
              {TERRITORIES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <section className="border-t border-slate-200/80 pt-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Mail className="mt-0.5 h-4 w-4 text-blue-700" />
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Email expiry reminders
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                A daily digest for usage rights and active Spark Code authorizations expiring in 7 days, 1 day, or today.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={emailRemindersEnabled}
              disabled={!isAdmin}
              onChange={(e) => setEmailRemindersEnabled(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 disabled:opacity-60"
            />
            Send email expiry reminders
          </label>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Notification email addresses
            </label>
            <textarea
              rows={3}
              value={emailReminderRecipients}
              onChange={(e) => setEmailReminderRecipients(e.target.value)}
              placeholder={accountEmail || 'agency@example.com'}
              disabled={!isAdmin || !emailRemindersEnabled}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Your signed-in account email is prefilled by default. Add other recipients on separate lines. Each address receives the same daily digest.
            </p>
          </div>
        </section>

        {isAdmin && (
          <div className="flex items-center justify-between border-t border-slate-200/80 pt-5">
            <div>
              {savedNotice && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {noticeMessage}
                </span>
              )}
              {saveError && (
                <span role="alert" className="text-xs font-medium text-red-600">
                  {saveError}
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Team Members & Roles Section */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-6 sm:p-7 space-y-6 text-[13px]">
        <div className="flex flex-col gap-2 border-b border-slate-200/80 pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Users className="mt-0.5 h-4 w-4 text-blue-700" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Team Members & Roles
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Invite agency teammates, assign permissions, and manage active seats in {state.settings.agencyName}.
              </p>
            </div>
          </div>
          {isAuthenticatedWorkspace && teamSchemaReady && (
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
              {members.length} {members.length === 1 ? 'active seat' : 'active seats'}
            </span>
          )}
        </div>

        {/* Role Permissions Reference Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {WORKSPACE_ROLES.map((roleKey) => {
            const meta = WORKSPACE_ROLE_META[roleKey];
            return (
              <div
                key={roleKey}
                className="rounded-lg border border-slate-200/80 bg-[#f7f9fd] p-3.5"
              >
                <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}>
                  {meta.label}
                </span>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  {meta.description}
                </p>
              </div>
            );
          })}
        </div>

        {!isAuthenticatedWorkspace ? (
          <div className="rounded-lg border border-blue-200/70 bg-[#f2f6ff] p-4 text-xs text-slate-700">
            <p className="font-semibold text-slate-900">
              Demo sandbox mode
            </p>
            <p className="mt-1 leading-relaxed text-slate-600">
              Sign in or create an agency account to invite teammates by email, switch roles between Owner / Admin, Account Manager, and Read-Only Media Buyer, and manage workspace seats.
            </p>
          </div>
        ) : !teamSchemaReady ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <p className="font-semibold">Team management database update required</p>
            <p className="mt-1 leading-relaxed text-amber-800">
              Apply the <span className="font-mono">20261206000000_team_memberships_and_invites.sql</span> migration and deploy the <span className="font-mono">send-team-invite</span> Edge Function in Supabase to enable team invitations and role-based seats.
            </p>
          </div>
        ) : (
          <>
            {/* Invite by Email Form (Owner / Admin only) */}
            {isAdmin && (
              <form
                onSubmit={handleInviteSubmit}
                className="rounded-lg border border-slate-200 bg-[#f8faff] p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <UserPlus className="h-4 w-4 text-blue-700" />
                  <span>Invite teammate by email</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Teammate work email
                    </label>
                    <input
                      type="email"
                      required
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="teammate@agency.com"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Workspace role
                    </label>
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="account_manager">Account Manager</option>
                      <option value="media_buyer">Read-Only Media Buyer</option>
                      <option value="owner_admin">Owner / Admin</option>
                    </select>
                  </div>
                  <div className="flex items-end sm:col-span-2">
                    <button
                      type="submit"
                      disabled={isInviting}
                      className="w-full rounded-md bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
                    >
                      {isInviting ? 'Sending...' : 'Send Invite'}
                    </button>
                  </div>
                </div>

                {latestInviteLink && (
                  <div className="rounded-md border border-blue-200 bg-white p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-slate-700">
                      Direct invite link (valid 7 days)
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={latestInviteLink}
                        className="flex-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyInviteLink()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {copiedInviteLink ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5 text-slate-500" />
                            <span>Copy Link</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}

            {teamError && (
              <p
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                {teamError}
              </p>
            )}

            {teamNotice && (
              <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                {teamNotice}
              </p>
            )}

            {/* Active Members Table */}
            <div className="overflow-x-auto rounded-lg border border-slate-200/90">
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#f8faff] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Joined</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Seat</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teamLoading ? (
                    <tr>
                      <td colSpan={isAdmin ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                        Loading workspace members...
                      </td>
                    </tr>
                  ) : members.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 4 : 3} className="px-4 py-8 text-center text-slate-500">
                        No active members found.
                      </td>
                    </tr>
                  ) : (
                    members.map((member) => {
                      const meta = WORKSPACE_ROLE_META[member.role];
                      const isSoleOwner =
                        member.role === 'owner_admin' && ownerCount <= 1;
                      return (
                        <tr key={member.userId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                {member.fullName}
                              </span>
                              {member.isCurrentUser && (
                                <span className="rounded bg-[#edf3ff] px-1.5 py-0.5 text-[10px] font-semibold text-blue-800">
                                  You
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {member.email}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            {isAdmin ? (
                              <select
                                aria-label={`Role for ${member.fullName}`}
                                value={member.role}
                                disabled={
                                  updatingRoleUserId === member.userId || isSoleOwner
                                }
                                title={
                                  isSoleOwner
                                    ? 'Add another Owner / Admin before changing the sole owner role.'
                                    : undefined
                                }
                                onChange={(e) =>
                                  void handleRoleChange(
                                    member.userId,
                                    e.target.value as WorkspaceRole
                                  )
                                }
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                              >
                                <option value="owner_admin">Owner / Admin</option>
                                <option value="account_manager">Account Manager</option>
                                <option value="media_buyer">Read-Only Media Buyer</option>
                              </select>
                            ) : (
                              <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}>
                                {meta.label}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500">
                            {formatShortDate(member.joinedAt)}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-3 text-right">
                              {member.isCurrentUser ? (
                                <span className="text-[11px] text-slate-400">Active seat</span>
                              ) : isSoleOwner ? (
                                <span className="text-[11px] text-slate-400">Sole owner</span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setMemberToRemove(member)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:border-red-200 hover:bg-red-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Remove</span>
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pending & Historical Invitations (Owner / Admin only) */}
            {isAdmin && invites.length > 0 && (
              <div className="space-y-3 pt-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Workspace Invitations
                </h3>
                <div className="overflow-x-auto rounded-lg border border-slate-200/90">
                  <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#f8faff] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <th className="px-4 py-2.5">Invited Email</th>
                        <th className="px-4 py-2.5">Role</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Expires</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invites.map((invite) => {
                        const inviteMeta = WORKSPACE_ROLE_META[invite.role];
                        const effectiveExpired =
                          invite.status === 'pending' &&
                          new Date(invite.expiresAt).getTime() <= currentTime;
                        const statusLabel = effectiveExpired
                          ? 'Expired'
                          : invite.status.charAt(0).toUpperCase() + invite.status.slice(1);
                        const isPending = invite.status === 'pending' && !effectiveExpired;

                        return (
                          <tr key={invite.id}>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {invite.email}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${inviteMeta.badgeClass}`}>
                                {inviteMeta.shortLabel}
                              </span>
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                                  isPending
                                    ? 'bg-blue-50 text-blue-700'
                                    : invite.status === 'accepted'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {formatShortDate(invite.expiresAt)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {isPending ? (
                                <button
                                  type="button"
                                  disabled={revokingInviteId === invite.id}
                                  onClick={() => void handleRevokeInvite(invite.id)}
                                  className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                                >
                                  {revokingInviteId === invite.id ? 'Revoking...' : 'Revoke'}
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Seat Removal Confirmation Modal */}
      <Modal
        isOpen={Boolean(memberToRemove)}
        onClose={() => {
          if (!isRemovingMember) setMemberToRemove(null);
        }}
        title="Remove team seat"
        subtitle={
          memberToRemove
            ? `Revoke workspace access for ${memberToRemove.fullName} (${memberToRemove.email})?`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-[13px] text-slate-600">
          <p>
            They will immediately lose access to all clients, creators, usage rights, Spark Codes, campaigns, and documents in <strong className="text-slate-900">{state.settings.agencyName}</strong>. Historical audit entries will remain intact.
          </p>
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              disabled={isRemovingMember}
              onClick={() => setMemberToRemove(null)}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isRemovingMember}
              onClick={() => void handleConfirmRemoveMember()}
              className="rounded-md bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {isRemovingMember ? 'Removing...' : 'Remove Seat'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
