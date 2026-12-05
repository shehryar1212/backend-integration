
import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

type AuthMode = 'signup' | 'signin' | 'forgot' | 'reset';

interface AuthPageProps {
  initialMode: AuthMode;
  onBack: () => void;
  onAuthenticated: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  initialMode,
  onBack,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [agency, setAgency] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setMode('reset');
        setError('');
        setMessage('Enter your new password below.');
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const ensureOrganization = async () => {
    const { data: userData, error: userError } =
      await supabase.auth.getUser();

    if (userError) throw userError;
    if (!userData.user) throw new Error('Please sign in again.');

    const { data: memberships, error: membershipError } = await supabase
      .from('memberships')
      .select('organization_id')
      .eq('user_id', userData.user.id)
      .limit(1);

    if (membershipError) throw membershipError;

    if (!memberships || memberships.length === 0) {
      const agencyName =
        userData.user.user_metadata?.agency_name || 'My Agency';

      const { error: orgError } = await supabase.rpc(
        'create_organization',
        { org_name: agencyName }
      );

      if (orgError) throw orgError;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (mode === 'signup' && (!name.trim() || !agency.trim())) {
      setError('Please enter your name and agency name.');
      return;
    }

    if (mode === 'forgot') {
      if (!email.trim()) {
        setError('Please enter your email address.');
        return;
      }
    } else if (password.length < 8) {
      setError('Your password must contain at least 8 characters.');
      return;
    }

    setLoading(true);

    try {
      if (mode === 'forgot') {
        const { error: resetError } =
          await supabase.auth.resetPasswordForEmail(email.trim(), {
            redirectTo: `${window.location.origin}/reset-password`,
          });

        if (resetError) throw resetError;

        setMessage(
          'Password reset email sent. Open the link in your email to choose a new password.'
        );
      } else if (mode === 'reset') {
        const { error: updateError } =
          await supabase.auth.updateUser({ password });

        if (updateError) throw updateError;

        await ensureOrganization();
        onAuthenticated();
      } else if (mode === 'signup') {
        const { data, error: signUpError } =
          await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              data: {
                full_name: name.trim(),
                agency_name: agency.trim(),
              },
            },
          });

        if (signUpError) throw signUpError;

        if (data.session) {
          await ensureOrganization();
          onAuthenticated();
        } else {
          setMessage(
            'Account created. Please confirm your email, then return here to sign in.'
          );
        }
      } else {
        const { error: signInError } =
          await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });

        if (signInError) throw signInError;

        await ensureOrganization();
        onAuthenticated();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Something went wrong. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const heading = {
    signup: 'Create your agency account',
    signin: 'Welcome back',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
  }[mode];

  const description = {
    signup: 'Set up your account to manage creator content rights.',
    signin: 'Sign in to continue to your agency account.',
    forgot: 'Enter your account email and we will send you a reset link.',
    reset: 'Enter a new password for your account.',
  }[mode];

  return (
    <main className="crm-auth-page min-h-screen bg-slate-50 px-5 py-12 flex items-center justify-center">
      <div className="crm-auth-panel w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-sm">
        <button
          type="button"
          onClick={onBack}
          className="mb-8 text-sm text-slate-500 hover:text-slate-900"
        >
          ← Back to website
        </button>

        <p className="crm-auth-brand text-sm font-semibold text-indigo-600">
          Creator Rights Manager
        </p>

        <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
          {heading}
        </h1>

        <p className="mt-2 text-sm text-slate-500">{description}</p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          {mode === 'signup' && (
            <>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Your name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-indigo-600"
                  placeholder="Your name"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Agency name
                </label>
                <input
                  required
                  value={agency}
                  onChange={(e) => setAgency(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-indigo-600"
                  placeholder="Your agency"
                />
              </div>
            </>
          )}

          {mode !== 'reset' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">
                Work email
              </label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-indigo-600"
                placeholder="you@agency.com"
              />
            </div>
          )}

          {mode !== 'forgot' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">
                {mode === 'reset' ? 'New password' : 'Password'}
              </label>
              <input
                required
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-indigo-600"
                placeholder="At least 8 characters"
              />
            </div>
          )}

          {error && (
            <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">
              {error}
            </p>
          )}

          {message && (
            <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {loading
              ? 'Please wait...'
              : mode === 'signup'
                ? 'Create account'
                : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : 'Update password'}
          </button>
        </form>

        {mode === 'signin' && (
          <button
            type="button"
            onClick={() => {
              setMode('forgot');
              setError('');
              setMessage('');
            }}
            className="mt-4 w-full text-center text-sm font-medium text-indigo-600 hover:text-indigo-700"
          >
            Forgot password?
          </button>
        )}

        {(mode === 'signup' || mode === 'signin') && (
          <p className="mt-6 text-center text-sm text-slate-600">
            {mode === 'signup'
              ? 'Already have an account?'
              : "Don't have an account?"}{' '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signup' ? 'signin' : 'signup');
                setError('');
                setMessage('');
              }}
              className="font-semibold text-indigo-600 hover:text-indigo-700"
            >
              {mode === 'signup' ? 'Sign in' : 'Create account'}
            </button>
          </p>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError('');
              setMessage('');
            }}
            className="mt-6 w-full text-center text-sm font-semibold text-indigo-600"
          >
            Back to sign in
          </button>
        )}
      </div>
    </main>
  );
};
