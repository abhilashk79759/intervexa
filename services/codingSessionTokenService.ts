import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { dbService } from './dbService';
import { CodingRound, CodingSession } from '../types/coding';
import { Interview } from '../types/database';

export function generateCandidateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashCandidateSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function verifyCandidateSessionToken(rawToken: string, storedHash: string | null | undefined): boolean {
  if (!rawToken || !storedHash) return false;
  const computedHash = hashCandidateSessionToken(rawToken);
  const a = Buffer.from(computedHash, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractCandidateTokenFromRequest(
  request: NextRequest,
  bodyToken?: string | null
): string | null {
  const headerToken = request.headers.get('x-coding-session-token')?.trim();
  if (headerToken) return headerToken;

  const queryToken = new URL(request.url).searchParams.get('token')?.trim();
  if (queryToken) return queryToken;

  if (bodyToken && bodyToken.trim()) {
    return bodyToken.trim();
  }
  return null;
}

export function buildCandidateCodingUrl(sessionId: string, rawToken?: string | null): string {
  const basePath = `/candidate/coding/${sessionId}`;
  if (!rawToken) return basePath;
  return `${basePath}?token=${encodeURIComponent(rawToken)}`;
}

export function sanitizeCodingSessionForClient(session: CodingSession): Omit<CodingSession, 'session_token_hash'> {
  const { session_token_hash: _hash, ...safeSession } = session;
  return safeSession;
}

export interface CandidateSessionValidationResult {
  ok: true;
  session: CodingSession;
  interview: Interview;
  round: CodingRound | null;
}

export interface CandidateSessionValidationFailure {
  ok: false;
  status: 400 | 401 | 403 | 404 | 409 | 410;
  error: string;
}

export async function validateCandidateCodingSessionAccess(params: {
  sessionId?: string | null;
  interviewId?: string | null;
  rawToken?: string | null;
  candidateEmail?: string | null;
  requireActiveForMutation?: boolean;
}): Promise<CandidateSessionValidationResult | CandidateSessionValidationFailure> {
  const rawToken = (params.rawToken || '').trim();
  if (!rawToken || rawToken.length < 16) {
    return {
      ok: false,
      status: 401,
      error: 'Coding session token is required.',
    };
  }

  const tokenHash = hashCandidateSessionToken(rawToken);

  let session: CodingSession | null = null;
  if (params.sessionId) {
    session = await dbService.getCodingSessionById(params.sessionId.trim());
  } else {
    session = await dbService.getCodingSessionByTokenHash(tokenHash);
  }

  if (!session) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or unauthorized coding session token.',
    };
  }

  if (params.interviewId && session.interview_id !== params.interviewId.trim()) {
    return {
      ok: false,
      status: 403,
      error: 'Coding session does not belong to this interview.',
    };
  }

  // Missing hash indicates the token was revoked or never issued
  if (!session.session_token_hash) {
    return {
      ok: false,
      status: 401,
      error: 'Coding session token has been revoked.',
    };
  }

  if (!verifyCandidateSessionToken(rawToken, session.session_token_hash)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid coding session token.',
    };
  }

  const cleanEmail = params.candidateEmail?.trim().toLowerCase();
  if (cleanEmail && session.candidate_email && session.candidate_email.toLowerCase() !== cleanEmail) {
    return {
      ok: false,
      status: 403,
      error: 'Unauthorized: You do not have permission to access this coding session.',
    };
  }

  const nowMs = Date.now();

  if (session.status === 'expired') {
    return {
      ok: false,
      status: 410,
      error: 'This coding session has expired.',
    };
  }

  if (session.token_expires_at && new Date(session.token_expires_at).getTime() <= nowMs) {
    return {
      ok: false,
      status: 410,
      error: 'Coding session token has expired.',
    };
  }

  if (session.expires_at && new Date(session.expires_at).getTime() <= nowMs) {
    return {
      ok: false,
      status: 410,
      error: 'This coding session has expired.',
    };
  }

  if (params.requireActiveForMutation && (session.status === 'submitted' || session.status === 'evaluated')) {
    return {
      ok: false,
      status: 409,
      error: 'This coding round has already been finalized and submitted.',
    };
  }

  const interview = await dbService.getInterviewById(session.interview_id);
  if (!interview) {
    return {
      ok: false,
      status: 404,
      error: 'Parent interview not found.',
    };
  }

  if (interview.link_expiry && new Date(interview.link_expiry).getTime() <= nowMs) {
    return {
      ok: false,
      status: 410,
      error: 'This interview link has expired.',
    };
  }

  const round = await dbService.getCodingRoundByInterviewId(session.interview_id);
  if (round) {
    if (round.status === 'expired' || (round.expires_at && new Date(round.expires_at).getTime() <= nowMs)) {
      return {
        ok: false,
        status: 410,
        error: 'Coding round timer has expired.',
      };
    }
    if (params.requireActiveForMutation && (round.status === 'submitted' || round.status === 'evaluated')) {
      return {
        ok: false,
        status: 409,
        error: 'This coding round has already been finalized and submitted.',
      };
    }
  }

  return {
    ok: true,
    session,
    interview,
    round,
  };
}
