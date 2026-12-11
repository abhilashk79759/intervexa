import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';

const { createServerClientMock } = vi.hoisted(() => ({
  createServerClientMock: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: createServerClientMock,
  createBrowserClient: vi.fn(),
}));

import { GET as authCallbackGET } from '../app/auth/callback/route';
import * as supabaseClientModule from '../services/supabaseClient';
import { dbService } from '../services/dbService';
import { evaluateRouteAccess } from '../services/routePolicy';

describe('Login System, OAuth Callback, Recovery & Role Security Verification', () => {
  const originalEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    createServerClientMock.mockReset();
    dbService.resetStore();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://unit-test-proj.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'unit-test-anon-key';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalEnv.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  it('1. Handles Google OAuth user cancellation cleanly', async () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
    const req = new NextRequest(
      'http://localhost:3000/auth/callback?error=access_denied&error_description=User+denied+access'
    );
    const res = await authCallbackGET(req);
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.pathname).toBe('/login');
    expect(loc.searchParams.get('error')).toBe('Google sign-in was cancelled.');
  });

  it('2. Routes password recovery callback (type=recovery) to /reset-password with session cookies', async () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);

    createServerClientMock.mockImplementation((_url: string, _key: string, opts: any) => ({
      auth: {
        exchangeCodeForSession: vi.fn().mockImplementation(async () => {
          opts?.cookies?.setAll([
            {
              name: 'sb-unit-test-auth-token',
              value: 'recovery-session-jwt',
              options: { path: '/', sameSite: 'lax', maxAge: 3600 },
            },
          ]);
          return {
            data: {
              session: { access_token: 'recovery-jwt', user: { id: 'usr-1', email: 'user@example.com' } },
              user: { id: 'usr-1', email: 'user@example.com' },
            },
            error: null,
          };
        }),
      },
    }));

    const req = new NextRequest('http://localhost:3000/auth/callback?code=valid-pkce-code&type=recovery');
    const res = await authCallbackGET(req);
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.pathname).toBe('/reset-password');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const sessionCookie = res.cookies.get('sb-unit-test-auth-token');
    expect(sessionCookie?.value).toBe('recovery-session-jwt');
    expect(sessionCookie?.maxAge).toBeUndefined();
  });

  it('3. Preserves existing server-side role and blocks admin escalation on Google OAuth callback', async () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);

    await dbService.createUser({
      id: 'cand-existing-1',
      email: 'cand.oauth@example.com',
      role: 'candidate',
      credits: 0,
    });

    vi.spyOn(dbService, 'findExistingUserReadOnly').mockResolvedValueOnce({
      id: 'cand-existing-1',
      email: 'cand.oauth@example.com',
      role: 'candidate',
      credits: 0,
      created_at: new Date().toISOString(),
    }).mockResolvedValueOnce({
      id: 'cand-existing-1',
      email: 'cand.oauth@example.com',
      role: 'candidate',
      credits: 0,
      created_at: new Date().toISOString(),
    });

    createServerClientMock.mockImplementation(() => ({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: {
            session: { user: { id: 'cand-existing-1', email: 'cand.oauth@example.com' } },
            user: { id: 'cand-existing-1', email: 'cand.oauth@example.com' },
          },
          error: null,
        }),
      },
    }));

    // Even if query param requests role=admin or role=recruiter, existing candidate stays candidate
    const existingRes = await authCallbackGET(
      new NextRequest('http://localhost:3000/auth/callback?code=oauth-code-1&role=admin')
    );
    expect(existingRes.status).toBe(307);
    expect(new URL(existingRes.headers.get('location')!).pathname).toBe('/candidate');

    // New user requesting ?role=admin is clamped to 'recruiter', never 'admin'
    vi.spyOn(dbService, 'findExistingUserReadOnly').mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'new-oauth-1',
      email: 'newoauth@example.com',
      role: 'recruiter',
      credits: 5,
      created_at: new Date().toISOString(),
    });
    const createSpy = vi.spyOn(dbService, 'createUser').mockResolvedValueOnce({
      id: 'new-oauth-1',
      email: 'newoauth@example.com',
      role: 'recruiter',
      credits: 5,
      created_at: new Date().toISOString(),
    });
    createServerClientMock.mockImplementation(() => ({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: {
            session: { user: { id: 'new-oauth-1', email: 'newoauth@example.com' } },
            user: { id: 'new-oauth-1', email: 'newoauth@example.com' },
          },
          error: null,
        }),
      },
    }));

    const newRes = await authCallbackGET(
      new NextRequest('http://localhost:3000/auth/callback?code=oauth-code-2&role=admin')
    );
    expect(newRes.status).toBe(307);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'recruiter', credits: 5 })
    );
    expect(new URL(newRes.headers.get('location')!).pathname).toBe('/recruiter');
  });

  it('does not treat a profile database failure as a new Google account', async () => {
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
    vi.spyOn(dbService, 'findExistingUserReadOnly').mockRejectedValueOnce(new Error('database unavailable'));
    const createSpy = vi.spyOn(dbService, 'createUser');

    createServerClientMock.mockImplementation(() => ({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: {
            session: { user: { id: 'existing-google-id', email: 'existing@example.com' } },
            user: { id: 'existing-google-id', email: 'existing@example.com' },
          },
          error: null,
        }),
      },
    }));

    const response = await authCallbackGET(
      new NextRequest('http://localhost:3000/auth/callback?code=oauth-code&role=candidate')
    );
    expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toContain('Google sign-in');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('4. LoginPage controls are never blocked by initial AuthContext isLoading and preserve accessibility/UX', () => {
    const loginSrc = fs.readFileSync(path.resolve(__dirname, '../components/auth/SignInForm.tsx'), 'utf8');
    const signupSrc = fs.readFileSync(path.resolve(__dirname, '../components/auth/SignUpForm.tsx'), 'utf8');
    const resetSrc = fs.readFileSync(path.resolve(__dirname, '../app/reset-password/page.tsx'), 'utf8');
    const authCtxSrc = fs.readFileSync(path.resolve(__dirname, '../context/AuthContext.tsx'), 'utf8');

    // Ensure initial hydration isLoading does not freeze login/signup inputs or buttons
    expect(loginSrc).not.toContain('isSubmitting || isLoading');
    expect(loginSrc).not.toContain('isGoogleLoading || isSubmitting || isLoading');
    expect(signupSrc).not.toContain('isSubmitting || isLoading');
    expect(signupSrc).not.toContain('isGoogleLoading || isSubmitting || isLoading');

    // Ensure no unsafe decodeURIComponent(errorParam) crash
    expect(loginSrc).not.toContain('decodeURIComponent(errorParam)');
    expect(signupSrc).not.toContain('decodeURIComponent(errorParam)');

    // Ensure accessibility & role controls exist
    expect(loginSrc).toContain('aria-pressed={showPassword}');
    expect(loginSrc).toContain('onClick={onSwitch}');
    expect(loginSrc).not.toContain('Account role selection');
    expect(loginSrc).toContain('noValidate');
    expect(loginSrc).toContain('loginWithGoogle(role)');
    expect(signupSrc).toContain('loginWithGoogle(role)');
    expect(authCtxSrc).toContain("provider: 'google'");
    expect(authCtxSrc).toContain('redirectTo,');

    // Ensure reset-password page implements supabase.auth.updateUser
    expect(resetSrc).toContain('supabase.auth.updateUser');

    // Ensure AuthContext checks evaluateRouteAccess before honoring ?redirect=
    expect(authCtxSrc).toContain('evaluateRouteAccess');
    expect(
      evaluateRouteAccess({ pathname: '/recruiter', isAuthenticated: true, role: 'candidate' }).action
    ).toBe('redirect');
  });
});
