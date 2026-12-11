'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '@/context/AuthContext';
import { UserRole } from '@/types/database';
import { Mail, Lock, Eye, EyeOff, User as UserIcon } from 'lucide-react';
import { GoogleButton, AuthField } from './AuthControls';
import { toast } from 'sonner';

const RESEND_COOLDOWN_KEY = 'ai_interview_resend_cooldown_expiry';
const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export default function SignUpForm({ role, onSwitch }: { role: UserRole; onSwitch: () => void }) {
  const { signup, resendVerification, loginWithGoogle } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const [requiresVerification, setRequiresVerification] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [isResending, setIsResending] = useState(false);
  const [rateLimitNotice, setRateLimitNotice] = useState<string | null>(null);
  const resendingRef = useRef(false);

  const submittingRef = useRef<boolean>(false);
  const googleLoadingRef = useRef<boolean>(false);
  const handledUrlErrorRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined' || handledUrlErrorRef.current) return;
    const urlParams = new URLSearchParams(window.location.search);
    const errorParam = urlParams.get('error');
    if (errorParam) {
      handledUrlErrorRef.current = true;
      toast.error(errorParam);
      urlParams.delete('error');
      const remainingQuery = urlParams.toString();
      const cleanUrl = remainingQuery
        ? `${window.location.pathname}?${remainingQuery}`
        : window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  useEffect(() => {
    if (!isGoogleLoading || typeof window === 'undefined') return;
    const resetGoogle = () => {
      setIsGoogleLoading(false);
      googleLoadingRef.current = false;
    };
    const timer = window.setTimeout(resetGoogle, 8000);
    window.addEventListener('pageshow', resetGoogle);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', resetGoogle);
    };
  }, [isGoogleLoading]);

  const handleGoogleSignup = async () => {
    if (googleLoadingRef.current || isGoogleLoading || isSubmitting) return;
    googleLoadingRef.current = true;
    setIsGoogleLoading(true);
    try {
      const res = await loginWithGoogle(role);
      if (!res || !res.success) {
        if (res?.error) setRateLimitNotice(res.error);
        setIsGoogleLoading(false);
        googleLoadingRef.current = false;
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to initiate Google sign up');
      setIsGoogleLoading(false);
      googleLoadingRef.current = false;
    }
  };

  useEffect(() => {
    const savedExpiry = sessionStorage.getItem(RESEND_COOLDOWN_KEY);
    if (savedExpiry) {
      const remaining = Math.max(0, Math.ceil((parseInt(savedExpiry, 10) - Date.now()) / 1000));
      if (remaining > 0) {
        setCooldown(remaining);
      } else {
        sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
      }
    }
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const startCooldown = useCallback((seconds: number = 60) => {
    setCooldown(seconds);
    const expiry = Date.now() + seconds * 1000;
    sessionStorage.setItem(RESEND_COOLDOWN_KEY, expiry.toString());
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting || isGoogleLoading) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Please enter your full name.');
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
      toast.error('Please enter a valid email address (e.g. name@example.com).');
      return;
    }

    if (!password || password.length < 6) {
      toast.error('Password must be at least 6 characters long.');
      return;
    }


    submittingRef.current = true;
    setIsSubmitting(true);
    setRateLimitNotice(null);

    try {
      const result = await signup(normalizedEmail, password, role, trimmedName);

      if (result.requiresEmailConfirmation) {
        setRequiresVerification(true);
        setVerificationEmail(normalizedEmail);
        startCooldown(60);
      } else if (!result.success) {
        setRateLimitNotice(
          result.error ||
            'Could not create your account. Please try again.'
        );
      }
    } finally {
      setIsSubmitting(false);
      submittingRef.current = false;
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || resendingRef.current || !verificationEmail) return;
    resendingRef.current = true;

    setIsResending(true);
    setRateLimitNotice(null);

    try {
      const res = await resendVerification(verificationEmail);
      if (res.success) {
        startCooldown(60);
      } else if (res.isRateLimited) {
        setRateLimitNotice(res.error || 'Rate limit reached. Please wait before requesting another email.');
        startCooldown(120);
      }
    } finally {
      resendingRef.current = false;
      setIsResending(false);
    }
  };

  const busy = isSubmitting || isGoogleLoading;

  if (requiresVerification) {
    return (
      <>
        <h2 id="auth-card-heading">Verify Your Email</h2>
        <p className="auth-subtitle">We sent a verification link to <strong>{verificationEmail}</strong>.</p>
        {rateLimitNotice && <p role="alert" className="auth-error">{rateLimitNotice}</p>}
        <div className="auth-fields">
          <button className="auth-primary" type="button" onClick={onSwitch}>Proceed to Sign In</button>
          <button className="auth-secondary" type="button" onClick={handleResend} disabled={cooldown > 0 || isResending}>
            {isResending ? 'Resending…' : cooldown > 0 ? `Resend email in ${cooldown}s` : 'Resend verification email'}
          </button>
          <button className="auth-link" type="button" onClick={() => { setRequiresVerification(false); setRateLimitNotice(null); }}>Use a different email address</button>
        </div>
      </>
    );
  }

  return (
    <>
      <h2 id="auth-card-heading">Create an Account <span aria-hidden="true">✨</span></h2>
      <p className="auth-subtitle">Sign up to start your interview journey.</p>
      {rateLimitNotice && <p role="alert" className="auth-error">{rateLimitNotice}</p>}
      <form className="auth-fields" onSubmit={handleSubmit}>
        <AuthField id="signup-name" label="Full Name" icon={UserIcon} required autoComplete="name"
          placeholder="Enter your full name" value={name} disabled={busy} onChange={event => setName(event.target.value)} />
        <AuthField id="signup-email" label="Email Address" icon={Mail} required type="email" autoComplete="email"
          placeholder="Enter your email" value={email} disabled={busy} onChange={event => setEmail(event.target.value)} />
        <AuthField id="signup-password" label="Password" icon={Lock} required minLength={6}
          type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder="Create a password"
          value={password} disabled={busy} onChange={event => setPassword(event.target.value)}>
          <button type="button" className="auth-eye" aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword} onClick={() => setShowPassword(previous => !previous)}>
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </AuthField>
        <button className="auth-primary" type="submit" disabled={busy} aria-busy={isSubmitting}>
          {isSubmitting ? 'Creating Account…' : 'Sign Up'}
        </button>
      </form>
      <GoogleButton onClick={handleGoogleSignup} busy={isGoogleLoading} disabled={busy} />
      <p className="auth-switch">Already have an account? <button className="auth-link" type="button" onClick={onSwitch} disabled={busy}>Sign In</button></p>
    </>
  );
}
