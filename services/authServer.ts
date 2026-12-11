import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { dbService } from './dbService';
import { isSupabaseConfigured } from './supabaseClient';
import {
  extractCandidateTokenFromRequest,
  validateCandidateCodingSessionAccess,
} from './codingSessionTokenService';
import {
  PRACTICE_INTERVIEW_ID,
  PRACTICE_OWNER_EMAIL,
  extractInterviewSessionTokenFromRequest,
  verifyInterviewSessionToken,
  verifyInternalServiceToken,
} from './interviewSessionTokenService';
import { Interview, InterviewResult, UserProfile } from '../types/database';

export interface AuthSuccess {
  ok: true;
  authUser: {
    id: string;
    email: string;
    role?: string;
  };
  profile: UserProfile;
}

export interface AuthFailure {
  ok: false;
  status: 401 | 403 | 404 | 500;
  error: string;
  response: NextResponse;
}

export type AuthCheckResult = AuthSuccess | AuthFailure;

function fail(status: 401 | 403 | 404 | 500, error: string): AuthFailure {
  return {
    ok: false,
    status,
    error,
    response: NextResponse.json({ error }, { status }),
  };
}

function extractBearerToken(request: NextRequest): string | null {
  const header = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function resolveSupabaseAuthUser(
  request: NextRequest
): Promise<{ id: string; email: string; role?: string } | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    '';

  if (!isSupabaseConfigured() || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  try {
    const bearerToken = extractBearerToken(request);
    if (bearerToken) {
      const client = createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await client.auth.getUser(bearerToken);
      if (!error && data?.user?.email) {
        return {
          id: data.user.id,
          email: data.user.email.trim().toLowerCase(),
          role: (data.user.user_metadata?.role as string) || undefined,
        };
      }
    }

    const ssrClient = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll() {
          // Read-only route authentication does not mutate response cookies
        },
      },
    });

    const { data, error } = await ssrClient.auth.getUser();
    if (!error && data?.user?.email) {
      return {
        id: data.user.id,
        email: data.user.email.trim().toLowerCase(),
        role: (data.user.user_metadata?.role as string) || undefined,
      };
    }
  } catch {
    return null;
  }

  return null;
}

export const authServer = {
  /**
   * Verifies the caller's Supabase Auth session (Bearer token or SSR cookie) via getUser().
   * Returns null when unauthenticated or Supabase Auth is unconfigured.
   */
  async verifySupabaseAuthUser(
    request: NextRequest
  ): Promise<{ id: string; email: string; role?: string } | null> {
    return resolveSupabaseAuthUser(request);
  },

  /**
   * Verifies caller authentication using server-side Supabase Auth getUser().
   * Never auto-creates accounts, never grants credits, and never trusts client-supplied emails/IDs.
   */
  async requireAuthenticatedUser(request: NextRequest): Promise<AuthCheckResult> {
    if (!isSupabaseConfigured()) {
      return fail(401, 'Authentication required. Supabase Auth is not configured.');
    }

    const authUser = await resolveSupabaseAuthUser(request);
    if (!authUser || !authUser.email) {
      return fail(401, 'Authentication required. Please sign in with a valid account.');
    }

    const profile = await dbService.findExistingUserReadOnly({
      id: authUser.id,
      email: authUser.email,
    });

    if (!profile) {
      return fail(
        403,
        'User profile not found. Account registration is required before accessing this resource.'
      );
    }

    if (profile.email.trim().toLowerCase() !== authUser.email.trim().toLowerCase()) {
      return fail(403, 'Account identity mismatch.');
    }

    return { ok: true, authUser, profile };
  },

  /**
   * Verifies caller is an authenticated recruiter or admin.
   */
  async requireRecruiterAuth(request: NextRequest): Promise<AuthCheckResult> {
    const authRes = await this.requireAuthenticatedUser(request);
    if (!authRes.ok) return authRes;

    if (authRes.profile.role !== 'recruiter' && authRes.profile.role !== 'admin') {
      return fail(403, 'Forbidden: Recruiter or admin role is required for this action.');
    }

    return authRes;
  },

  /**
   * Verifies caller is an authenticated administrator.
   */
  async requireAdminAuth(request: NextRequest): Promise<AuthCheckResult> {
    const authRes = await this.requireAuthenticatedUser(request);
    if (!authRes.ok) return authRes;

    if (authRes.profile.role !== 'admin') {
      return fail(403, 'Forbidden: Admin role is required for this action.');
    }

    return authRes;
  },

  /**
   * Verifies caller is an authenticated recruiter/admin who owns the specified interview.
   */
  async requireRecruiterInterviewOwnership(
    request: NextRequest,
    interviewId: string
  ): Promise<(AuthSuccess & { interview: Interview }) | AuthFailure> {
    const authRes = await this.requireRecruiterAuth(request);
    if (!authRes.ok) return authRes;

    const interview = await dbService.getInterviewById(interviewId);
    if (!interview) {
      return fail(404, 'Interview not found.');
    }

    if (
      authRes.profile.role !== 'admin' &&
      interview.userEmail.trim().toLowerCase() !== authRes.profile.email.trim().toLowerCase()
    ) {
      return fail(403, 'Forbidden: You do not own this interview.');
    }

    return { ...authRes, interview };
  },

  /**
   * Verifies that an already-authenticated recruiter/admin owns the interview
   * associated with the specified interview_results record.
   */
  async verifyRecruiterResultOwnership(
    authRes: AuthSuccess,
    resultId: string
  ): Promise<(AuthSuccess & { result: InterviewResult; interview: Interview }) | AuthFailure> {
    const cleanResultId = (resultId || '').trim();
    if (!cleanResultId) {
      return fail(404, 'Interview result not found.');
    }

    const result = await dbService.getInterviewResultById(cleanResultId);
    if (!result) {
      return fail(404, 'Interview result not found.');
    }

    const interviewId = (result.interview_id || '').trim();
    if (!interviewId) {
      return fail(404, 'Associated interview not found.');
    }

    const interview = await dbService.getInterviewById(interviewId);
    if (!interview) {
      return fail(404, 'Associated interview not found.');
    }

    const ownerEmail = (interview.userEmail || (interview as any).useremail || '').trim().toLowerCase();
    const callerEmail = authRes.profile.email.trim().toLowerCase();

    if (authRes.profile.role !== 'admin' && ownerEmail !== callerEmail) {
      return fail(403, 'Forbidden: You do not own the interview associated with this result.');
    }

    return { ...authRes, result, interview };
  },

  /**
   * Authenticates caller as recruiter/admin and verifies ownership of the interview
   * associated with the specified interview_results record.
   */
  async requireRecruiterResultOwnership(
    request: NextRequest,
    resultId: string
  ): Promise<(AuthSuccess & { result: InterviewResult; interview: Interview }) | AuthFailure> {
    const authRes = await this.requireRecruiterAuth(request);
    if (!authRes.ok) return authRes;

    return this.verifyRecruiterResultOwnership(authRes, resultId);
  },

  /**
   * Non-throwing optional check used on dual-access routes to safely distinguish an
   * authenticated owning recruiter from a candidate without trusting query parameters.
   */
  async getAuthenticatedOwningRecruiter(
    request: NextRequest,
    interview: Interview
  ): Promise<AuthSuccess | null> {
    const res = await this.requireRecruiterAuth(request);
    if (!res.ok) return null;
    if (
      res.profile.role !== 'admin' &&
      interview.userEmail.trim().toLowerCase() !== res.profile.email.trim().toLowerCase()
    ) {
      return null;
    }
    return res;
  },

  /**
   * Unified authorization check for interview-scoped endpoints:
   *  1) Verified internal server-to-server auth (x-internal-api-secret)
   *  2) Authenticated recruiter/admin (verifying ownership when interviewId is provided)
   *  3) Verified candidate interview session token (bound to interviewId & candidateEmail)
   *  4) Optional active coding session token (when allowCodingSessionToken is true)
   */
  async authorizeInterviewParticipantOrInternal(params: {
    request: NextRequest;
    interviewId?: string | null;
    candidateEmail?: string | null;
    bodySessionToken?: string | null;
    requireInterviewIdForCandidate?: boolean;
    requireCandidateEmailMatch?: boolean;
    allowCodingSessionToken?: boolean;
    checkExpiry?: boolean;
  }): Promise<
    | {
        ok: true;
        mode: 'internal' | 'recruiter' | 'candidate_session' | 'coding_session';
        interview: Interview | null;
        candidateEmail?: string;
        recruiterAuth?: AuthSuccess;
      }
    | { ok: false; status: 401 | 403 | 404 | 410 | 503; error: string; response: NextResponse }
  > {
    const {
      request,
      interviewId,
      candidateEmail,
      bodySessionToken,
      requireInterviewIdForCandidate = true,
      requireCandidateEmailMatch = false,
      allowCodingSessionToken = false,
      checkExpiry = false,
    } = params;

    const cleanInterviewId = interviewId?.trim() || undefined;
    const cleanEmail = candidateEmail?.trim().toLowerCase() || undefined;

    const deny = (status: 401 | 403 | 404 | 410 | 503, error: string) => ({
      ok: false as const,
      status,
      error,
      response: NextResponse.json({ error }, { status }),
    });

    // 1. Internal server-to-server credential check (never exposed to browser)
    const internalCheck = verifyInternalServiceToken(request);
    if (internalCheck.provided) {
      if (!internalCheck.ok) {
        return deny(internalCheck.status, internalCheck.error);
      }
      let interview: Interview | null = null;
      if (cleanInterviewId) {
        interview = await dbService.getInterviewById(cleanInterviewId);
        if (!interview) {
          return deny(404, 'Interview not found.');
        }
      }
      return { ok: true, mode: 'internal', interview, candidateEmail: cleanEmail };
    }

    // 2. Authenticated recruiter / admin check
    const authRes = await this.requireAuthenticatedUser(request);
    if (authRes.ok) {
      if (authRes.profile.role === 'recruiter' || authRes.profile.role === 'admin') {
        let interview: Interview | null = null;
        if (cleanInterviewId) {
          interview = await dbService.getInterviewById(cleanInterviewId);
          if (!interview) {
            return deny(404, 'Interview not found.');
          }
          if (
            authRes.profile.role !== 'admin' &&
            interview.userEmail.trim().toLowerCase() !== authRes.profile.email.trim().toLowerCase()
          ) {
            return deny(403, 'Forbidden: You do not own this interview.');
          }
        }
        return {
          ok: true,
          mode: 'recruiter',
          interview,
          candidateEmail: cleanEmail,
          recruiterAuth: authRes,
        };
      }
    }

    // 3. Candidate interview session token check
    if (!cleanInterviewId && requireInterviewIdForCandidate) {
      return deny(401, 'Authentication required: interview_id and valid interview session token are required.');
    }

    let explicitTokenErr: { status: 401 | 403; error: string } | null = null;

    if (cleanInterviewId) {
      const ivToken = extractInterviewSessionTokenFromRequest(
        request,
        cleanInterviewId,
        bodySessionToken
      );

      if (ivToken) {
        const ivCheck = verifyInterviewSessionToken(ivToken, cleanInterviewId, cleanEmail);
        if (ivCheck.ok) {
          if (requireCandidateEmailMatch) {
            const boundEmail = ivCheck.payload.candidate_email?.trim().toLowerCase();
            if (!boundEmail || !cleanEmail || boundEmail !== cleanEmail) {
              return deny(403, 'Forbidden: Candidate identity does not match interview session.');
            }
          }

          const interview = await dbService.getInterviewById(cleanInterviewId);
          if (!interview) {
            return deny(404, 'Interview not found.');
          }

          const isPracticeInterview =
            cleanInterviewId === PRACTICE_INTERVIEW_ID ||
            interview.userEmail?.trim().toLowerCase() === PRACTICE_OWNER_EMAIL;

          if (
            checkExpiry &&
            !isPracticeInterview &&
            interview.link_expiry &&
            new Date(interview.link_expiry).getTime() < Date.now()
          ) {
            return deny(410, 'This interview link has expired.');
          }

          return {
            ok: true,
            mode: 'candidate_session',
            interview,
            candidateEmail: ivCheck.payload.candidate_email || cleanEmail,
          };
        }

        explicitTokenErr = { status: ivCheck.status, error: ivCheck.error };
      }

      // 4. Optional active coding session token check
      if (allowCodingSessionToken) {
        const codingToken = extractCandidateTokenFromRequest(request);
        if (codingToken) {
          const codingCheck = await validateCandidateCodingSessionAccess({
            interviewId: cleanInterviewId,
            rawToken: codingToken,
            candidateEmail: cleanEmail,
            requireActiveForMutation: false,
          });
          if (codingCheck.ok) {
            return {
              ok: true,
              mode: 'coding_session',
              interview: codingCheck.interview,
              candidateEmail: codingCheck.session.candidate_email,
            };
          }
          if (!explicitTokenErr || codingCheck.status === 403) {
            explicitTokenErr = {
              status: codingCheck.status === 403 ? 403 : 401,
              error: codingCheck.error,
            };
          }
        }
      }
    }

    if (explicitTokenErr) {
      return deny(explicitTokenErr.status, explicitTokenErr.error);
    }

    if (authRes.ok && authRes.profile.role === 'candidate') {
      return deny(403, 'Forbidden: Valid interview session token or recruiter authorization is required.');
    }

    return deny(401, 'Authentication required: Valid interview session token or recruiter authorization is required.');
  },
};
