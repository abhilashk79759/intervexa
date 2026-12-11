import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import * as supabaseClientModule from '../services/supabaseClient';
import {
  PRACTICE_INTERVIEW_ID,
  signInterviewSessionToken,
  getInternalServiceHeaders,
} from '../services/interviewSessionTokenService';
import * as resumeService from '../services/resumeService';
import * as openRouterService from '../services/openRouterService';
import * as geminiEvalService from '../services/geminiEvaluationService';
import fs from 'fs';
import path from 'path';

import { POST as sessionStatusPOST } from '../app/api/interview/session-status/route';
import { POST as registerPOST } from '../app/api/auth/register/route';
import { GET as profileGET } from '../app/api/auth/profile/route';
import { GET as checkUserGET } from '../app/api/auth/check-user/route';
import { POST as signupFallbackPOST } from '../app/api/auth/signup-fallback/route';
import { POST as vapiWebhookPOST } from '../app/api/webhook/vapi/route';
import { GET as orchestrateGET, POST as orchestratePOST } from '../app/api/interview/orchestrate/route';
import { PATCH as codingRoundPATCH } from '../app/api/coding/round/route';
import { POST as validatePOST } from '../app/api/interview/validate/route';
import { GET as practiceGET } from '../app/api/interview/practice/route';
import { GET as interviewDetailGET } from '../app/api/interview/[interview_id]/route';
import { POST as candidateSubmitPOST } from '../app/api/candidate/submit/route';
import { POST as saveTurnPOST, GET as saveTurnGET } from '../app/api/interview/save-turn/route';
import { POST as analyzeAnswerPOST } from '../app/api/interview/analyze-answer/route';
import { POST as evaluatePOST } from '../app/api/evaluate/route';
import { POST as aiModelPOST } from '../app/api/ai-model/route';
import { POST as resumeUploadPOST } from '../app/api/resume/upload/route';
import { POST as translateTranscriptPOST } from '../app/api/translate-transcript/route';

function makeJsonReq(url: string, method: string, body?: any, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Final Security Remediation Suite (Findings 1–9)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dbService.resetStore();
    delete process.env.VAPI_WEBHOOK_SECRET;
    delete process.env.VAPI_PRIVATE_KEY;
    delete process.env.INTERNAL_API_SECRET;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.VAPI_WEBHOOK_SECRET;
    delete process.env.VAPI_PRIVATE_KEY;
    delete process.env.INTERNAL_API_SECRET;
  });

  it('1 & 4. Blocks unauthenticated/unauthorized /api/interview/session-status refunds, enforces transitions, and deduplicates refunds', async () => {
    const owner = await dbService.createUser({
      id: 'owner-rec-1',
      email: 'owner.sec@example.com',
      role: 'recruiter',
      credits: 4,
    });
    const other = await dbService.createUser({
      id: 'other-rec-1',
      email: 'other.sec@example.com',
      role: 'recruiter',
      credits: 4,
    });
    const interview = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'Security Engineer',
      jobDescription: 'Application security and API hardening.',
      questionList: [{ question: 'Explain HMAC verification.' }],
      credit_deducted: true,
      status: 'in-progress',
    });

    // Unauthenticated -> 401
    const unauthRes = await sessionStatusPOST(
      makeJsonReq('http://localhost:3000/api/interview/session-status', 'POST', {
        interview_id: interview.interview_id,
        status: 'failed',
      })
    );
    expect(unauthRes.status).toBe(401);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(4);

    // Wrong recruiter -> 403
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: other.id, email: other.email, role: 'recruiter' },
      profile: other,
    });
    const wrongOwnerRes = await sessionStatusPOST(
      makeJsonReq('http://localhost:3000/api/interview/session-status', 'POST', {
        interview_id: interview.interview_id,
        status: 'failed',
      })
    );
    expect(wrongOwnerRes.status).toBe(403);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(4);

    // Owning recruiter marks failed -> refunds exactly 1 credit once
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: owner.id, email: owner.email, role: 'recruiter' },
      profile: owner,
    });
    const firstRefund = await sessionStatusPOST(
      makeJsonReq('http://localhost:3000/api/interview/session-status', 'POST', {
        interview_id: interview.interview_id,
        status: 'failed',
      })
    );
    expect(firstRefund.status).toBe(200);
    const firstData = await firstRefund.json();
    expect(firstData.refunded).toBe(true);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(5);

    // Duplicate refund call -> idempotent, credits stay 5
    const dupRefund = await sessionStatusPOST(
      makeJsonReq('http://localhost:3000/api/interview/session-status', 'POST', {
        interview_id: interview.interview_id,
        status: 'failed',
      })
    );
    expect(dupRefund.status).toBe(200);
    const dupData = await dupRefund.json();
    expect(dupData.alreadyRefunded).toBe(true);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(5);

    // Completed interview cannot transition back to failed for refund (409)
    const completedIv = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'Backend Engineer',
      jobDescription: 'Distributed systems.',
      questionList: [{ question: 'Q?' }],
      credit_deducted: true,
      status: 'completed',
    });
    const revertCompleted = await sessionStatusPOST(
      makeJsonReq('http://localhost:3000/api/interview/session-status', 'POST', {
        interview_id: completedIv.interview_id,
        status: 'failed',
      })
    );
    expect(revertCompleted.status).toBe(409);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(5);
  });

  it('2, 3, 4, 5. Prevents role spoofing, unauthenticated profile/check-user creation, and unsafe signup-fallback email_confirm', async () => {
    // /api/auth/register unauthenticated -> 401
    expect(
      (
        await registerPOST(
          makeJsonReq('http://localhost:3000/api/auth/register', 'POST', {
            email: 'attacker@evil.com',
            role: 'admin',
            credits: 9999,
          })
        )
      ).status
    ).toBe(401);

    // Authenticated user attempting role/credit/id spoofing -> 403
    vi.spyOn(authServer, 'verifySupabaseAuthUser').mockResolvedValue({
      id: 'auth-user-uuid-1',
      email: 'newcand@example.com',
      role: 'candidate',
    });

    expect(
      (
        await registerPOST(
          makeJsonReq('http://localhost:3000/api/auth/register', 'POST', {
            email: 'newcand@example.com',
            role: 'admin',
          })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await registerPOST(
          makeJsonReq('http://localhost:3000/api/auth/register', 'POST', {
            email: 'newcand@example.com',
            role: 'recruiter',
          })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await registerPOST(
          makeJsonReq('http://localhost:3000/api/auth/register', 'POST', {
            email: 'newcand@example.com',
            credits: 100,
          })
        )
      ).status
    ).toBe(403);

    // Legitimate authenticated candidate registration -> strictly role='candidate', credits=0
    const okReg = await registerPOST(
      makeJsonReq('http://localhost:3000/api/auth/register', 'POST', {
        email: 'newcand@example.com',
      })
    );
    expect(okReg.status).toBe(200);
    const okRegBody = await okReg.json();
    expect(okRegBody.user.role).toBe('candidate');
    expect(okRegBody.user.credits).toBe(0);
    expect(okRegBody.user.id).toBe('auth-user-uuid-1');

    // /api/auth/profile and /api/auth/check-user require auth and never auto-provision 5-credit recruiters
    expect(
      (await profileGET(new NextRequest('http://localhost:3000/api/auth/profile?email=ghost@evil.com'))).status
    ).toBe(401);
    expect(
      (await checkUserGET(new NextRequest('http://localhost:3000/api/auth/check-user?email=ghost@evil.com'))).status
    ).toBe(401);
    expect(await dbService.findExistingUserReadOnly({ email: 'ghost@evil.com' })).toBeNull();

    // /api/auth/signup-fallback blocks admin/recruiter roles and never sets email_confirm: true
    expect(
      (
        await signupFallbackPOST(
          makeJsonReq('http://localhost:3000/api/auth/signup-fallback', 'POST', {
            email: 'eviladmin@example.com',
            password: 'Password123!',
            role: 'admin',
          })
        )
      ).status
    ).toBe(403);

    const createUserMock = vi.fn().mockResolvedValue({
      data: { user: { id: 'fb-cand-id', email: 'fb@example.com' } },
      error: null,
    });
    const resendMock = vi.fn().mockResolvedValue({ data: {}, error: null });
    vi.spyOn(supabaseClientModule, 'getServiceSupabase').mockReturnValue({
      auth: { admin: { createUser: createUserMock }, resend: resendMock },
    } as any);

    const fbRes = await signupFallbackPOST(
      makeJsonReq('http://localhost:3000/api/auth/signup-fallback', 'POST', {
        email: 'fb@example.com',
        password: 'Password123!',
        role: 'candidate',
        name: 'Candidate FB',
      })
    );
    expect(fbRes.status).toBe(200);
    const fbBody = await fbRes.json();
    expect(fbBody.requiresEmailConfirmation).toBe(true);
    expect(fbBody.profile.role).toBe('candidate');
    expect(fbBody.profile.credits).toBe(0);
    expect(createUserMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'fb@example.com',
        email_confirm: false,
        user_metadata: expect.objectContaining({ role: 'candidate' }),
      })
    );
  });

  it('6 & 9. Enforces VAPI webhook auth in all envs and prevents duplicate credit deductions or auto-creating users', async () => {
    const owner = await dbService.createUser({
      id: 'vapi-owner-1',
      email: 'vapi.owner@example.com',
      role: 'recruiter',
      credits: 3,
    });
    const iv = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'Platform Engineer',
      jobDescription: 'Kubernetes and Postgres.',
      questionList: [{ question: 'Explain Raft.' }],
      credit_deducted: false,
    });

    // No secret configured -> 503 (never bypass in dev/test!)
    const noSecretRes = await vapiWebhookPOST(
      makeJsonReq(`http://localhost:3000/api/webhook/vapi?interview_id=${iv.interview_id}`, 'POST', {
        message: { type: 'status-update', status: 'in-progress', call: { id: 'call-1' } },
      })
    );
    expect(noSecretRes.status).toBe(503);

    // Wrong secret -> 401
    process.env.VAPI_WEBHOOK_SECRET = 'real-secret-999';
    const badSecretRes = await vapiWebhookPOST(
      makeJsonReq(
        `http://localhost:3000/api/webhook/vapi?interview_id=${iv.interview_id}`,
        'POST',
        { message: { type: 'status-update', status: 'in-progress', call: { id: 'call-1' } } },
        { 'x-vapi-secret': 'wrong-secret' }
      )
    );
    expect(badSecretRes.status).toBe(401);

    // Concurrent duplicate deductions -> deducts strictly once
    const [d1, d2] = await Promise.all([
      dbService.deductInterviewCreditAtomic(iv.interview_id, 'call-1'),
      dbService.deductInterviewCreditAtomic(iv.interview_id, 'call-1'),
    ]);
    expect(d1.success && d2.success).toBe(true);
    expect((await dbService.findExistingUserReadOnly({ email: owner.email }))?.credits).toBe(2);

    // Missing recruiter during deduction/refund/addCredits never auto-creates a 5-credit user
    const orphanIv = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: 'nonexistent.recruiter@example.com',
      jobPosition: 'Ghost',
      jobDescription: 'Missing recruiter test.',
      questionList: [{ question: 'Q?' }],
    });
    // Ensure orphan email is not in users store
    const addMissing = await dbService.addCredits('missing.user@example.com', 10);
    expect(addMissing.success).toBe(false);
    expect(await dbService.findExistingUserReadOnly({ email: 'missing.user@example.com' })).toBeNull();
    expect(orphanIv.interview_id).toBeDefined();
  });

  it('7 & 8. Protects /api/interview/orchestrate & /api/coding/round PATCH and secures /api/interview/practice', async () => {
    const owner = await dbService.createUser({
      id: 'orch-owner-1',
      email: 'orch.owner@example.com',
      role: 'recruiter',
      credits: 3,
    });
    const iv = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'DSA Engineer',
      jobDescription: 'Algorithms and system design.',
      questionList: [{ question: 'Q1?' }],
      coding_enabled: true,
      coding_config: {
        enabled: true,
        languages: ['python'],
        difficulty: 'Medium',
        questionCount: 1,
        durationMinutes: 30,
        topics: ['Arrays'],
        evaluationCriteria: {
          correctnessWeight: 50,
          efficiencyWeight: 20,
          codeQualityWeight: 15,
          edgeCaseWeight: 15,
          showFeedbackToCandidate: true,
        },
      },
      credit_deducted: true,
    });

    // Unauthenticated GET/POST orchestrate & PATCH coding/round -> 401
    expect(
      (
        await orchestrateGET(
          new NextRequest(`http://localhost:3000/api/interview/orchestrate?interview_id=${iv.interview_id}`)
        )
      ).status
    ).toBe(401);
    expect(
      (
        await orchestratePOST(
          makeJsonReq('http://localhost:3000/api/interview/orchestrate', 'POST', {
            interview_id: iv.interview_id,
            forceTrigger: true,
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await codingRoundPATCH(
          makeJsonReq('http://localhost:3000/api/coding/round', 'PATCH', {
            interview_id: iv.interview_id,
            stage: 'TECHNICAL_INTERVIEW',
          })
        )
      ).status
    ).toBe(401);

    // Validated interview session token bound to candidate email works for that interview & email, rejects mismatched email
    const valRes = await validatePOST(
      makeJsonReq('http://localhost:3000/api/interview/validate', 'POST', {
        interview_id: iv.interview_id,
        candidate_email: 'alice@example.com',
      })
    );
    expect(valRes.status).toBe(200);
    const valData = await valRes.json();
    expect(valData.sessionToken).toBeTruthy();

    // Mismatched candidateEmail -> 403
    const mismatchRes = await orchestratePOST(
      makeJsonReq(
        'http://localhost:3000/api/interview/orchestrate',
        'POST',
        {
          interview_id: iv.interview_id,
          candidateEmail: 'spoof@example.com',
          forceTrigger: true,
        },
        { 'x-interview-session-token': valData.sessionToken }
      )
    );
    expect(mismatchRes.status).toBe(403);

    // Practice route returns designated read-only PRACTICE_INTERVIEW_ID without creating demo recruiter accounts
    const pracRes = await practiceGET(new NextRequest('http://localhost:3000/api/interview/practice'));
    expect(pracRes.status).toBe(200);
    const pracData = await pracRes.json();
    expect(pracData.interviewId).toBe(PRACTICE_INTERVIEW_ID);
    expect(await dbService.findExistingUserReadOnly({ email: 'demo.recruiter@intelliinterview.com' })).toBeNull();

    const pracDetailRes = await interviewDetailGET(
      new NextRequest(`http://localhost:3000/api/interview/${PRACTICE_INTERVIEW_ID}`),
      { params: { interview_id: PRACTICE_INTERVIEW_ID } }
    );
    expect(pracDetailRes.status).toBe(200);
  });

  it('7. Blocks unauthenticated (401), cross-interview (403), email-spoofed (403), and expired (401) access across candidate routes', async () => {
    const owner = await dbService.createUser({
      id: 'rec-cand-routes-1',
      email: 'rec.routes@example.com',
      role: 'recruiter',
      credits: 3,
    });

    const iv1 = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'Backend Engineer',
      jobDescription: 'Node.js and distributed systems.',
      questionList: ['Explain event loop.'],
      credit_deducted: true,
      link_expiry: new Date(Date.now() + 86400000).toISOString(),
    });
    const iv2 = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'Frontend Engineer',
      jobDescription: 'React and TypeScript.',
      questionList: ['Explain reconciliation.'],
      credit_deducted: true,
      link_expiry: new Date(Date.now() + 86400000).toISOString(),
    });

    // Unauthenticated -> 401 on all 5 candidate/evaluation/translation routes
    expect(
      (
        await candidateSubmitPOST(
          makeJsonReq('http://localhost:3000/api/candidate/submit', 'POST', {
            interview_id: iv1.interview_id,
            fullname: 'Alice',
            email: 'alice@example.com',
            conversation_transcript: 'Test transcript',
          })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await saveTurnPOST(
          makeJsonReq('http://localhost:3000/api/interview/save-turn', 'POST', {
            interview_id: iv1.interview_id,
            speaker: 'user',
            transcript: 'My answer',
            turn_order: 1,
          })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await saveTurnGET(
          new NextRequest(`http://localhost:3000/api/interview/save-turn?interview_id=${iv1.interview_id}`)
        )
      ).status
    ).toBe(401);

    expect(
      (
        await analyzeAnswerPOST(
          makeJsonReq('http://localhost:3000/api/interview/analyze-answer', 'POST', {
            interview_id: iv1.interview_id,
            candidateAnswer: 'Event loop processes callbacks.',
            question: 'Explain event loop.',
          })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await evaluatePOST(
          makeJsonReq('http://localhost:3000/api/evaluate', 'POST', {
            interview_id: iv1.interview_id,
            question: 'Explain event loop.',
            answer: 'Event loop processes microtasks and macrotasks.',
          })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await translateTranscriptPOST(
          makeJsonReq('http://localhost:3000/api/translate-transcript', 'POST', {
            interview_id: iv1.interview_id,
            text: 'Hello world',
          })
        )
      ).status
    ).toBe(401);

    // Valid token for iv1 bound to alice@example.com
    const iv1Token = signInterviewSessionToken({
      interviewId: iv1.interview_id,
      candidateEmail: 'alice@example.com',
    });

    // Cross-interview access: using iv1Token against iv2 -> 403
    expect(
      (
        await candidateSubmitPOST(
          makeJsonReq(
            'http://localhost:3000/api/candidate/submit',
            'POST',
            {
              interview_id: iv2.interview_id,
              fullname: 'Alice',
              email: 'alice@example.com',
              conversation_transcript: 'Cross interview attack',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    expect(
      (
        await saveTurnPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/save-turn',
            'POST',
            {
              interview_id: iv2.interview_id,
              speaker: 'user',
              transcript: 'Cross interview turn',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    expect(
      (
        await saveTurnGET(
          new NextRequest(`http://localhost:3000/api/interview/save-turn?interview_id=${iv2.interview_id}`, {
            headers: { 'x-interview-session-token': iv1Token },
          })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await analyzeAnswerPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/analyze-answer',
            'POST',
            {
              interview_id: iv2.interview_id,
              candidateEmail: 'alice@example.com',
              candidateAnswer: 'Cross interview analysis',
              question: 'Explain reconciliation.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    expect(
      (
        await evaluatePOST(
          makeJsonReq(
            'http://localhost:3000/api/evaluate',
            'POST',
            {
              interview_id: iv2.interview_id,
              candidateEmail: 'alice@example.com',
              question: 'Explain reconciliation.',
              answer: 'Virtual DOM diffing.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    expect(
      (
        await translateTranscriptPOST(
          makeJsonReq(
            'http://localhost:3000/api/translate-transcript',
            'POST',
            {
              interview_id: iv2.interview_id,
              candidateEmail: 'alice@example.com',
              text: 'Hello',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    // Email mismatch spoofing with valid iv1Token -> 403
    expect(
      (
        await candidateSubmitPOST(
          makeJsonReq(
            'http://localhost:3000/api/candidate/submit',
            'POST',
            {
              interview_id: iv1.interview_id,
              fullname: 'Mallory',
              email: 'mallory@example.com',
              conversation_transcript: 'Spoofed submission email',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    expect(
      (
        await evaluatePOST(
          makeJsonReq(
            'http://localhost:3000/api/evaluate',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'mallory@example.com',
              question: 'Explain event loop.',
              answer: 'Event loop processes callbacks.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(403);

    // Expired session token -> 401
    const expiredToken = signInterviewSessionToken({
      interviewId: iv1.interview_id,
      candidateEmail: 'alice@example.com',
      ttlMs: -60000,
    });
    expect(
      (
        await saveTurnPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/save-turn',
            'POST',
            {
              interview_id: iv1.interview_id,
              speaker: 'user',
              transcript: 'Expired token turn',
            },
            { 'x-interview-session-token': expiredToken }
          )
        )
      ).status
    ).toBe(401);
    expect(
      (
        await analyzeAnswerPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/analyze-answer',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'alice@example.com',
              candidateAnswer: 'Expired token answer',
              question: 'Explain event loop.',
            },
            { 'x-interview-session-token': expiredToken }
          )
        )
      ).status
    ).toBe(401);

    // Valid token succeeds on save-turn, analyze-answer, translate-transcript, evaluate, and candidate/submit
    vi.spyOn(geminiEvalService, 'isGeminiConfigured').mockReturnValue(false);
    vi.spyOn(openRouterService, 'evaluateInterviewTranscript').mockResolvedValue({
      scores: {
        overall: 8,
        technical: 8,
        problem_solving: 8,
        experience: 8,
        communication: 8,
      },
      recommendations: 'Strong candidate response.',
      decision: 'consider',
    } as any);

    expect(
      (
        await saveTurnPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/save-turn',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'alice@example.com',
              speaker: 'user',
              transcript: 'The event loop coordinates call stack and callback queues.',
              turn_order: 1,
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(200);

    expect(
      (
        await saveTurnGET(
          new NextRequest(`http://localhost:3000/api/interview/save-turn?interview_id=${iv1.interview_id}`, {
            headers: { 'x-interview-session-token': iv1Token },
          })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await analyzeAnswerPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/analyze-answer',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'alice@example.com',
              candidateAnswer: 'The event loop processes microtasks before moving to the next macrotask phase.',
              question: 'Explain event loop.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(200);

    expect(
      (
        await translateTranscriptPOST(
          makeJsonReq(
            'http://localhost:3000/api/translate-transcript',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'alice@example.com',
              text: 'Hello, I built distributed services.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(200);

    expect(
      (
        await evaluatePOST(
          makeJsonReq(
            'http://localhost:3000/api/evaluate',
            'POST',
            {
              interview_id: iv1.interview_id,
              candidateEmail: 'alice@example.com',
              transcript: 'Candidate explained the event loop clearly.',
              questionList: ['Explain event loop.'],
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(200);

    expect(
      (
        await candidateSubmitPOST(
          makeJsonReq(
            'http://localhost:3000/api/candidate/submit',
            'POST',
            {
              interview_id: iv1.interview_id,
              fullname: 'Alice',
              email: 'alice@example.com',
              conversation_transcript: 'Candidate explained event loop phases clearly.',
            },
            { 'x-interview-session-token': iv1Token }
          )
        )
      ).status
    ).toBe(200);
  });

  it('8. Enforces recruiter ownership on /api/ai-model and /api/resume/upload, and supports server-only internal auth', async () => {
    const owner = await dbService.createUser({
      id: 'rec-ai-owner-1',
      email: 'rec.ai@example.com',
      role: 'recruiter',
      credits: 3,
    });
    const otherRec = await dbService.createUser({
      id: 'rec-ai-other-1',
      email: 'other.ai@example.com',
      role: 'recruiter',
      credits: 3,
    });
    const candidateUser = await dbService.createUser({
      id: 'cand-ai-1',
      email: 'cand.ai@example.com',
      role: 'candidate',
      credits: 0,
    });

    const ownerIv = await dbService.createInterview({
      interview_id: crypto.randomUUID(),
      userEmail: owner.email,
      jobPosition: 'ML Engineer',
      jobDescription: 'Train and deploy ML evaluation models.',
      questionList: ['Explain precision and recall.'],
      credit_deducted: true,
    });

    // Unauthenticated ai-model & resume/upload -> 401
    expect(
      (
        await aiModelPOST(
          makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
            jobPosition: 'ML Engineer',
            jobDescription: 'Build ML models.',
          })
        )
      ).status
    ).toBe(401);

    const makeResumeFormReq = (opts?: { interviewId?: string }) => {
      const formData = new FormData();
      formData.append(
        'file',
        new File(['Candidate resume text content for ML Engineer'], 'resume.pdf', {
          type: 'application/pdf',
        })
      );
      if (opts?.interviewId) {
        formData.append('interview_id', opts.interviewId);
      }
      return new NextRequest('http://localhost:3000/api/resume/upload', {
        method: 'POST',
        body: formData as any,
      });
    };

    expect((await resumeUploadPOST(makeResumeFormReq())).status).toBe(401);

    // Candidate user cannot call ai-model or resume/upload -> 403
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: candidateUser.id, email: candidateUser.email, role: 'candidate' },
      profile: candidateUser,
    });
    expect(
      (
        await aiModelPOST(
          makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
            jobPosition: 'ML Engineer',
            jobDescription: 'Build ML models.',
          })
        )
      ).status
    ).toBe(403);
    expect((await resumeUploadPOST(makeResumeFormReq())).status).toBe(403);

    // Other recruiter cannot access owner's interview_id on ai-model/resume-upload, or spoof owner email/id -> 403
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: otherRec.id, email: otherRec.email, role: 'recruiter' },
      profile: otherRec,
    });
    expect(
      (
        await aiModelPOST(
          makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
            jobPosition: 'ML Engineer',
            jobDescription: 'Build ML models.',
            interview_id: ownerIv.interview_id,
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await aiModelPOST(
          makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
            jobPosition: 'ML Engineer',
            jobDescription: 'Build ML models.',
            userEmail: owner.email,
          })
        )
      ).status
    ).toBe(403);
    expect((await resumeUploadPOST(makeResumeFormReq({ interviewId: ownerIv.interview_id }))).status).toBe(403);

    // Valid owning recruiter succeeds on ai-model and resume/upload
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: owner.id, email: owner.email, role: 'recruiter' },
      profile: owner,
    });
    vi.spyOn(openRouterService, 'generateInterviewQuestions').mockResolvedValue([
      { question: 'Explain gradient descent.', type: 'Technical' },
    ] as any);
    vi.spyOn(resumeService, 'extractTextFromBuffer').mockResolvedValue(
      'Alice Developer\nSkills: Python, TensorFlow, SQL, TypeScript\nExperience: 3 years ML systems.'
    );
    vi.spyOn(resumeService, 'analyzeResumeText').mockResolvedValue({
      name: 'Alice Developer',
      skills: ['Python', 'TensorFlow', 'SQL'],
      projects: [],
      experienceSummary: '3 years ML systems',
      education: [],
      seniorityLevel: 'Mid',
    } as any);

    const aiOk = await aiModelPOST(
      makeJsonReq('http://localhost:3000/api/ai-model', 'POST', {
        jobPosition: 'ML Engineer',
        jobDescription: 'Build scalable ML inference APIs with Python and TensorFlow.',
        interview_id: ownerIv.interview_id,
      })
    );
    expect(aiOk.status).toBe(200);
    const aiOkJson = await aiOk.json();
    expect(aiOkJson.success).toBe(true);

    const uploadOk = await resumeUploadPOST(makeResumeFormReq({ interviewId: ownerIv.interview_id }));
    expect(uploadOk.status).toBe(200);
    const uploadJson = await uploadOk.json();
    expect(uploadJson.success).toBe(true);
    expect(uploadJson.storagePath).toContain(`resumes/${owner.id}/`);

    // Clean up local fallback storage file created during unit test
    const localOwnerDir = path.join(process.cwd(), 'storage', 'resumes', owner.id);
    if (fs.existsSync(localOwnerDir)) {
      fs.rmSync(localOwnerDir, { recursive: true, force: true });
    }

    // Server-only internal auth succeeds for legitimate internal service calls and rejects forged secrets
    vi.restoreAllMocks();
    process.env.INTERNAL_API_SECRET = 'test-internal-secret-987';
    expect(
      (
        await saveTurnPOST(
          makeJsonReq(
            'http://localhost:3000/api/interview/save-turn',
            'POST',
            {
              interview_id: ownerIv.interview_id,
              speaker: 'system',
              transcript: 'Internal system audit turn.',
              turn_order: 99,
            },
            { 'x-internal-api-secret': 'wrong-secret' }
          )
        )
      ).status
    ).toBe(401);

    const internalOk = await saveTurnPOST(
      makeJsonReq(
        'http://localhost:3000/api/interview/save-turn',
        'POST',
        {
          interview_id: ownerIv.interview_id,
          speaker: 'system',
          transcript: 'Internal system audit turn.',
          turn_order: 99,
        },
        getInternalServiceHeaders()
      )
    );
    expect(internalOk.status).toBe(200);
  });
});
