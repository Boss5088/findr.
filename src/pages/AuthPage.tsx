import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../components/ui/Primitives.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { parseFriendlyError } from '../lib/firebase.ts';
import { CAMPUS_OPTIONS } from '../shared/types.ts';
import type { AppView } from '../shared/types.ts';

interface AuthPageProps {
  onSuccess: () => void;
  onNavigate: (view: AppView) => void;
}

export function AuthPage({ onSuccess, onNavigate }: AuthPageProps) {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth();
  const { notify } = useToast();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [campus, setCampus] = useState<string>(CAMPUS_OPTIONS[0]);
  const [customCampus, setCustomCampus] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGoogle = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      await signInWithGoogle();
      notify('success', 'Welcome to findr.', 'Signed in with your Google account.');
      onSuccess();
    } catch (err) {
      setErrorMsg(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email address and password.');
      return;
    }

    if (mode === 'signup') {
      if (displayName.trim().length < 2) {
        setErrorMsg('Please enter your full name (at least 2 characters).');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Password must be at least 6 characters.');
        return;
      }
    }

    const selectedCampus = campus === '__custom__' ? customCampus.trim() : campus;
    if (mode === 'signup' && !selectedCampus) {
      setErrorMsg('Please select or enter your campus / community name.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
        notify('success', 'Signed in', 'Welcome back to findr.');
      } else {
        await signUpWithEmail({
          email,
          password,
          displayName: displayName.trim(),
          campus: selectedCampus,
        });
        notify(
          'success',
          'Account created',
          'Check your inbox for the verification email to unlock reporting and AI matching.',
        );
      }
      onSuccess();
    } catch (err) {
      setErrorMsg(parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAF7] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onNavigate('landing')}
            className="inline-flex items-center gap-2 text-sm font-medium text-[#5A665E] hover:text-[#303A33] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to home</span>
          </button>
          <BrandLogo size="sm" />
        </div>

        <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
          <div className="hidden lg:block lg:col-span-6 pr-6">
            <h1 className="text-3xl font-bold tracking-tight text-[#303A33]">
              Recover campus belongings with confidence<span className="text-[#65D813]">.</span>
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-[#5A665E]">
              Sign in with Google for instant verified access, or create an account with your campus email to report lost and found items, view AI matches, and coordinate safe handovers.
            </p>
            <div className="mt-8 space-y-4 border-t border-[#E3EAE4] pt-6 text-sm text-[#303A33]">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Verified campus accounts</p>
                  <p className="text-xs text-[#5A665E] mt-0.5">
                    Firestore security rules verify your identity on every report, match, and claim attempt.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-[#285943] mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Your email stays private</p>
                  <p className="text-xs text-[#5A665E] mt-0.5">
                    Personal contact info is never exposed on public Explore listings unless you consent during handover.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="mx-auto max-w-md rounded-2xl border border-[#E3EAE4] bg-white p-7 sm:p-8">
              <div className="inline-flex w-full rounded-lg border border-[#E3EAE4] bg-[#F8FAF7] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setErrorMsg('');
                  }}
                  className={`flex-1 rounded-md py-2 text-sm font-medium transition-colors ${
                    mode === 'signin' ? 'bg-white text-[#303A33] shadow-xs' : 'text-[#5A665E] hover:text-[#303A33]'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg('');
                  }}
                  className={`flex-1 rounded-md py-2 text-sm font-medium transition-colors ${
                    mode === 'signup' ? 'bg-white text-[#303A33] shadow-xs' : 'text-[#5A665E] hover:text-[#303A33]'
                  }`}
                >
                  Create account
                </button>
              </div>

              <h2 className="mt-6 text-xl font-bold text-[#303A33]">
                {mode === 'signin' ? 'Welcome back' : 'Join your campus community'}
              </h2>
              <p className="mt-1 text-xs text-[#5A665E]">
                {mode === 'signin'
                  ? 'Continue with Google (recommended) or use your email.'
                  : 'Google sign-in verifies your email automatically.'}
              </p>

              <button
                type="button"
                onClick={handleGoogle}
                disabled={busy}
                className="mt-5 flex w-full items-center justify-center gap-3 rounded-lg border border-[#CFDAD1] bg-white px-4 py-2.5 text-sm font-semibold text-[#303A33] hover:bg-[#F8FAF7] transition-colors disabled:opacity-60"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.08.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0 0 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.25 14.27A7.2 7.2 0 0 1 4.88 12c0-.79.14-1.56.37-2.27v-3.1H1.25A12 12 0 0 0 0 12c0 1.94.46 3.77 1.25 5.37l4-3.1Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.35.61 4.6 1.8l3.45-3.45C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.25 6.63l4 3.1C6.2 6.88 8.86 4.76 12 4.76Z"
                  />
                </svg>
                <span>{busy ? 'Signing in…' : 'Continue with Google'}</span>
              </button>

              <div className="my-6 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E3EAE4]" />
                <span className="text-xs text-[#5A665E]">or use email</span>
                <div className="h-px flex-1 bg-[#E3EAE4]" />
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' ? (
                  <>
                    <div>
                      <label htmlFor="auth-name" className="block text-xs font-medium text-[#303A33]">
                        Full name
                      </label>
                      <input
                        id="auth-name"
                        type="text"
                        required
                        maxLength={100}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="e.g. Jordan Patel"
                        className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33] placeholder:text-[#8E9B92] focus:border-[#285943]"
                      />
                    </div>
                    <div>
                      <label htmlFor="auth-campus" className="block text-xs font-medium text-[#303A33]">
                        Campus or community
                      </label>
                      <select
                        id="auth-campus"
                        value={campus}
                        onChange={(e) => setCampus(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3 py-2.5 text-sm text-[#303A33] focus:border-[#285943]"
                      >
                        {CAMPUS_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                        <option value="__custom__">Other campus or organisation…</option>
                      </select>
                      {campus === '__custom__' ? (
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={customCampus}
                          onChange={(e) => setCustomCampus(e.target.value)}
                          placeholder="Enter your university, airport, or office"
                          className="mt-2 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33] focus:border-[#285943]"
                        />
                      ) : null}
                    </div>
                  </>
                ) : null}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-[#303A33]">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@university.edu"
                    className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33] placeholder:text-[#8E9B92] focus:border-[#285943]"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-medium text-[#303A33]">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signin' ? 'Enter your password' : 'At least 6 characters'}
                    className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3.5 py-2.5 text-sm text-[#303A33] placeholder:text-[#8E9B92] focus:border-[#285943]"
                  />
                </div>

                {errorMsg ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-800"
                  >
                    {errorMsg}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] transition-colors disabled:opacity-60"
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {busy
                      ? 'Please wait…'
                      : mode === 'signin'
                        ? 'Sign in with email'
                        : 'Create account'}
                  </span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function OnboardingPage({ onComplete }: { onComplete: () => void }) {
  const { user, profile, saveProfile } = useAuth();
  const { notify } = useToast();
  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [campus, setCampus] = useState<string>(profile?.campus || CAMPUS_OPTIONS[0]);
  const [customCampus, setCustomCampus] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenCampus = campus === '__custom__' ? customCampus.trim() : campus;
    if (displayName.trim().length < 2 || !chosenCampus) {
      notify('error', 'Missing details', 'Please enter your name and campus/community.');
      return;
    }
    setBusy(true);
    try {
      await saveProfile({
        displayName: displayName.trim(),
        campus: chosenCampus,
        onboardingComplete: true,
      });
      notify('success', 'Profile ready', `Connected to ${chosenCampus}.`);
      onComplete();
    } catch (err) {
      notify('error', 'Could not save profile', parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAF7] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#E3EAE4] bg-white p-8">
        <BrandLogo size="sm" />
        <h1 className="mt-6 text-2xl font-bold text-[#303A33]">Finish setting up your profile</h1>
        <p className="mt-2 text-sm text-[#5A665E]">
          Tell us your name and campus so findr. can prioritise nearby matches first.
        </p>

        <form onSubmit={handleSave} className="mt-6 space-y-4">
          <div>
            <label htmlFor="onb-name" className="block text-xs font-medium text-[#303A33]">
              Your display name
            </label>
            <input
              id="onb-name"
              type="text"
              required
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Alex Rivera"
              className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33] focus:border-[#285943]"
            />
          </div>

          <div>
            <label htmlFor="onb-campus" className="block text-xs font-medium text-[#303A33]">
              Campus or community
            </label>
            <select
              id="onb-campus"
              value={campus}
              onChange={(e) => setCampus(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] bg-white px-3 py-2.5 text-sm text-[#303A33] focus:border-[#285943]"
            >
              {CAMPUS_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="__custom__">Other university, airport, or office…</option>
            </select>
            {campus === '__custom__' ? (
              <input
                type="text"
                required
                maxLength={120}
                value={customCampus}
                onChange={(e) => setCustomCampus(e.target.value)}
                placeholder="Enter community name"
                className="mt-2 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33] focus:border-[#285943]"
              />
            ) : null}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="mt-2 w-full rounded-lg bg-[#285943] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1f4634] transition-colors disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Continue to dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { user, profile, isAdmin, saveProfile } = useAuth();
  const { notify } = useToast();
  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [campus, setCampus] = useState(profile?.campus || CAMPUS_OPTIONS[0]);
  const [contactPhone, setContactPhone] = useState(profile?.contactPhone || '');
  const [busy, setBusy] = useState(false);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 2) {
      notify('error', 'Name required', 'Please enter at least 2 characters.');
      return;
    }
    setBusy(true);
    try {
      await saveProfile({
        displayName: displayName.trim(),
        campus: campus.trim(),
        contactPhone: contactPhone.trim(),
        onboardingComplete: true,
      });
      notify('success', 'Profile saved', 'Your account settings were updated.');
    } catch (err) {
      notify('error', 'Update failed', parseFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#303A33]">Account &amp; privacy</h1>
        <p className="mt-1.5 text-sm text-[#5A665E]">
          Your email and optional phone number are stored in a private profile record accessible only to you and verified campus administrators.
        </p>
      </div>

      <form onSubmit={handleUpdate} className="rounded-2xl border border-[#E3EAE4] bg-white p-6 space-y-5">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-medium text-[#303A33]">
              Display name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
            />
          </div>

          <div>
            <label htmlFor="prof-email" className="block text-xs font-medium text-[#303A33]">
              Account email (private)
            </label>
            <input
              id="prof-email"
              type="email"
              disabled
              value={user?.email || ''}
              className="mt-1.5 w-full rounded-lg border border-[#E3EAE4] bg-[#F8FAF7] px-3.5 py-2.5 text-sm text-[#5A665E]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="prof-campus" className="block text-xs font-medium text-[#303A33]">
            Campus or community
          </label>
          <input
            id="prof-campus"
            type="text"
            list="campus-datalist"
            required
            maxLength={120}
            value={campus}
            onChange={(e) => setCampus(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
          />
          <datalist id="campus-datalist">
            {CAMPUS_OPTIONS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div>
          <label htmlFor="prof-phone" className="block text-xs font-medium text-[#303A33]">
            Optional recovery phone (shared only when you explicitly consent)
          </label>
          <input
            id="prof-phone"
            type="tel"
            maxLength={40}
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            placeholder="Optional"
            className="mt-1.5 w-full rounded-lg border border-[#CFDAD1] px-3.5 py-2.5 text-sm text-[#303A33]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#EDF2EE] pt-4 text-xs text-[#5A665E]">
          <span>
            Role: <strong className="text-[#303A33]">{isAdmin ? 'Campus Admin' : 'Member'}</strong> · Email{' '}
            <strong className={user?.emailVerified ? 'text-[#285943]' : 'text-amber-800'}>
              {user?.emailVerified ? 'verified' : 'unverified'}
            </strong>
          </span>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[#285943] px-4 py-2 text-sm font-medium text-white hover:bg-[#1f4634] transition-colors disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
