'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { UserRole } from '@/types/database';
import { getSafePostLoginRedirect, evaluateRouteAccess } from '@/services/routePolicy';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { GoogleButton, AuthField } from './AuthControls';
import { toast } from 'sonner';

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export default function SignInForm({ role, onSwitch }: { role: UserRole; onSwitch: () => void }) {
  const router = useRouter();
  const { user, isLoading, authError, clearAuthError, login, loginWithGoogle, resetPassword } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef<boolean>(false);
  const googleLoadingRef = useRef<boolean>(false);
  const resettingRef = useRef<boolean>(false);
  const handledUrlErrorRef = useRef<boolean>(false);

  // Redirect already-authenticated users to their verified dashboard
  useEffect(() => {
    if (!isLoading && user) {
      let destination = user.role === 'candidate' ? '/candidate' : '/recruiter';
      if (typeof window !== 'undefined') {
        const requestedRedirect = new URLSearchParams(window.location.search).get('redirect');
        const safeRedirect = getSafePostLoginRedirect(requestedRedirect);
        if (safeRedirect) {
          const access = evaluateRouteAccess({
            pathname: safeRedirect,
            isAuthenticated: true,
            role: user.role,
          });
          if (access.action === 'allow') {
            destination = safeRedirect;
          }
        }
      }
      router.replace(destination);
    }
  }, [user, isLoading, router]);

  // Surface any errors returned from OAuth or recovery callback redirect
  useEffect(() => {
    if (typeof window === 'undefined' || handledUrlErrorRef.current) return;
    const urlParams = new URLSearchParams(window.location.search);
    const errorParam = urlParams.get('error');
    if (errorParam) {
      handledUrlErrorRef.current = true;
      setFormError(errorParam);
      toast.error(errorParam);
      urlParams.delete('error');
      const remainingQuery = urlParams.toString();
      const cleanUrl = remainingQuery
        ? `${window.location.pathname}?${remainingQuery}`
        : window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  // Sync auth context errors into visible inline feedback
  useEffect(() => {
    if (authError) {
      setFormError(authError);
    }
  }, [authError]);

  // Restore Google loading button if user returns via bfcache or navigation is cancelled
  useEffect(() => {
    if (!isGoogleLoading || typeof window === 'undefined') return;
    const resetGoogle = () => {
      setIsGoogleLoading(false);
      googleLoadingRef.current = false;
    };
    const fallbackTimer = window.setTimeout(resetGoogle, 8000);
    window.addEventListener('pageshow', resetGoogle);
    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('pageshow', resetGoogle);
    };
  }, [isGoogleLoading]);

  const anyBusy = isSubmitting || isGoogleLoading || isResettingPassword;

  const handleGoogleLogin = async () => {
    if (googleLoadingRef.current || anyBusy) return;
    googleLoadingRef.current = true;
    setIsGoogleLoading(true);
    setFormError(null);
    setFormSuccess(null);
    setEmailError(null);
    setPasswordError(null);
    clearAuthError();

    try {
      const res = await loginWithGoogle(role);
      if (!res || !res.success) {
        if (res?.error) {
          setFormError(res.error);
        }
        setIsGoogleLoading(false);
        googleLoadingRef.current = false;
      }
      // On success, browser is navigating to Google OAuth; keep spinner active until navigation or fallback reset
    } catch (err: any) {
      const msg = err?.message || 'Failed to initiate Google sign in';
      setFormError(msg);
      toast.error(msg);
      setIsGoogleLoading(false);
      googleLoadingRef.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || anyBusy) return;

    setFormError(null);
    setFormSuccess(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    let hasValidationError = false;

    if (!trimmedEmail) {
      setEmailError('Please enter your email address.');
      hasValidationError = true;
    } else if (!EMAIL_REGEX.test(trimmedEmail.toLowerCase())) {
      setEmailError('Please enter a valid email address (e.g. name@example.com).');
      hasValidationError = true;
    } else {
      setEmailError(null);
    }

    if (!password) {
      setPasswordError('Please enter your password.');
      hasValidationError = true;
    } else {
      setPasswordError(null);
    }

    if (hasValidationError) {
      if (!trimmedEmail || !EMAIL_REGEX.test(trimmedEmail.toLowerCase())) {
        emailInputRef.current?.focus();
      }
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await login(trimmedEmail, password, role);
    } finally {
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  };

  const handleForgotPassword = async () => {
    if (resettingRef.current || anyBusy) return;

    setFormError(null);
    setFormSuccess(null);
    setPasswordError(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      const msg = 'Enter your email address above to receive a password reset link.';
      setEmailError(msg);
      toast.error(msg);
      emailInputRef.current?.focus();
      return;
    }

    if (!EMAIL_REGEX.test(trimmedEmail.toLowerCase())) {
      const msg = 'Please enter a valid email address (e.g. name@example.com).';
      setEmailError(msg);
      toast.error(msg);
      emailInputRef.current?.focus();
      return;
    }

    setEmailError(null);
    resettingRef.current = true;
    setIsResettingPassword(true);
    try {
      const res = await resetPassword(trimmedEmail);
      if (res.success) {
        setFormSuccess(
          'If an account exists for this email, a password reset link has been sent. Please check your inbox.'
        );
      } else if (res.error) {
        setFormError(res.error);
      }
    } finally {
      setIsResettingPassword(false);
      resettingRef.current = false;
    }
  };

  return (
    <>
      <h2 id="auth-card-heading">Welcome Back <span aria-hidden="true">👋</span></h2>
      <p className="auth-subtitle">Sign in to continue your interview journey.</p>
      {formError && <p role="alert" className="auth-error">{formError}</p>}
      {formSuccess && <p role="status" className="auth-success">{formSuccess}</p>}
      <form className="auth-fields" onSubmit={handleSubmit} noValidate>
        <AuthField id="login-email" label="Email Address" icon={Mail} error={emailError} inputRef={emailInputRef}
          type="email" autoComplete="email" placeholder="Enter your email" value={email} disabled={anyBusy}
          onChange={event => { setEmail(event.target.value); setEmailError(null); setFormError(null); clearAuthError(); }} />
        <AuthField id="login-password" label="Password" icon={Lock} error={passwordError}
          type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password"
          value={password} disabled={anyBusy}
          onChange={event => { setPassword(event.target.value); setPasswordError(null); setFormError(null); clearAuthError(); }}>
          <button type="button" className="auth-eye" aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword} onClick={() => setShowPassword(previous => !previous)}>
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </AuthField>
        <button type="button" className="auth-link auth-forgot" onClick={handleForgotPassword} disabled={anyBusy}>
          {isResettingPassword ? 'Sending reset link…' : 'Forgot Password?'}
        </button>
        <button className="auth-primary" type="submit" disabled={anyBusy} aria-busy={isSubmitting}>
          {isSubmitting ? 'Signing In…' : 'Sign In'}
        </button>
      </form>
      <GoogleButton onClick={handleGoogleLogin} busy={isGoogleLoading} disabled={anyBusy} />
      <p className="auth-switch">Don&apos;t have an account? <button className="auth-link" type="button" onClick={onSwitch} disabled={anyBusy}>Sign Up</button></p>
    </>
  );
}
