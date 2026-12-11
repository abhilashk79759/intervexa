import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const { createServerClientMock } = vi.hoisted(() => ({
  createServerClientMock: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: createServerClientMock,
  createBrowserClient: vi.fn(),
}));

import { middleware } from '../middleware';
import * as supabaseClientModule from '../services/supabaseClient';
import { authServer } from '../services/authServer';
import { dbService } from '../services/dbService';
import { evaluateRouteAccess, isPublicRoute } from '../services/routePolicy';
import {
  isSupabaseAuthCookieName,
  parseBrowserCookies,
  serializeBrowserCookie,
  toSessionCookieOptions,
} from '../services/sessionCookies';

import { POST as logoutPOST } from '../app/api/auth/logout/route';
import { GET as profileGET } from '../app/api/auth/profile/route';
import { GET as checkUserGET } from '../app/api/auth/check-user/route';
import { POST as createInterviewPOST } from '../app/api/interview/create/route';
import { GET as listInterviewsGET } from '../app/api/interview/list/route';
import { GET as interviewDetailGET, DELETE as interviewDELETE } from '../app/api/interview/[interview_id]/route';
import { POST as validateInterviewPOST } from '../app/api/interview/validate/route';
import { POST as candidateSubmitPOST } from '../app/api/candidate/submit/route';
import { GET as candidateResultsGET } from '../app/api/candidate/results/route';
import { POST as candidateDecisionPOST } from '../app/api/candidate/decision/route';
import { GET as billingTransactionsGET } from '../app/api/billing/transactions/route';
import { POST as billingPurchasePOST } from '../app/api/billing/purchase/route';
import { POST as aiModelPOST } from '../app/api/ai-model/route';
import { POST as codingGeneratePOST } from '../app/api/coding/generate/route';
import { GET as codingSubmissionsGET } from '../app/api/coding/submissions/route';

function makeJsonReq(
  url: string,
  method: string,
  body?: Record<string, any>,
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Mandatory Authentication, Session Policy, Route Protection & Logout Security', () => {
  const originalEnv = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    createServerClientMock.mockReset();
    dbService.resetStore();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://unit-test-proj.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'unit-test-anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'unit-test-service-role-key';
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalEnv.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalEnv.SUPABASE_SERVICE_ROLE_KEY;
  });

  function mockSupabaseMiddlewareSession(params: {
    authUser: { id: string; email: string } | null;
    authError?: { message: string } | null;
    dbRole?: 'recruiter' | 'candidate' | 'admin' | null;
    refreshCookies?: Array<{ name: string; value: string; options?: Record<string, any> }>;
  }) {
    createServerClientMock.mockImplementation((_url: string, _key: string, opts: any) => ({
      auth: {
        getUser: vi.fn().mockImplementation(async () => {
          if (params.refreshCookies && opts?.cookies?.setAll) {
            opts.cookies.setAll(params.refreshCookies);
          }
          return {
            data: { user: params.authUser },
            error: params.authError ?? null,
          };
        }),
        signOut: vi.fn().mockResolvedValue({ error: null }),
      },
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (String(url).includes('/rest/v1/users')) {
          if (!params.authUser || !params.dbRole) {
            return new Response(JSON.stringify([]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify([
              {
                id: params.authUser.id,
                email: params.authUser.email,
                role: params.dbRole,
              },
            ]),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      })
    );
  }

  it('1. Unauthenticated visitor opening /recruiter is redirected to /login', async () => {
    mockSupabaseMiddlewareSession({ authUser: null });

    const res = await middleware(new NextRequest('http://localhost:3000/recruiter'));
    expect(res.status).toBe(307);
    const location = res.headers.get('location') || '';
    expect(location).toContain('/login');
    expect(location).toContain('redirect=%2Frecruiter');
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('2. Unauthenticated visitor opening /candidate (and /, /dashboard, /admin, /profile) is redirected to /login', async () => {
    mockSupabaseMiddlewareSession({ authUser: null });

    for (const protectedPath of ['/candidate', '/candidate/dashboard', '/', '/dashboard', '/admin', '/profile']) {
      const res = await middleware(new NextRequest(`http://localhost:3000${protectedPath}`));
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toContain('/login');
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
  });

  it('3. Authenticated recruiter opening recruiter dashboard is allowed with no-store cache headers', async () => {
    mockSupabaseMiddlewareSession({
      authUser: { id: 'rec-uuid-1', email: 'recruiter@company.com' },
      dbRole: 'recruiter',
    });

    const res = await middleware(new NextRequest('http://localhost:3000/recruiter'));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('4. Candidate cannot access recruiter dashboard (/recruiter, /recruiter/create, /billing)', async () => {
    mockSupabaseMiddlewareSession({
      authUser: { id: 'cand-uuid-1', email: 'cand@example.com' },
      dbRole: 'candidate',
    });

    for (const pathItem of ['/recruiter', '/recruiter/create', '/recruiter/interviews', '/billing']) {
      const res = await middleware(new NextRequest(`http://localhost:3000${pathItem}`));
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/candidate');
    }

    expect(
      evaluateRouteAccess({ pathname: '/recruiter', isAuthenticated: true, role: 'candidate' })
    ).toEqual({ action: 'redirect', destination: '/candidate' });
  });

  it('5. Recruiter cannot access admin dashboard (/admin) while admin can', async () => {
    mockSupabaseMiddlewareSession({
      authUser: { id: 'rec-uuid-2', email: 'recruiter@company.com' },
      dbRole: 'recruiter',
    });

    const recruiterAdminAttempt = await middleware(new NextRequest('http://localhost:3000/admin'));
    expect(recruiterAdminAttempt.status).toBe(307);
    expect(new URL(recruiterAdminAttempt.headers.get('location')!).pathname).toBe('/recruiter');

    // Admin API guard rejects recruiter with 403
    const recProfile = await dbService.createUser({
      id: 'rec-uuid-2',
      email: 'recruiter@company.com',
      role: 'recruiter',
      credits: 5,
    });
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValueOnce({
      ok: true,
      authUser: { id: recProfile.id, email: recProfile.email, role: 'recruiter' },
      profile: recProfile,
    });
    const adminApiCheck = await authServer.requireAdminAuth(new NextRequest('http://localhost:3000/api/admin'));
    expect(adminApiCheck.ok).toBe(false);
    if (!adminApiCheck.ok) {
      expect(adminApiCheck.status).toBe(403);
    }

    // Verified admin can open /admin
    mockSupabaseMiddlewareSession({
      authUser: { id: 'adm-uuid-1', email: 'admin@company.com' },
      dbRole: 'admin',
    });
    const adminPageRes = await middleware(new NextRequest('http://localhost:3000/admin'));
    expect(adminPageRes.status).toBe(200);
  });

  it('6. Logout revokes session, clears auth cookies with no-store, and Back-button revisit stays blocked', async () => {
    const signOutMock = vi.fn().mockResolvedValue({ error: null });
    createServerClientMock.mockImplementation(() => ({
      auth: {
        signOut: signOutMock,
      },
    }));

    const logoutReq = new NextRequest('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: {
        cookie: 'sb-unit-test-auth-token=stale-jwt; sb-unit-test-auth-token.0=chunk0',
      },
    });
    const logoutRes = await logoutPOST(logoutReq);
    expect(logoutRes.status).toBe(200);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(logoutRes.headers.get('cache-control')).toContain('no-store');
    expect(logoutRes.headers.get('pragma')).toBe('no-cache');

    const clearedTokenCookie = logoutRes.cookies.get('sb-unit-test-auth-token');
    const clearedChunkCookie = logoutRes.cookies.get('sb-unit-test-auth-token.0');
    expect(clearedTokenCookie?.value).toBe('');
    expect(clearedTokenCookie?.maxAge).toBe(0);
    expect(clearedChunkCookie?.value).toBe('');
    expect(clearedChunkCookie?.maxAge).toBe(0);

    // Simulating Back-button request after logout (no active session) -> redirected to /login
    mockSupabaseMiddlewareSession({ authUser: null });
    const backReq = new NextRequest('http://localhost:3000/recruiter');
    const backRes = await middleware(backReq);
    expect(backRes.status).toBe(307);
    expect(backRes.headers.get('location')).toContain('/login');
    expect(backRes.headers.get('cache-control')).toContain('no-store');

    // Confirm AuthContext implements bfcache pageshow re-verification and replaces history on logout
    const authCtxSrc = fs.readFileSync(path.resolve(__dirname, '../context/AuthContext.tsx'), 'utf8');
    expect(authCtxSrc).toContain('pageshow');
    expect(authCtxSrc).toContain("window.location.replace('/login')");
    expect(authCtxSrc).not.toContain('google.user@example.com');
    expect(authCtxSrc).not.toContain('localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY');
    expect(authCtxSrc).not.toContain('localStorage.setItem(LOCAL_STORAGE_KEY');
  });

  it('7. Expired session triggers login redirect and clears stale Supabase auth cookies', async () => {
    mockSupabaseMiddlewareSession({
      authUser: null,
      authError: { message: 'invalid JWT: token is expired' },
    });

    const req = new NextRequest('http://localhost:3000/recruiter/interviews', {
      headers: {
        cookie: 'sb-unit-test-auth-token=expired-token',
      },
    });
    const res = await middleware(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
    expect(res.cookies.get('sb-unit-test-auth-token')?.maxAge).toBe(0);
  });

  it('8. Fresh browser session uses session-only cookies (no Max-Age/Expires) and requires login when closed/reopened', async () => {
    // Strip 400-day persistent maxAge/expires on active/refreshed cookies
    const sessionOpts = toSessionCookieOptions({
      path: '/',
      sameSite: 'lax',
      maxAge: 400 * 24 * 60 * 60,
      expires: new Date(Date.now() + 86_400_000),
    });
    expect(sessionOpts.maxAge).toBeUndefined();
    expect(sessionOpts.expires).toBeUndefined();

    const serialized = serializeBrowserCookie('sb-test-auth-token', 'jwt-value', {
      maxAge: 400 * 24 * 60 * 60,
      path: '/',
      sameSite: 'lax',
      secure: true,
    });
    expect(serialized).not.toContain('Max-Age');
    expect(serialized).not.toContain('Expires');
    expect(serialized).toContain('SameSite=Lax');
    expect(serialized).toContain('Secure');

    // Deletion cookies retain Max-Age=0
    const deleted = serializeBrowserCookie('sb-test-auth-token', '', { maxAge: 0, path: '/' });
    expect(deleted).toContain('Max-Age=0');

    expect(parseBrowserCookies('sb-test-auth-token=abc%3D123; other=xyz')).toEqual([
      { name: 'sb-test-auth-token', value: 'abc=123' },
      { name: 'other', value: 'xyz' },
    ]);
    expect(isSupabaseAuthCookieName('sb-proj-auth-token.0')).toBe(true);

    // Middleware token refresh writes back session-only cookies (no Max-Age/Expires)
    mockSupabaseMiddlewareSession({
      authUser: { id: 'rec-1', email: 'rec@company.com' },
      dbRole: 'recruiter',
      refreshCookies: [
        {
          name: 'sb-proj-auth-token',
          value: 'refreshed-jwt',
          options: { path: '/', sameSite: 'lax', maxAge: 34560000 },
        },
      ],
    });
    const refreshedRes = await middleware(new NextRequest('http://localhost:3000/recruiter'));
    expect(refreshedRes.status).toBe(200);
    const refreshedCookie = refreshedRes.cookies.get('sb-proj-auth-token');
    expect(refreshedCookie?.value).toBe('refreshed-jwt');
    expect(refreshedCookie?.maxAge).toBeUndefined();
    expect(refreshedCookie?.expires).toBeUndefined();

    // Fresh browser window with cleared session cookies -> redirected to /login
    mockSupabaseMiddlewareSession({ authUser: null });
    const freshBrowserRes = await middleware(new NextRequest('http://localhost:3000/'));
    expect(freshBrowserRes.status).toBe(307);
    expect(freshBrowserRes.headers.get('location')).toContain('/login');
  });

  it('9. Public candidate interview links work without a Supabase Auth account', async () => {
    mockSupabaseMiddlewareSession({ authUser: null });
    const interviewId = crypto.randomUUID();
    const codingSessionId = crypto.randomUUID();

    // Public routes bypass login redirect in middleware
    for (const publicPath of [
      '/login',
      '/signup',
      '/reset-password',
      '/auth/callback',
      `/interview/${interviewId}`,
      `/interview/${interviewId}/coding`,
      '/interview/practice',
      `/candidate/coding/${codingSessionId}?token=signed-tok`,
    ]) {
      expect(isPublicRoute(publicPath)).toBe(true);
      const res = await middleware(new NextRequest(`http://localhost:3000${publicPath}`));
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
    }

    // Candidate can load interview, validate session token, and submit result without Supabase Auth
    vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(false);
    await dbService.createUser({
      id: 'rec-owner-1',
      email: 'owner@company.com',
      role: 'recruiter',
      credits: 3,
    });
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: 'owner@company.com',
      jobPosition: 'Full Stack Engineer',
      jobDescription: 'React, Next.js, and PostgreSQL.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [{ question: 'Explain TypeScript generics.' }],
    });

    const getIvRes = await interviewDetailGET(
      new NextRequest(`http://localhost:3000/api/interview/${interviewId}`),
      { params: Promise.resolve({ interview_id: interviewId }) }
    );
    expect(getIvRes.status).toBe(200);

    const valRes = await validateInterviewPOST(
      makeJsonReq('http://localhost:3000/api/interview/validate', 'POST', {
        interview_id: interviewId,
        candidate_email: 'walkin.candidate@example.com',
        candidate_name: 'Walk-in Candidate',
      })
    );
    expect(valRes.status).toBe(200);
    const valData = await valRes.json();
    expect(valData.valid).toBe(true);
    expect(valData.sessionToken).toBeTruthy();

    const submitRes = await candidateSubmitPOST(
      makeJsonReq(
        'http://localhost:3000/api/candidate/submit',
        'POST',
        {
          interview_id: interviewId,
          fullname: 'Walk-in Candidate',
          email: 'walkin.candidate@example.com',
          conversation_transcript: 'Candidate explained TypeScript generics clearly.',
        },
        { 'x-interview-session-token': valData.sessionToken }
      )
    );
    expect(submitRes.status).toBe(200);
    const submitData = await submitRes.json();
    expect(submitData.success).toBe(true);

    // Public candidates can rely on the signed interview token without entering an email.
    const anonymousValRes = await validateInterviewPOST(
      makeJsonReq('http://localhost:3000/api/interview/validate', 'POST', {
        interview_id: interviewId,
        candidate_name: 'Name-Only Candidate',
      })
    );
    expect(anonymousValRes.status).toBe(200);
    const anonymousSession = await anonymousValRes.json();
    const nameOnlySubmitRes = await candidateSubmitPOST(
      makeJsonReq(
        'http://localhost:3000/api/candidate/submit',
        'POST',
        {
          interview_id: interviewId,
          fullname: 'Name-Only Candidate',
          conversation_transcript: 'Candidate completed an interview from a signed public session.',
        },
        { 'x-interview-session-token': anonymousSession.sessionToken }
      )
    );
    expect(nameOnlySubmitRes.status).toBe(200);
    const nameOnlyData = await nameOnlySubmitRes.json();
    expect(nameOnlyData.success).toBe(true);
    expect(nameOnlyData.result.email).toBe('');
  });

  it('10. Protected APIs reject unauthenticated requests with 401', async () => {
    vi.spyOn(authServer, 'verifySupabaseAuthUser').mockResolvedValue(null);
    const dummyId = crypto.randomUUID();

    const checks = [
      profileGET(new NextRequest('http://localhost:3000/api/auth/profile')),
      checkUserGET(new NextRequest('http://localhost:3000/api/auth/check-user')),
      createInterviewPOST(makeJsonReq('http://localhost:3000/api/interview/create', 'POST', {})),
      listInterviewsGET(new NextRequest('http://localhost:3000/api/interview/list')),
      interviewDELETE(new NextRequest(`http://localhost:3000/api/interview/${dummyId}`), {
        params: Promise.resolve({ interview_id: dummyId }),
      }),
      candidateResultsGET(new NextRequest('http://localhost:3000/api/candidate/results')),
      candidateDecisionPOST(
        makeJsonReq('http://localhost:3000/api/candidate/decision', 'POST', {
          resultId: dummyId,
          decision: 'selected',
        })
      ),
      billingTransactionsGET(new NextRequest('http://localhost:3000/api/billing/transactions')),
      billingPurchasePOST(
        makeJsonReq('http://localhost:3000/api/billing/purchase', 'POST', { credits: 5 })
      ),
      aiModelPOST(
        makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
          jobPosition: 'Engineer',
          jobDescription: 'Build services.',
        })
      ),
      codingGeneratePOST(
        makeJsonReq('http://localhost:3000/api/coding/generate', 'POST', {
          jobPosition: 'Engineer',
          jobDescription: 'Build backend services.',
        })
      ),
      codingSubmissionsGET(
        new NextRequest(`http://localhost:3000/api/coding/submissions?interview_id=${dummyId}`)
      ),
    ];

    const responses = await Promise.all(checks);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });
});
