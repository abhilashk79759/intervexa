'use client';

import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '@/services/supabaseClient';
import { getClientAuthHeaders } from '@/services/authClient';
import { getSafePostLoginRedirect, isPublicRoute, evaluateRouteAccess } from '@/services/routePolicy';
import {
  isSupabaseAuthCookieName,
  parseBrowserCookies,
  serializeBrowserCookie,
} from '@/services/sessionCookies';
import { UserProfile, UserRole } from '@/types/database';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

function isNetworkFailureError(err: any): boolean {
  if (!err) return false;
  const name = String(err.name || '');
  const msg = String(err.message || err || '').toLowerCase();
  return (
    name === 'AuthRetryableFetchError' ||
    name === 'AbortError' ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused')
  );
}

export interface SignupResult {
  success: boolean;
  requiresEmailConfirmation?: boolean;
  error?: string;
  isRateLimited?: boolean;
  email?: string;
}

export interface ResendResult {
  success: boolean;
  error?: string;
  isRateLimited?: boolean;
}

interface AuthContextType {
  user: UserProfile | null;
  isLoading: boolean;
  sessionCheckUnavailable: boolean;
  retrySessionCheck: () => Promise<void>;
  authError: string | null;
  clearAuthError: () => void;
  login: (email: string, password?: string, preferredRole?: UserRole) => Promise<boolean>;
  signup: (email: string, password?: string, role?: UserRole, name?: string) => Promise<SignupResult>;
  resendVerification: (email: string) => Promise<ResendResult>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  loginWithGoogle: (preferredRole?: UserRole) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshCredits: () => Promise<void>;
  updateUserCredits: (newAmount: number) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const LEGACY_LOCAL_STORAGE_KEY = 'ai_interview_user_session';
const LOGOUT_BROADCAST_KEY = 'ii_logout_signal';

function clearClientAuthStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && /^sb-[a-z0-9_-]+-(auth-token|code-verifier)/i.test(key)) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function clearBrowserAuthCookies(options?: { preserveOAuthFlow?: boolean }): void {
  if (typeof document === 'undefined') return;
  try {
    const cookies = parseBrowserCookies(document.cookie);
    cookies.forEach(({ name }) => {
      if (!isSupabaseAuthCookieName(name)) return;
      if (options?.preserveOAuthFlow && /(code-verifier|-flow-)/i.test(name)) {
        return;
      }
      document.cookie = serializeBrowserCookie(name, '', {
        path: '/',
        sameSite: 'lax',
        maxAge: 0,
      });
    });
  } catch {
    // Ignore cookie errors
  }
}

interface LoadProfileResult {
  user: UserProfile | null;
  reason?: 'not_found' | 'unauthorized' | 'network';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [sessionCheckUnavailable, setSessionCheckUnavailable] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const router = useRouter();
  const signupLockRef = useRef<boolean>(false);
  const activeAuthFlowRef = useRef<boolean>(false);
  const authReadGeneration = useRef(0);
  const verifiedAuthId = useRef<string | null>(null);

  const setVerifiedProfile = useCallback((profile: UserProfile | null, authId?: string) => {
    verifiedAuthId.current = profile && authId ? authId : null;
    setSessionCheckUnavailable(false);
    setUser(profile);
  }, []);

  const applyProfileCheck = useCallback(({ user: profile, reason }: LoadProfileResult, authId: string) => {
    if (reason === 'network') {
      if (verifiedAuthId.current !== authId) setVerifiedProfile(null);
      setSessionCheckUnavailable(true);
      return;
    }
    setVerifiedProfile(profile, authId);
  }, [setVerifiedProfile]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  // Load user profile from Supabase (authenticated)
  const loadProfile = async (
    email: string,
    authId?: string,
    accessToken?: string
  ): Promise<LoadProfileResult> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;

    try {
      const headers = accessToken ? { Authorization: 'Bearer ' + accessToken } : await getClientAuthHeaders();
      const url = `/api/auth/profile?email=${encodeURIComponent(email)}${authId ? `&id=${encodeURIComponent(authId)}` : ''}`;
      const res = await fetch(url, {
        headers,
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.user) {
          return { user: data.user };
        }
        return { user: null, reason: 'not_found' };
      }
      if (res.status === 401) {
        return { user: null, reason: 'unauthorized' };
      }
      if (res.status === 403 || res.status === 404) {
        return { user: null, reason: 'not_found' };
      }
      return { user: null, reason: 'network' };
    } catch (err) {
      console.warn('Could not fetch remote profile', err);
      return { user: null, reason: 'network' };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  const verifyAndHydrateSession = useCallback(async () => {
    if (activeAuthFlowRef.current) return;
    const generation = ++authReadGeneration.current;
    const isCurrent = () => generation === authReadGeneration.current && !activeAuthFlowRef.current;
    clearClientAuthStorage();
    if (!isSupabaseConfigured() || !supabase) {
      setVerifiedProfile(null);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Use the local session only to obtain the bearer token. The profile API
      // verifies it with Supabase Auth before returning the authoritative role.
      const { data, error } = await Promise.race([
        supabase.auth.getSession(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Session check timed out')), 8000);
        }),
      ]);
      clearTimeout(timer);
      if (!isCurrent()) return;
      if (error && isNetworkFailureError(error)) throw error;
      const session = data?.session;
      if (!session?.user?.email) {
        setVerifiedProfile(null);
        clearBrowserAuthCookies({ preserveOAuthFlow: true });
        return;
      }

      if (verifiedAuthId.current && verifiedAuthId.current !== session.user.id) setVerifiedProfile(null);
      const profile = await loadProfile(session.user.email, session.user.id, session.access_token);
      if (!isCurrent()) return;
      applyProfileCheck(profile, session.user.id);
      if (profile.reason === 'unauthorized') {
        clearBrowserAuthCookies({ preserveOAuthFlow: true });
        await supabase.auth.signOut().catch(() => null);
      }
    } catch (err) {
      if (!isCurrent()) return;
      console.error('Supabase auth verification error:', err);
      setSessionCheckUnavailable(true);
    } finally {
      clearTimeout(timer);
    }
  }, [applyProfileCheck, setVerifiedProfile]);

  const retrySessionCheck = useCallback(async () => {
    setIsLoading(true);
    try {
      await verifyAndHydrateSession();
    } finally {
      setIsLoading(false);
    }
  }, [verifyAndHydrateSession]);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | undefined;
    let authEventTimer: ReturnType<typeof setTimeout> | undefined;

    const initializeAuth = async () => {
      setIsLoading(true);
      try {
        await verifyAndHydrateSession();

        if (active && isSupabaseConfigured() && supabase) {
          const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'INITIAL_SESSION') return;
            clearTimeout(authEventTimer);

            if (event === 'SIGNED_OUT' || !session?.user?.email) {
              authReadGeneration.current++;
              setVerifiedProfile(null);
              clearClientAuthStorage();
              return;
            }
            if (activeAuthFlowRef.current) return;

            const generation = ++authReadGeneration.current;
            const { email, id } = session.user;
            if (verifiedAuthId.current && verifiedAuthId.current !== id) setVerifiedProfile(null);
            // Leave the Supabase auth callback before starting any work that
            // could depend on the session lock or another auth event.
            authEventTimer = setTimeout(() => {
              void loadProfile(email, id, session.access_token).then(profile => {
                if (active && generation === authReadGeneration.current && !activeAuthFlowRef.current) {
                  applyProfileCheck(profile, id);
                }
              });
            }, 0);
          });
          subscription = authListener?.subscription;
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    initializeAuth();

    // Prevent bfcache Back-button restoration after logout & sync logout across tabs
    const handlePageShow = async (event: PageTransitionEvent) => {
      if (event.persisted) {
        await verifyAndHydrateSession();
        if (typeof window !== 'undefined' && !isPublicRoute(window.location.pathname)) {
          const { data } = (await supabase?.auth.getUser()) || { data: { user: null } };
          if (!data?.user) {
            setVerifiedProfile(null);
            window.location.replace('/login');
          }
        }
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === LOGOUT_BROADCAST_KEY) {
        authReadGeneration.current++;
        setVerifiedProfile(null);
        clearClientAuthStorage();
        if (typeof window !== 'undefined' && !isPublicRoute(window.location.pathname)) {
          window.location.replace('/login');
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', handlePageShow);
      window.addEventListener('storage', handleStorage);
    }

    return () => {
      active = false;
      clearTimeout(authEventTimer);
      subscription?.unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('pageshow', handlePageShow);
        window.removeEventListener('storage', handleStorage);
      }
    };
  }, [applyProfileCheck, setVerifiedProfile, verifyAndHydrateSession]);

  const login = async (email: string, password?: string, preferredRole: UserRole = 'recruiter'): Promise<boolean> => {
    setAuthError(null);
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
      const msg = !normalizedEmail
        ? 'Please enter your email address.'
        : 'Please enter a valid email address (e.g. name@example.com).';
      setAuthError(msg);
      toast.error(msg);
      return false;
    }

    if (!password) {
      const msg = 'Please enter your password.';
      setAuthError(msg);
      toast.error(msg);
      return false;
    }

    if (!isSupabaseConfigured() || !supabase) {
      const msg = 'Authentication service is not configured.';
      setAuthError(msg);
      toast.error(msg);
      return false;
    }

    authReadGeneration.current++;
    activeAuthFlowRef.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) {
        let msg = 'Invalid email or password.';
        const isUnconfirmed =
          error.message?.toLowerCase().includes('email not confirmed') ||
          (error as any).code === 'email_not_confirmed';

        if (isUnconfirmed) {
          msg = 'Email not confirmed. Please check your inbox and verify your email before signing in.';
        } else if (isNetworkFailureError(error)) {
          msg = 'Unable to reach the authentication server. Please check your internet connection and try again.';
        } else if (
          error.status === 429 ||
          (error as any).code === 'over_request_rate_limit' ||
          error.message?.toLowerCase().includes('rate limit')
        ) {
          msg = 'Too many sign-in attempts. Please wait a moment and try again.';
        } else {
          const isInvalidCredentials =
            error.message?.toLowerCase().includes('invalid login credentials') ||
            (error as any).code === 'invalid_credentials' ||
            error.status === 400;
          msg = isInvalidCredentials
            ? 'Invalid email or password. Please check your credentials and try again.'
            : (error.message || 'Invalid email or password.');
        }

        setAuthError(msg);
        toast.error(msg);
        return false;
      }

      if (data.session && data.user?.email) {
        const profileRes = await loadProfile(data.user.email, data.user.id, data.session.access_token);
        if (!profileRes.user) {
          // Do not leave a half-authenticated session cookie if profile verification failed
          await supabase.auth.signOut().catch(() => null);
          clearBrowserAuthCookies({ preserveOAuthFlow: true });

          const msg =
            profileRes.reason === 'network'
              ? 'Unable to verify your profile due to a network or server error. Please try again.'
              : 'User profile not found. Please complete registration via Sign Up.';
          setAuthError(msg);
          toast.error(msg);
          return false;
        }

        const profile = profileRes.user;
        setVerifiedProfile(profile, data.user.id);
        setAuthError(null);
        clearClientAuthStorage();

        // Always route strictly based on verified server-side role
        let destination = profile.role === 'candidate' ? '/candidate' : '/recruiter';
        if (typeof window !== 'undefined') {
          const requestedRedirect = new URLSearchParams(window.location.search).get('redirect');
          const safeRedirect = getSafePostLoginRedirect(requestedRedirect);
          if (safeRedirect) {
            const access = evaluateRouteAccess({
              pathname: safeRedirect,
              isAuthenticated: true,
              role: profile.role,
            });
            if (access.action === 'allow') {
              destination = safeRedirect;
            }
          }
        }

        if (preferredRole && profile.role !== 'admin' && profile.role !== preferredRole) {
          const roleLabel = profile.role === 'candidate' ? 'Candidate' : 'Evaluator / Mentor';
          toast.info(`Signed in with your verified ${roleLabel} account.`);
        } else {
          toast.success(`Welcome back, ${normalizedEmail}!`);
        }

        router.replace(destination);
        return true;
      }

      const fallbackMsg = 'Unable to establish an authenticated session. Please try again.';
      setAuthError(fallbackMsg);
      toast.error(fallbackMsg);
      return false;
    } catch (err: any) {
      const msg = isNetworkFailureError(err)
        ? 'Network error while signing in. Please check your internet connection and try again.'
        : (err?.message || 'Login failed. Please try again.');
      setAuthError(msg);
      toast.error(msg);
      return false;
    } finally {
      activeAuthFlowRef.current = false;
    }
  };

  const signup = async (
    email: string,
    password?: string,
    role: UserRole = 'recruiter',
    name?: string
  ): Promise<SignupResult> => {
    // Concurrency lock to prevent duplicate signup requests
    if (signupLockRef.current) {
      return { success: false, error: 'A signup request is already processing.' };
    }
    signupLockRef.current = true;
    authReadGeneration.current++;
    activeAuthFlowRef.current = true;
    setAuthError(null);
    const normalizedEmail = email.trim().toLowerCase();
    const trimmedName = name?.trim() || '';

    try {
      if (!normalizedEmail || !password) {
        const err = 'Email and password are required.';
        setAuthError(err);
        toast.error(err);
        return { success: false, error: err };
      }

      if (password.length < 6) {
        const err = 'Password must be at least 6 characters.';
        setAuthError(err);
        toast.error(err);
        return { success: false, error: err };
      }

      if (!isSupabaseConfigured() || !supabase) {
        const err = 'Authentication service is not configured.';
        setAuthError(err);
        toast.error(err);
        return { success: false, error: err };
      }

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            role,
            full_name: trimmedName,
            name: trimmedName,
          },
        },
      });

      if (error) {
        const isRateLimit =
          error.status === 429 ||
          (error as any).code === 'over_email_send_rate_limit' ||
          error.message?.toLowerCase().includes('rate limit');

        const isDuplicate =
          error.message?.toLowerCase().includes('already registered') ||
          error.message?.toLowerCase().includes('already exists') ||
          (error as any).code === 'user_already_exists';

        if (isDuplicate) {
          const errorMsg = 'An account with this email already exists. Please sign in instead.';
          setAuthError(errorMsg);
          toast.error(errorMsg);
          return { success: false, error: errorMsg };
        }

        const isEmailInvalid =
          (error as any).code === 'email_address_invalid' ||
          error.message?.toLowerCase().includes('is invalid') ||
          error.message?.toLowerCase().includes('invalid email');

        // If Supabase mailer rejected the email format (e.g. Gmail usernames under 6 characters)
        // or triggered mail rate limits, attempt server-side admin creation
        if (isEmailInvalid || isRateLimit) {
          try {
            const fallbackRes = await fetch('/api/auth/signup-fallback', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: normalizedEmail,
                password,
                role: 'candidate',
                name: trimmedName,
              }),
            });

            if (fallbackRes.ok) {
              const fallbackData = await fallbackRes.json();
              if (fallbackData.success && fallbackData.requiresEmailConfirmation) {
                toast.info('Account created! Please check your email to confirm your account before signing in.');
                return {
                  success: true,
                  requiresEmailConfirmation: true,
                  email: normalizedEmail,
                };
              }
            } else {
              const errBody = await fallbackRes.json().catch(() => null);
              if (errBody?.error?.toLowerCase().includes('already exists')) {
                const errorMsg = 'An account with this email already exists. Please sign in instead.';
                setAuthError(errorMsg);
                toast.error(errorMsg);
                return { success: false, error: errorMsg };
              }
            }
          } catch (fallbackErr) {
            console.warn('Signup fallback attempt error:', fallbackErr);
          }
        }

        if (isRateLimit) {
          const rateLimitMsg =
            'Supabase email verification rate limit exceeded. Please wait a few minutes before trying again or sign in if already registered.';
          setAuthError(rateLimitMsg);
          toast.error(rateLimitMsg);
          return { success: false, isRateLimited: true, error: rateLimitMsg };
        }

        if (isEmailInvalid) {
          let friendlyMsg = error.message;
          const emailParts = normalizedEmail.split('@');
          if (emailParts[1] === 'gmail.com' && emailParts[0].length < 6) {
            friendlyMsg = `Gmail requires email usernames to be at least 6 characters (e.g. ${emailParts[0]}12@gmail.com). Supabase Auth rejected this address.`;
          } else {
            friendlyMsg = `Email address "${normalizedEmail}" was rejected by the authentication server. Please verify the domain and formatting.`;
          }
          setAuthError(friendlyMsg);
          toast.error(friendlyMsg);
          return { success: false, error: friendlyMsg };
        }

        const msg = isNetworkFailureError(error)
          ? 'Network error while creating your account. Please check your connection and try again.'
          : error.message;
        setAuthError(msg);
        toast.error(msg);
        return { success: false, error: msg };
      }

      if (data.user?.email) {
        // Supabase returns an empty identities array if user was already registered
        if (data.user.identities && data.user.identities.length === 0) {
          const errorMsg = 'An account with this email already exists. Please sign in instead.';
          setAuthError(errorMsg);
          toast.error(errorMsg);
          return { success: false, error: errorMsg };
        }

        // If Supabase returned no session, email confirmation is required
        if (!data.session) {
          toast.info('Account created! Please check your email to confirm your account before signing in.');
          return {
            success: true,
            requiresEmailConfirmation: true,
            email: data.user.email,
          };
        }

        // Persist/fetch user record in public.users using verified Supabase session token
        let resolvedProfile: UserProfile | null = null;
        try {
          const regRes = await fetch('/api/auth/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${data.session.access_token}`,
            },
            body: JSON.stringify({ email: data.user.email }),
          });
          if (regRes.ok) {
            const regData = await regRes.json();
            if (regData?.user) {
              resolvedProfile = regData.user;
            }
          }
        } catch (regErr) {
          console.warn('Registration profile sync warning:', regErr);
        }

        const finalProfile =
          resolvedProfile || (await loadProfile(data.user.email, data.user.id, data.session?.access_token)).user;
        if (finalProfile) {
          setVerifiedProfile(finalProfile, data.user.id);
          clearClientAuthStorage();
        }
        toast.success('Account created successfully!');
        router.replace(finalProfile?.role === 'candidate' || role === 'candidate' ? '/candidate' : '/recruiter');
        return { success: true };
      }

      const genericErr = 'Sign up failed. Please try again.';
      setAuthError(genericErr);
      toast.error(genericErr);
      return { success: false, error: genericErr };
    } catch (err: any) {
      const msg = isNetworkFailureError(err)
        ? 'Network error during sign up. Please check your connection and try again.'
        : (err.message || 'Sign up failed');
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    } finally {
      signupLockRef.current = false;
      activeAuthFlowRef.current = false;
    }
  };

  const resetPassword = async (email: string): Promise<{ success: boolean; error?: string }> => {
    setAuthError(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      const msg = 'Please enter your email address to reset your password.';
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      const msg = 'Please enter a valid email address (e.g. name@example.com).';
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }

    if (!isSupabaseConfigured() || !supabase) {
      const msg = 'Authentication service is not configured.';
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }

    try {
      const origin =
        typeof window !== 'undefined'
          ? window.location.origin
          : (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000');
      const redirectTo = `${origin}/auth/callback?type=recovery`;

      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });

      if (error) {
        if (isNetworkFailureError(error)) {
          const msg = 'Network error while sending reset email. Please check your connection and try again.';
          setAuthError(msg);
          toast.error(msg);
          return { success: false, error: msg };
        }
        if (
          error.status === 429 ||
          (error as any).code === 'over_email_send_rate_limit' ||
          error.message?.toLowerCase().includes('rate limit')
        ) {
          const msg = 'Too many password reset requests. Please wait a few minutes before trying again.';
          setAuthError(msg);
          toast.error(msg);
          return { success: false, error: msg };
        }
        // Avoid exposing whether an arbitrary email belongs to a registered account
        toast.success('If an account exists for this email, a password reset link has been sent.');
        return { success: true };
      }

      toast.success('If an account exists for this email, a password reset link has been sent. Please check your inbox.');
      return { success: true };
    } catch (err: any) {
      const msg = isNetworkFailureError(err)
        ? 'Network error while sending reset email. Please check your connection and try again.'
        : (err?.message || 'Failed to send password reset email');
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }
  };

  const resendVerification = async (email: string): Promise<ResendResult> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!isSupabaseConfigured() || !supabase) {
      const msg = 'Authentication service is not configured.';
      toast.error(msg);
      return { success: false, error: msg };
    }

    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
      });

      if (error) {
        const isRateLimit =
          error.status === 429 ||
          (error as any).code === 'over_email_send_rate_limit' ||
          error.message?.toLowerCase().includes('rate limit');

        if (isRateLimit) {
          const rateLimitMsg =
            'Supabase email verification rate limit exceeded. Please wait a few minutes before requesting another verification email.';
          toast.error(rateLimitMsg);
          return { success: false, isRateLimited: true, error: rateLimitMsg };
        }

        toast.error(error.message);
        return { success: false, error: error.message };
      }

      toast.success('Verification email resent! Please check your inbox.');
      return { success: true };
    } catch (err: any) {
      const msg = err.message || 'Failed to resend verification email';
      toast.error(msg);
      return { success: false, error: msg };
    }
  };

  const loginWithGoogle = async (preferredRole: UserRole = 'recruiter'): Promise<{ success: boolean; error?: string }> => {
    setAuthError(null);
    if (!isSupabaseConfigured() || !supabase) {
      const msg = 'Authentication service is not configured. Google Sign-In is unavailable.';
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }

    try {
      const origin =
        typeof window !== 'undefined'
          ? window.location.origin
          : (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000');
      const safeRole: UserRole = preferredRole === 'candidate' ? 'candidate' : 'recruiter';
      const redirectTo = `${origin}/auth/callback?role=${safeRole}`;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });

      if (error) {
        const isNotEnabled =
          error.message?.toLowerCase().includes('not enabled') ||
          error.message?.toLowerCase().includes('unsupported provider') ||
          (error as any).code === 'validation_failed';

        if (isNotEnabled) {
          const friendlyMsg =
            'Google Sign-In is not enabled yet in your Supabase project. Please enable Google under Authentication > Providers in the Supabase Dashboard.';
          setAuthError(friendlyMsg);
          toast.error(friendlyMsg);
          return { success: false, error: friendlyMsg };
        }

        const msg = isNetworkFailureError(error)
          ? 'Network error while connecting to Google sign-in. Please check your connection and try again.'
          : (error.message || 'Failed to initiate Google authentication.');
        setAuthError(msg);
        toast.error(msg);
        return { success: false, error: msg };
      }

      if (!data?.url) {
        const msg = 'Unable to initiate Google sign-in redirect. Please verify Supabase OAuth settings and try again.';
        setAuthError(msg);
        toast.error(msg);
        return { success: false, error: msg };
      }

      return { success: true };
    } catch (err: any) {
      const msg = isNetworkFailureError(err)
        ? 'Network error while initiating Google login. Please check your connection and try again.'
        : (err?.message || 'Error initiating Google login');
      setAuthError(msg);
      toast.error(msg);
      return { success: false, error: msg };
    }
  };

  const logout = async () => {
    authReadGeneration.current++;
    if (isSupabaseConfigured() && supabase) {
      await supabase.auth.signOut().catch(() => null);
    }
    if (typeof window !== 'undefined') {
      await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' }).catch(() => null);
    }
    setVerifiedProfile(null);
    clearClientAuthStorage();
    clearBrowserAuthCookies();
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LOGOUT_BROADCAST_KEY, String(Date.now()));
        window.localStorage.removeItem(LOGOUT_BROADCAST_KEY);
      } catch {}
    }
    toast.info('Signed out');
    if (typeof window !== 'undefined') {
      window.location.replace('/login');
    } else {
      router.replace('/login');
    }
  };

  const userRef = useRef<UserProfile | null>(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const refreshCredits = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    try {
      const cleanEmail = currentUser.email.trim().toLowerCase();
      const authHeaders = await getClientAuthHeaders({
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      });
      const res = await fetch(`/api/auth/profile?email=${encodeURIComponent(cleanEmail)}&_t=${Date.now()}`, {
        cache: 'no-store',
        headers: authHeaders,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.user) {
          setUser((prev) => {
            if (!prev || prev.id !== currentUser.id || data.user.id !== prev.id) return prev;
            if (prev.credits === data.user.credits && prev.role === data.user.role && prev.email === data.user.email) {
              return prev;
            }
            return data.user;
          });
        }
      }
    } catch (err) {
      console.error('Error refreshing credits:', err);
    }
  }, []);

  const updateUserCredits = useCallback((newAmount: number) => {
    setUser((current) => !current || current.credits === newAmount ? current : { ...current, credits: newAmount });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        sessionCheckUnavailable,
        retrySessionCheck,
        authError,
        clearAuthError,
        login,
        signup,
        resendVerification,
        resetPassword,
        loginWithGoogle,
        logout,
        refreshCredits,
        updateUserCredits,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
