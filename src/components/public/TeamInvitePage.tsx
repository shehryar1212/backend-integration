import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock3,
  LogOut,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import {
  acceptOrganizationInviteByToken,
  getOrganizationInviteByToken,
  PublicOrganizationInvite,
  WORKSPACE_ROLE_META,
} from '../../services/supabase/teamService';
import { BrandMark } from '../ui/BrandMark';

interface TeamInvitePageProps {
  onJoined: () => void;
  onGoToWebsite: () => void;
}

export const TeamInvitePage: React.FC<TeamInvitePageProps> = ({
  onJoined,
  onGoToWebsite,
}) => {
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [invite, setInvite] = useState<PublicOrganizationInvite | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'signup' | 'signin'>('signup');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [joinedWorkspace, setJoinedWorkspace] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const loadInviteAndUser = async () => {
      if (!token) {
        setError('This invitation link is missing its access token.');
        setLoading(false);
        return;
      }

      try {
        const [inviteData, userResult] = await Promise.all([
          getOrganizationInviteByToken(token),
          supabase.auth.getUser(),
        ]);

        if (!active) return;

        if (!inviteData) {
          setError('This workspace invitation link is invalid or unavailable.');
        } else {
          setInvite(inviteData);
        }

        setSessionEmail(userResult.data.user?.email?.trim().toLowerCase() ?? null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to verify this workspace invitation.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadInviteAndUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setSessionEmail(session?.user?.email?.trim().toLowerCase() ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [token]);

  const completeAccept = async () => {
    const joined = await acceptOrganizationInviteByToken(token);
    setJoinedWorkspace(joined.organization_name);
    window.setTimeout(() => {
      onJoined();
    }, 650);
  };

  const handleJoinWhileSignedIn = async () => {
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await completeAccept();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not accept the invitation. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    setSubmitting(true);
    setError('');
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      setSessionEmail(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAuthAndJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    setError('');
    setNotice('');

    if (authMode === 'signup' && !fullName.trim()) {
      setError('Enter your full name to create your seat.');
      return;
    }
    if (password.length < 8) {
      setError('Your password must contain at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (authMode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: invite.email,
          password,
          options: {
            data: {
              full_name: fullName.trim(),
            },
          },
        });
        if (signUpError) throw signUpError;

        if (data.session) {
          await completeAccept();
        } else {
          setNotice(
            `Account created for ${invite.email}. Check your inbox to confirm your email, then return to this invite link and sign in to activate your seat.`
          );
          setAuthMode('signin');
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: invite.email,
          password,
        });
        if (signInError) throw signInError;
        await completeAccept();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not verify your account. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const inviteEmail = invite?.email.trim().toLowerCase() ?? '';
  const isSignedInWithMatchingEmail =
    Boolean(sessionEmail) && Boolean(inviteEmail) && sessionEmail === inviteEmail;
  const isSignedInWithDifferentEmail =
    Boolean(sessionEmail) && Boolean(inviteEmail) && sessionEmail !== inviteEmail;
  const isPending =
    invite?.status === 'pending' &&
    new Date(invite.expires_at).getTime() > Date.now();

  const roleMeta = invite ? WORKSPACE_ROLE_META[invite.role] : null;

  return (
    <main className="min-h-screen bg-[#f7f9fd] px-5 py-10">
      <div className="mx-auto max-w-lg">
        <div className="mb-8 flex items-center justify-between">
          <button type="button" onClick={onGoToWebsite} className="text-left">
            <BrandMark size="sm" />
          </button>
          <button
            type="button"
            onClick={onGoToWebsite}
            className="text-xs font-semibold text-blue-700 hover:text-blue-800"
          >
            Back to homepage
          </button>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-7 sm:p-8 shadow-[0_16px_48px_rgba(15,29,58,0.06)]">
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Checking your workspace invitation...
            </p>
          ) : joinedWorkspace ? (
            <div className="py-4 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900">
                Welcome to {joinedWorkspace}
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Your seat is active. Opening your workspace now...
              </p>
            </div>
          ) : !invite ? (
            <div className="py-4">
              <div className="flex items-center gap-2 text-red-700">
                <XCircle className="h-5 w-5 shrink-0" />
                <h1 className="font-display text-xl font-bold text-slate-900">
                  Invitation unavailable
                </h1>
              </div>
              <p className="mt-3 text-sm text-slate-600">
                {error || 'This workspace invitation is invalid or has expired.'}
              </p>
              <button
                type="button"
                onClick={onGoToWebsite}
                className="mt-6 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
              >
                Return to Creator Rights Manager
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="border-b border-slate-100 pb-5">
                <div className="inline-flex items-center gap-1.5 rounded-md bg-[#edf3ff] px-2.5 py-1 text-xs font-semibold text-blue-800">
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Workspace Invitation</span>
                </div>
                <h1 className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-900">
                  Join {invite.organization_name}
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  Invited email: <span className="font-medium text-slate-900">{invite.email}</span>
                </p>
              </div>

              {roleMeta && (
                <div className="rounded-lg border border-slate-200/80 bg-[#f7f9fd] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <ShieldCheck className="h-4 w-4 text-blue-700" />
                      Assigned Role
                    </span>
                    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${roleMeta.badgeClass}`}>
                      {roleMeta.label}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {roleMeta.description}
                  </p>
                </div>
              )}

              {!isPending ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <Clock3 className="h-4 w-4" />
                    <span>
                      {invite.status === 'accepted'
                        ? 'Invitation already accepted'
                        : invite.status === 'revoked'
                          ? 'Invitation revoked'
                          : 'Invitation expired'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-amber-800">
                    {invite.status === 'accepted'
                      ? 'This invite has already been used. Sign in from the homepage to access your workspace.'
                      : 'Ask your agency Owner / Admin to send a fresh workspace invitation from Settings.'}
                  </p>
                  <button
                    type="button"
                    onClick={onGoToWebsite}
                    className="mt-4 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Go to Homepage
                  </button>
                </div>
              ) : isSignedInWithMatchingEmail ? (
                <div className="space-y-4">
                  <p className="text-xs text-slate-600">
                    Signed in as <span className="font-semibold text-slate-900">{sessionEmail}</span>. Accept below to join {invite.organization_name}.
                  </p>
                  {error && (
                    <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleJoinWhileSignedIn}
                    className="flex w-full items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    <span>{submitting ? 'Joining workspace...' : `Join ${invite.organization_name}`}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              ) : isSignedInWithDifferentEmail ? (
                <div className="space-y-4">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    You are currently signed in as <span className="font-semibold">{sessionEmail}</span>, but this invite is restricted to <span className="font-semibold">{invite.email}</span>.
                  </div>
                  {error && (
                    <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSwitchAccount}
                    className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <LogOut className="h-4 w-4 text-slate-500" />
                    <span>{submitting ? 'Signing out...' : 'Sign out & switch account'}</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleAuthAndJoin} className="space-y-4">
                  <div className="flex rounded-md border border-slate-200 bg-[#f7f9fd] p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('signup');
                        setError('');
                      }}
                      className={`flex-1 rounded py-2 transition-colors ${
                        authMode === 'signup'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Create new account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('signin');
                        setError('');
                      }}
                      className={`flex-1 rounded py-2 transition-colors ${
                        authMode === 'signin'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      I already have an account
                    </button>
                  </div>

                  {authMode === 'signup' && (
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Your full name
                      </label>
                      <input
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Morgan"
                        className="w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Invited work email
                    </label>
                    <input
                      type="email"
                      value={invite.email}
                      disabled
                      className="w-full rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-600"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Password
                    </label>
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                    />
                  </div>

                  {error && (
                    <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                      {error}
                    </p>
                  )}

                  {notice && (
                    <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
                      {notice}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-md bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                  >
                    {submitting
                      ? 'Activating seat...'
                      : authMode === 'signup'
                        ? `Create account & join ${invite.organization_name}`
                        : `Sign in & join ${invite.organization_name}`}
                  </button>
                </form>
              )}

              <p className="border-t border-slate-100 pt-4 text-[11px] text-slate-500">
                Invitation expires{' '}
                {new Date(invite.expires_at).toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })}
                .
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
