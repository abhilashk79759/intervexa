'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Lock, Eye, EyeOff, ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { supabase, isSupabaseConfigured } from '@/services/supabaseClient';
import { AmbientParticles } from '@/components/ui/Robot3D';
import AuthShowcasePanel from '@/components/auth/AuthShowcasePanel';
import { PROJECT_DISPLAY_NAME } from '@/config/appConfig';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [hasValidSession, setHasValidSession] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let active = true;

    const verifyRecoverySession = async () => {
      if (!isSupabaseConfigured() || !supabase) {
        if (active) {
          setHasValidSession(false);
          setErrorMsg('Authentication service is not configured.');
          setIsCheckingSession(false);
        }
        return;
      }

      try {
        const { data: sessionData } = await supabase.auth.getSession();
        if (!sessionData?.session) {
          if (active) {
            setHasValidSession(false);
            setIsCheckingSession(false);
          }
          return;
        }
        const { data: userData, error } = await supabase.auth.getUser();
        if (active) {
          setHasValidSession(Boolean(!error && userData?.user));
          setIsCheckingSession(false);
        }
      } catch {
        if (active) {
          setHasValidSession(false);
          setIsCheckingSession(false);
        }
      }
    };

    verifyRecoverySession();

    const { data: listener } =
      isSupabaseConfigured() && supabase
        ? supabase.auth.onAuthStateChange((event, session) => {
            if (!active) return;
            if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && session)) {
              setHasValidSession(true);
              setIsCheckingSession(false);
            }
          })
        : { data: { subscription: undefined } };

    return () => {
      active = false;
      listener?.subscription?.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;

    setErrorMsg(null);

    if (!password || password.length < 6) {
      const msg = 'New password must be at least 6 characters long.';
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    if (password !== confirmPassword) {
      const msg = 'Passwords do not match. Please verify both fields.';
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    if (!isSupabaseConfigured() || !supabase) {
      const msg = 'Authentication service is not configured.';
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        const msg = error.message || 'Unable to update password. Your reset link may have expired.';
        setErrorMsg(msg);
        toast.error(msg);
        return;
      }

      await supabase.auth.signOut().catch(() => null);
      setIsComplete(true);
      toast.success('Password updated successfully! Please sign in with your new password.');
      setTimeout(() => {
        router.replace('/login');
      }, 1200);
    } catch (err: any) {
      const msg = err?.message || 'Network error while updating password. Please try again.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  };

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center p-4 sm:p-8 lg:p-12 overflow-x-hidden bg-[#070614]">
      <AmbientParticles />

      <div className="relative z-10 w-full max-w-6xl glass-panel rounded-3xl p-6 sm:p-10 lg:p-12 flex flex-col lg:flex-row items-center gap-10 lg:gap-12">
        <AuthShowcasePanel />

        <section className="w-full lg:w-[46%]">
          <div className="glass-panel rounded-2xl p-6 sm:p-8 border border-violet-400/35">
            {isCheckingSession ? (
              <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
                <span className="h-7 w-7 animate-spin rounded-full border-2 border-violet-400 border-t-transparent" />
                <p className="text-xs text-slate-300">Verifying password recovery session...</p>
              </div>
            ) : isComplete ? (
              <div className="text-center space-y-4 py-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="text-2xl font-bold text-white">Password Updated</h2>
                <p className="text-xs text-slate-300">
                  Your password has been updated. Redirecting you to Sign In...
                </p>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl btn-violet-glow py-2.5 px-4 text-sm font-semibold text-white"
                >
                  Continue to Sign In
                </Link>
              </div>
            ) : !hasValidSession ? (
              <div className="text-center space-y-4 py-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300 border border-amber-400/35">
                  <AlertCircle className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold text-white">Reset Link Expired or Missing</h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {errorMsg ||
                    'Please return to the Sign In page, enter your email address, and click "Forgot password?" to receive a fresh recovery link.'}
                </p>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl btn-violet-glow py-2.5 px-4 text-sm font-semibold text-white"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back to Sign In</span>
                </Link>
              </div>
            ) : (
              <>
                <div className="text-center mb-5">
                  <h2 className="text-2xl font-bold tracking-tight text-white">Reset Password</h2>
                  <p className="mt-1 text-xs text-slate-300">
                    Choose a new password for {PROJECT_DISPLAY_NAME}
                  </p>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-400/35 flex items-start gap-2 text-xs text-rose-200"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                  <div className="relative">
                    <label htmlFor="reset-password" className="sr-only">
                      New password
                    </label>
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <input
                      id="reset-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      disabled={isSubmitting}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="New password (min. 6 characters)"
                      className="w-full rounded-xl border border-violet-400/25 bg-[#0c0a1d]/90 py-2.5 pl-10 pr-11 text-sm text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30 disabled:opacity-70 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="absolute inset-y-0 right-0 flex items-center justify-center px-3.5 text-slate-400 hover:text-white focus:outline-none focus-visible:text-white transition-colors cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <div className="relative">
                    <label htmlFor="reset-confirm-password" className="sr-only">
                      Confirm new password
                    </label>
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <input
                      id="reset-confirm-password"
                      name="confirmPassword"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      disabled={isSubmitting}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="Confirm new password"
                      className="w-full rounded-xl border border-violet-400/25 bg-[#0c0a1d]/90 py-2.5 pl-10 pr-11 text-sm text-white placeholder:text-slate-400 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/30 disabled:opacity-70 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      aria-pressed={showConfirmPassword}
                      className="absolute inset-y-0 right-0 flex items-center justify-center px-3.5 text-slate-400 hover:text-white focus:outline-none focus-visible:text-white transition-colors cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    aria-busy={isSubmitting}
                    className="w-full flex items-center justify-center gap-2 rounded-xl btn-violet-glow py-2.5 px-4 text-sm font-semibold text-white active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                        <span>Updating Password...</span>
                      </>
                    ) : (
                      <span>Update Password</span>
                    )}
                  </button>
                </form>

                <p className="mt-5 text-center text-xs text-slate-300">
                  Remembered your password?{' '}
                  <Link
                    href="/login"
                    className="font-semibold text-violet-300 hover:text-violet-200 underline transition-colors"
                  >
                    Back to Sign In
                  </Link>
                </p>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
