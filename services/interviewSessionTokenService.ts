import { DEFAULT_INTERVIEW_DURATION } from '../types/interviewDuration';
import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { Interview } from '../types/database';

export const PRACTICE_INTERVIEW_ID = 'e0309b03-b76b-4399-b097-6f13cdf67089';
export const PRACTICE_OWNER_EMAIL = 'practice@intelliinterview.local';

declare global {
  // eslint-disable-next-line no-var
  var __ephemeralInterviewSessionSecret: string | undefined;
}

function getInterviewSessionSecret(): string {
  const configured =
    process.env.INTERVIEW_SESSION_SECRET ||
    process.env.VAPI_WEBHOOK_SECRET ||
    process.env.VAPI_PRIVATE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    '';

  if (configured) {
    return configured;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('INTERVIEW_SESSION_SECRET is not configured in production.');
  }

  if (!globalThis.__ephemeralInterviewSessionSecret) {
    globalThis.__ephemeralInterviewSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__ephemeralInterviewSessionSecret;
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function getInterviewSessionCookieName(interviewId: string): string {
  const safeId = interviewId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `iv_sess_${safeId}`;
}

export interface InterviewSessionPayload {
  interview_id: string;
  candidate_email?: string;
  iat: number;
  exp: number;
}

export function signInterviewSessionToken(params: {
  interviewId: string;
  candidateEmail?: string | null;
  ttlMs?: number;
}): string {
  const now = Date.now();
  const ttlMs = params.ttlMs ?? 12 * 60 * 60 * 1000;
  const payload: InterviewSessionPayload = {
    interview_id: params.interviewId.trim(),
    ...(params.candidateEmail?.trim()
      ? { candidate_email: params.candidateEmail.trim().toLowerCase() }
      : {}),
    iat: now,
    exp: now + ttlMs,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getInterviewSessionSecret())
    .update(encodedPayload, 'utf8')
    .digest('base64url');

  return `${encodedPayload}.${sig}`;
}

export function verifyInterviewSessionToken(
  token: string | null | undefined,
  expectedInterviewId: string,
  expectedCandidateEmail?: string | null
): { ok: true; payload: InterviewSessionPayload } | { ok: false; status: 401 | 403; error: string } {
  const raw = (token || '').trim();
  if (!raw || !raw.includes('.')) {
    return { ok: false, status: 401, error: 'Valid interview session token is required.' };
  }

  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, status: 401, error: 'Malformed interview session token.' };
  }

  const [encodedPayload, providedSig] = parts;
  let expectedSig: string;
  try {
    expectedSig = crypto
      .createHmac('sha256', getInterviewSessionSecret())
      .update(encodedPayload, 'utf8')
      .digest('base64url');
  } catch {
    return { ok: false, status: 401, error: 'Interview session verification unavailable.' };
  }

  if (!timingSafeCompareStrings(providedSig, expectedSig)) {
    return { ok: false, status: 401, error: 'Invalid interview session token.' };
  }

  let payload: InterviewSessionPayload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, status: 401, error: 'Invalid interview session token payload.' };
  }

  if (!payload?.interview_id || typeof payload.exp !== 'number') {
    return { ok: false, status: 401, error: 'Invalid interview session claims.' };
  }

  if (Date.now() > payload.exp) {
    return { ok: false, status: 401, error: 'Interview session token has expired.' };
  }

  if (payload.interview_id !== expectedInterviewId.trim()) {
    return { ok: false, status: 403, error: 'Interview session token does not match this interview.' };
  }

  const cleanExpectedEmail = expectedCandidateEmail?.trim().toLowerCase();
  if (
    cleanExpectedEmail &&
    payload.candidate_email &&
    payload.candidate_email.toLowerCase() !== cleanExpectedEmail
  ) {
    return { ok: false, status: 403, error: 'Interview session token does not match candidate identity.' };
  }

  return { ok: true, payload };
}

export function extractInterviewSessionTokenFromRequest(
  request: NextRequest,
  interviewId: string,
  bodyToken?: string | null
): string | null {
  const headerToken = request.headers.get('x-interview-session-token')?.trim();
  if (headerToken) return headerToken;

  if (bodyToken && bodyToken.trim()) {
    return bodyToken.trim();
  }

  const cookieToken = request.cookies.get(getInterviewSessionCookieName(interviewId))?.value?.trim();
  if (cookieToken) return cookieToken;

  return null;
}

export function getWebhookConfiguredSecret(): string {
  return (process.env.VAPI_WEBHOOK_SECRET || process.env.VAPI_PRIVATE_KEY || '').trim();
}

export function getInternalServiceSecret(): string {
  return (
    process.env.INTERNAL_API_SECRET ||
    process.env.VAPI_WEBHOOK_SECRET ||
    process.env.VAPI_PRIVATE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
}

export function verifyInternalServiceToken(
  request: NextRequest
): { provided: false } | { provided: true; ok: true } | { provided: true; ok: false; status: 401 | 503; error: string } {
  const incoming = request.headers.get('x-internal-api-secret')?.trim();
  if (!incoming) {
    return { provided: false };
  }

  const configured = getInternalServiceSecret();
  if (!configured) {
    return {
      provided: true,
      ok: false,
      status: 503,
      error: 'Internal server authentication secret is not configured.',
    };
  }

  if (!timingSafeCompareStrings(incoming, configured)) {
    return {
      provided: true,
      ok: false,
      status: 401,
      error: 'Invalid internal service authentication credential.',
    };
  }

  return { provided: true, ok: true };
}

export function getInternalServiceHeaders(extra?: Record<string, string>): Record<string, string> {
  if (typeof window !== 'undefined') {
    throw new Error('getInternalServiceHeaders cannot be called in the browser.');
  }
  const secret = getInternalServiceSecret();
  return {
    ...(extra || {}),
    ...(secret ? { 'x-internal-api-secret': secret } : {}),
  };
}

export function verifyWebhookSecretOrSignature(
  request: NextRequest,
  signaturePayload?: string
): { ok: true; via: 'secret' | 'signature' } | { ok: false; status: 401 | 503; error: string } {
  const configuredSecret = getWebhookConfiguredSecret();
  if (!configuredSecret) {
    return {
      ok: false,
      status: 503,
      error: 'Webhook authentication is not configured on the server.',
    };
  }

  const incomingSecret =
    request.headers.get('x-vapi-secret')?.trim() ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
    '';

  if (incomingSecret && timingSafeCompareStrings(incomingSecret, configuredSecret)) {
    return { ok: true, via: 'secret' };
  }

  const incomingSig = request.headers.get('x-callback-signature')?.trim() || '';
  if (incomingSig && signaturePayload) {
    const expectedSig = crypto
      .createHmac('sha256', configuredSecret)
      .update(signaturePayload, 'utf8')
      .digest('hex');
    if (timingSafeCompareStrings(incomingSig, expectedSig)) {
      return { ok: true, via: 'signature' };
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Unauthorized webhook or callback request.',
  };
}

export function getPracticeInterviewTemplate(): Interview {
  return {
    interview_id: PRACTICE_INTERVIEW_ID,
    userEmail: PRACTICE_OWNER_EMAIL,
    jobPosition: 'Full Stack Engineer (Practice)',
    jobDescription:
      'Practice mock interview evaluating Next.js, TypeScript, system design, and problem solving skills.',
    duration: DEFAULT_INTERVIEW_DURATION,
    type: 'Technical',
    questionList: [
      {
        id: 'q-1',
        category: 'Architecture',
        question:
          'Can you describe your experience with Next.js App Router and Server Components vs Client Components?',
        expectedKeyPoints: ['Data fetching patterns', 'Performance benefits', 'use client boundary'],
      },
      {
        id: 'q-2',
        category: 'Database Optimization',
        question:
          'How do you design and optimize database queries and indexes for high-throughput SaaS applications?',
        expectedKeyPoints: ['B-Tree indexing', 'Connection pooling', 'Query execution plans'],
      },
      {
        id: 'q-3',
        category: 'Problem-Solving',
        question:
          'Tell me about a time you diagnosed and resolved a complex production bug under time constraints.',
        expectedKeyPoints: ['Root cause isolation', 'Communication with stakeholders', 'Preventive testing'],
      },
    ],
    created_at: new Date().toISOString(),
    link_expiry: new Date(Date.now() + 30 * 86400000).toISOString(),
    status: 'created',
    credit_deducted: true,
    coding_enabled: false,
    coding_config: null,
    interview_stage: 'INTRODUCTION',
  };
}
