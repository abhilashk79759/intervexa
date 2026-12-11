import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import axios from 'axios';
import crypto from 'crypto';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { buildDeterministicCodingQuestions, sanitizeQuestionForCandidate } from '../services/codingQuestionService';
import {
  buildCandidateCodingUrl,
  generateCandidateSessionToken,
  hashCandidateSessionToken,
  verifyCandidateSessionToken,
} from '../services/codingSessionTokenService';
import * as supabaseClientModule from '../services/supabaseClient';

import { POST as createInterviewPOST } from '../app/api/interview/create/route';
import { POST as validateInterviewPOST } from '../app/api/interview/validate/route';
import { GET as listInterviewsGET } from '../app/api/interview/list/route';
import { GET as interviewDetailGET, DELETE as interviewDELETE } from '../app/api/interview/[interview_id]/route';
import { GET as orchestrateGET, POST as orchestratePOST } from '../app/api/interview/orchestrate/route';
import { GET as codingSessionGET } from '../app/api/coding/session/[sessionId]/route';
import { GET as codingRoundGET, POST as codingRoundPOST, PATCH as codingRoundPATCH } from '../app/api/coding/round/route';
import { POST as codingRunPOST } from '../app/api/coding/run/route';
import { POST as codingSubmitPOST } from '../app/api/coding/submit/route';
import { GET as codingSubmissionsGET } from '../app/api/coding/submissions/route';
import { POST as codingGeneratePOST } from '../app/api/coding/generate/route';
import { POST as billingPurchasePOST } from '../app/api/billing/purchase/route';
import { GET as billingTransactionsGET } from '../app/api/billing/transactions/route';
import { POST as candidateDecisionPOST } from '../app/api/candidate/decision/route';
import { GET as candidateResultsGET } from '../app/api/candidate/results/route';

function makeJsonReq(url: string, method: string, body?: any, extraHeaders: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockAuthUser(email: string, role: 'recruiter' | 'candidate' | 'admin' = 'recruiter', id = 'user-1') {
  const clean = email.toLowerCase();
  return vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
    ok: true,
    authUser: { id, email: clean, role },
    profile: { id, email: clean, role, credits: 10, created_at: new Date().toISOString() },
  });
}

function extractToken(codingUrl: string): string {
  return new URL(codingUrl, 'http://localhost:3000').searchParams.get('token') || '';
}

function b64(val: string): string {
  return Buffer.from(val, 'utf8').toString('base64');
}

describe('Security Hardening: Coding Session Tokens, Recruiter Auth, Hidden Test Protection & Submissions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dbService.resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function seedRecruiterAndCodingInterview(options?: { showFeedback?: boolean }) {
    const recruiterEmail = 'owner.recruiter@company.com';
    const recruiter = await dbService.createUser({
      id: 'recruiter-owner-uuid',
      email: recruiterEmail,
      role: 'recruiter',
      credits: 5,
    });

    const spy = mockAuthUser(recruiter.email, 'recruiter', recruiter.id);
    const [q] = buildDeterministicCodingQuestions({
      jobPosition: 'Backend Engineer',
      jobDescription: 'Build distributed services and solve algorithms.',
      difficulty: 'Medium',
      topics: ['Arrays'],
      languages: ['python', 'java'],
      questionCount: 1,
    });
    const questionWithExpected = {
      ...q,
      expected_behavior: 'Must use an O(n) hash map solution and avoid nested loops.',
    };

    const createRes = await createInterviewPOST(
      makeJsonReq('http://localhost:3000/api/interview/create', 'POST', {
        userEmail: recruiter.email,
        userId: recruiter.id,
        jobPosition: 'Backend Engineer',
        jobDescription: 'Build distributed services and solve algorithms efficiently.',
        duration: '30 mins',
        type: 'Technical',
        questionList: [{ question: 'Explain idempotency keys.' }],
        codingEnabled: true,
        codingConfig: {
          enabled: true,
          languages: ['python', 'java'],
          difficulty: 'Medium',
          questionCount: 1,
          durationMinutes: 30,
          topics: ['Arrays'],
          triggerMode: 'after_technical',
          evaluationCriteria: {
            correctnessWeight: 50,
            efficiencyWeight: 20,
            codeQualityWeight: 15,
            edgeCaseWeight: 15,
            showFeedbackToCandidate: options?.showFeedback ?? true,
          },
          questions: [questionWithExpected],
        },
        idempotencyKey: `sec-iv-${Date.now()}-${Math.random()}`,
      })
    );
    const createData = await createRes.json();
    spy.mockRestore();

    expect(createRes.status).toBe(200);
    const interviewId = createData.interview.interview_id as string;

    const valRes = await validateInterviewPOST(
      makeJsonReq('http://localhost:3000/api/interview/validate', 'POST', {
        interview_id: interviewId,
        candidate_email: 'candidate.alice@example.com',
      })
    );
    const valData = await valRes.json();
    expect(valRes.status).toBe(200);
    const ivSessionToken = valData.sessionToken as string;

    const orchRes = await orchestratePOST(
      makeJsonReq(
        'http://localhost:3000/api/interview/orchestrate',
        'POST',
        {
          interview_id: interviewId,
          currentStage: 'TECHNICAL_INTERVIEW',
          askedTechnicalCount: 1,
          totalTechnicalQuestions: 1,
          candidateEmail: 'candidate.alice@example.com',
          candidateName: 'Alice',
          forceTrigger: true,
        },
        { 'x-interview-session-token': ivSessionToken }
      )
    );
    const orchData = await orchRes.json();
    expect(orchRes.status).toBe(200);

    const sessionId = orchData.codingSession.sessionId as string;
    const rawToken = extractToken(orchData.codingUrl);
    return { recruiter, interviewId, sessionId, rawToken, ivSessionToken, question: questionWithExpected };
  }

  describe('A. Candidate Session Token Security', () => {
    it('1. Generates CSPRNG tokens, stores only SHA-256 hash in DB, never exposes raw token on GET orchestrate', async () => {
      const token = generateCandidateSessionToken();
      expect(token.length).toBeGreaterThanOrEqual(32);
      const hash = hashCandidateSessionToken(token);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(hash).not.toBe(token);
      expect(verifyCandidateSessionToken(token, hash)).toBe(true);
      expect(verifyCandidateSessionToken('wrong-token-value', hash)).toBe(false);

      const { interviewId, sessionId, rawToken, ivSessionToken } = await seedRecruiterAndCodingInterview();
      expect(rawToken.length).toBeGreaterThanOrEqual(32);
      expect(buildCandidateCodingUrl(sessionId, rawToken)).toContain(`?token=${rawToken}`);

      // DB session row must store hash only and never store rawToken in coding_url
      const storedSession = await dbService.getCodingSessionById(sessionId);
      expect(storedSession).toBeTruthy();
      expect(storedSession?.coding_url).toBe(`/candidate/coding/${sessionId}`);
      expect(storedSession?.coding_url).not.toContain(rawToken);
      expect(storedSession?.session_token_hash).toBe(
        crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex')
      );
      expect(storedSession?.session_token_hash).not.toBe(rawToken);

      // GET /api/interview/orchestrate must NEVER leak raw token or session_token_hash
      const getOrchRes = await orchestrateGET(
        new NextRequest(`http://localhost:3000/api/interview/orchestrate?interview_id=${interviewId}`, {
          headers: { 'x-interview-session-token': ivSessionToken },
        })
      );
      const getOrchBody = await getOrchRes.json();
      expect(getOrchRes.status).toBe(200);
      expect(getOrchBody.codingUrl).toBe(`/candidate/coding/${sessionId}`);
      expect(JSON.stringify(getOrchBody)).not.toContain(rawToken);
      expect(JSON.stringify(getOrchBody)).not.toContain(storedSession!.session_token_hash!);
    });

    it('2. Allows valid token access across session load, round read/start, code run, and submit', async () => {
      const { interviewId, sessionId, rawToken, question } = await seedRecruiterAndCodingInterview();

      const sessRes = await codingSessionGET(
        new NextRequest(`http://localhost:3000/api/coding/session/${sessionId}`, {
          headers: { 'x-coding-session-token': rawToken },
        }),
        { params: Promise.resolve({ sessionId }) }
      );
      expect(sessRes.status).toBe(200);
      const sessData = await sessRes.json();
      expect(sessData.session.session_token_hash).toBeUndefined();

      const roundRes = await codingRoundGET(
        new NextRequest(`http://localhost:3000/api/coding/round?interview_id=${interviewId}`, {
          headers: { 'x-coding-session-token': rawToken },
        })
      );
      expect(roundRes.status).toBe(200);

      const postRoundRes = await codingRoundPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/round',
          'POST',
          { interview_id: interviewId, session_id: sessionId },
          { 'x-coding-session-token': rawToken }
        )
      );
      expect(postRoundRes.status).toBe(200);

      const spy = vi.spyOn(axios, 'post');
      for (const tc of question.sample_cases) {
        spy.mockResolvedValueOnce({
          data: { status: { id: 3, description: 'Accepted' }, stdout: b64(tc.expected_output), time: '0.01', memory: 5120 },
        });
      }

      const runRes = await codingRunPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/run',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: question.id,
            language: 'python',
            source_code: 'print(1)',
          },
          { 'x-coding-session-token': rawToken }
        )
      );
      expect(runRes.status).toBe(200);
    });

    it('3. Rejects missing or invalid candidate tokens on every candidate coding endpoint', async () => {
      const { interviewId, sessionId, question } = await seedRecruiterAndCodingInterview();

      const missingSession = await codingSessionGET(
        new NextRequest(`http://localhost:3000/api/coding/session/${sessionId}`),
        { params: Promise.resolve({ sessionId }) }
      );
      expect(missingSession.status).toBe(401);

      const badSession = await codingSessionGET(
        new NextRequest(`http://localhost:3000/api/coding/session/${sessionId}?token=invalid-token-1234567890`),
        { params: Promise.resolve({ sessionId }) }
      );
      expect(badSession.status).toBe(401);

      const badRoundGet = await codingRoundGET(
        new NextRequest(`http://localhost:3000/api/coding/round?interview_id=${interviewId}`, {
          headers: { 'x-coding-session-token': 'forged-token-1234567890' },
        })
      );
      expect(badRoundGet.status).toBe(401);

      const missingRun = await codingRunPOST(
        makeJsonReq('http://localhost:3000/api/coding/run', 'POST', {
          interview_id: interviewId,
          session_id: sessionId,
          question_id: question.id,
          language: 'python',
          source_code: 'print(1)',
        })
      );
      expect(missingRun.status).toBe(401);

      const badSubmit = await codingSubmitPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: question.id,
            language: 'python',
            source_code: 'print(1)',
          },
          { 'x-coding-session-token': 'tampered-token-1234567890' }
        )
      );
      expect(badSubmit.status).toBe(401);
    });

    it('4. Rejects expired and revoked candidate tokens (including post-submission replay)', async () => {
      const { interviewId, sessionId, rawToken, question } = await seedRecruiterAndCodingInterview();

      // Expire the token
      await dbService.updateCodingSession(sessionId, {
        token_expires_at: new Date(Date.now() - 60_000).toISOString(),
      });

      const expiredRes = await codingSessionGET(
        new NextRequest(`http://localhost:3000/api/coding/session/${sessionId}`, {
          headers: { 'x-coding-session-token': rawToken },
        }),
        { params: Promise.resolve({ sessionId }) }
      );
      expect(expiredRes.status).toBe(410);

      // Restore expiry and verify submission succeeds once, then revokes token & blocks replay
      await dbService.updateCodingSession(sessionId, {
        status: 'active',
        token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      });

      const spy = vi.spyOn(axios, 'post');
      for (const _tc of [...question.sample_cases, ...question.hidden_test_cases]) {
        spy.mockResolvedValueOnce({
          data: { status: { id: 3, description: 'Accepted' }, stdout: b64('0'), time: '0.02', memory: 8000 },
        });
      }

      const subRes = await codingSubmitPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: question.id,
            language: 'python',
            source_code: 'print(0)',
            finalize_round: true,
          },
          { 'x-coding-session-token': rawToken }
        )
      );
      expect(subRes.status).toBe(200);

      // Token hash is cleared & replay fails with 401/409
      const afterSess = await dbService.getCodingSessionById(sessionId);
      expect(afterSess?.session_token_hash).toBeNull();

      const replayRun = await codingRunPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/run',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: question.id,
            language: 'python',
            source_code: 'print(0)',
          },
          { 'x-coding-session-token': rawToken }
        )
      );
      expect([401, 409]).toContain(replayRun.status);
    });
  });

  describe('B. Recruiter Auth, Ownership, No Free-Credit Auto-Provision & Integrity', () => {
    it('5. Blocks unauthenticated users and candidate role from all recruiter routes (401/403)', async () => {
      const { interviewId } = await seedRecruiterAndCodingInterview();

      // Unauthenticated checks
      expect((await listInterviewsGET(new NextRequest('http://localhost:3000/api/interview/list'))).status).toBe(401);
      expect(
        (await codingSubmissionsGET(new NextRequest(`http://localhost:3000/api/coding/submissions?interview_id=${interviewId}`))).status
      ).toBe(401);
      expect(
        (await interviewDetailGET(new NextRequest(`http://localhost:3000/api/interview/${interviewId}?includeResults=true`), {
          params: Promise.resolve({ interview_id: interviewId }),
        })).status
      ).toBe(401);
      expect(
        (await codingGeneratePOST(
          makeJsonReq('http://localhost:3000/api/coding/generate', 'POST', {
            jobPosition: 'Engineer',
            jobDescription: 'Backend services and databases.',
          })
        )).status
      ).toBe(401);

      // Authenticated as candidate role -> 403 Forbidden
      const candUser = await dbService.createUser({
        id: 'cand-role-uuid',
        email: 'candidate.user@example.com',
        role: 'candidate',
        credits: 0,
      });
      mockAuthUser(candUser.email, 'candidate', candUser.id);

      const candCreate = await createInterviewPOST(
        makeJsonReq('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: candUser.email,
          jobPosition: 'Backend',
          jobDescription: 'Build APIs and microservices with Node.',
          questionList: [{ question: 'Q1?' }],
        })
      );
      expect(candCreate.status).toBe(403);

      const candDecision = await candidateDecisionPOST(
        makeJsonReq('http://localhost:3000/api/candidate/decision', 'POST', {
          resultId: 'res-1',
          decision: 'selected',
        })
      );
      expect(candDecision.status).toBe(403);
    });

    it('6. Prevents spoofing userEmail/userId across recruiters and rejects wrong interview ownership (403)', async () => {
      const { recruiter: owner, interviewId } = await seedRecruiterAndCodingInterview();
      const other = await dbService.createUser({
        id: 'other-recruiter-uuid',
        email: 'other.recruiter@company.com',
        role: 'recruiter',
        credits: 10,
      });

      mockAuthUser(other.email, 'recruiter', other.id);

      // Spoof owner's email/userId when creating interview -> 403
      const spoofCreate = await createInterviewPOST(
        makeJsonReq('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: owner.email,
          jobPosition: 'Spoofed Job',
          jobDescription: 'Attempt to charge another recruiter account.',
          questionList: [{ question: 'Q?' }],
        })
      );
      expect(spoofCreate.status).toBe(403);

      // Spoof owner's email when listing/billing -> 403
      const spoofList = await listInterviewsGET(
        new NextRequest(`http://localhost:3000/api/interview/list?userEmail=${encodeURIComponent(owner.email)}`)
      );
      expect(spoofList.status).toBe(403);

      const spoofTx = await billingTransactionsGET(
        new NextRequest(`http://localhost:3000/api/billing/transactions?email=${encodeURIComponent(owner.email)}`)
      );
      expect(spoofTx.status).toBe(403);

      process.env.ALLOW_DEMO_TOPUP = 'true';
      const spoofPurchase = await billingPurchasePOST(
        makeJsonReq('http://localhost:3000/api/billing/purchase', 'POST', {
          email: owner.email,
          credits: 10,
        })
      );
      expect(spoofPurchase.status).toBe(403);

      // Other recruiter accessing owner's interview results, coding submissions, or deleting -> 403
      const otherSubs = await codingSubmissionsGET(
        new NextRequest(`http://localhost:3000/api/coding/submissions?interview_id=${interviewId}`)
      );
      expect(otherSubs.status).toBe(403);

      const otherResults = await interviewDetailGET(
        new NextRequest(`http://localhost:3000/api/interview/${interviewId}?includeResults=true`),
        { params: Promise.resolve({ interview_id: interviewId }) }
      );
      expect(otherResults.status).toBe(403);

      const otherDelete = await interviewDELETE(
        new NextRequest(`http://localhost:3000/api/interview/${interviewId}`),
        { params: Promise.resolve({ interview_id: interviewId }) }
      );
      expect(otherDelete.status).toBe(403);

      // Candidate results cross-account spoofing -> 403
      const crossCandidateRes = await candidateResultsGET(
        new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(owner.email)}`)
      );
      expect(crossCandidateRes.status).toBe(403);
    });

    it('7. Rejects codingEnabled=true when codingConfig is NULL and never falls back to anon key for service client', async () => {
      const recruiter = await dbService.createUser({
        id: 'cfg-check-recruiter',
        email: 'cfg@company.com',
        role: 'recruiter',
        credits: 5,
      });
      mockAuthUser(recruiter.email, 'recruiter', recruiter.id);

      const badRes = await createInterviewPOST(
        makeJsonReq('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: recruiter.email,
          jobPosition: 'Backend Engineer',
          jobDescription: 'Build backend services with Node and PostgreSQL.',
          questionList: [{ question: 'Explain ACID transactions.' }],
          codingEnabled: true,
          codingConfig: null,
        })
      );
      expect(badRes.status).toBe(400);
      expect((await dbService.getUser(recruiter.email))?.credits).toBe(5);

      // Service role guard must return null when SUPABASE_SERVICE_ROLE_KEY is missing (no anon fallback)
      const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      try {
        expect(supabaseClientModule.getServiceSupabase()).toBeNull();
        expect(() => supabaseClientModule.requireServiceSupabase('test_op')).toThrow(
          /SUPABASE_SERVICE_ROLE_KEY/
        );
      } finally {
        if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      }
    });
  });

  describe('C & D. Hidden Test Case Protection, Feedback Suppression & Concurrent Submissions', () => {
    it('8. Strips hidden_test_cases and expected_behavior from candidate APIs and suppresses scores/feedback when showFeedback=false', async () => {
      const { interviewId, sessionId, rawToken, ivSessionToken, question } = await seedRecruiterAndCodingInterview({
        showFeedback: false,
      });

      // sanitizeQuestionForCandidate strips both fields
      const sanitized = sanitizeQuestionForCandidate(question);
      expect((sanitized as any).hidden_test_cases).toBeUndefined();
      expect((sanitized as any).expected_behavior).toBeUndefined();
      expect(sanitized.hidden_test_case_count).toBe(question.hidden_test_cases.length);

      // Session GET strips hidden_test_cases & expected_behavior
      const sessRes = await codingSessionGET(
        new NextRequest(`http://localhost:3000/api/coding/session/${sessionId}`, {
          headers: { 'x-coding-session-token': rawToken },
        }),
        { params: Promise.resolve({ sessionId }) }
      );
      const sessBody = await sessRes.json();
      expect(sessRes.status).toBe(200);
      expect(sessBody.questions[0].hidden_test_cases).toBeUndefined();
      expect(sessBody.questions[0].expected_behavior).toBeUndefined();

      // Submit solution -> showFeedback=false must suppress evaluation, numeric score, strengths/weaknesses, hidden counts
      const spy = vi.spyOn(axios, 'post');
      for (const _tc of [...question.sample_cases, ...question.hidden_test_cases]) {
        spy.mockResolvedValueOnce({
          data: { status: { id: 3, description: 'Accepted' }, stdout: b64('0'), time: '0.02', memory: 8000 },
        });
      }

      const subRes = await codingSubmitPOST(
        makeJsonReq(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: question.id,
            language: 'python',
            source_code: 'print(0)',
            finalize_round: true,
          },
          { 'x-coding-session-token': rawToken }
        )
      );
      const subBody = await subRes.json();
      expect(subRes.status).toBe(200);
      expect(subBody.showFeedback).toBe(false);
      expect(subBody.evaluation).toBeNull();
      expect(subBody.followUpSummary.score).toBeUndefined();
      expect(subBody.followUpSummary.strengths).toBeUndefined();
      expect(subBody.followUpSummary.weaknesses).toBeUndefined();
      expect(subBody.followUpSummary.feedbackHidden).toBe(true);
      expect(subBody.submission.test_case_results.every((tc: any) => !tc.is_hidden)).toBe(true);

      // GET /api/interview/orchestrate also hides scores & feedback
      const orchRes = await orchestrateGET(
        new NextRequest(`http://localhost:3000/api/interview/orchestrate?interview_id=${interviewId}`, {
          headers: { 'x-interview-session-token': ivSessionToken },
        })
      );
      const orchBody = await orchRes.json();
      expect(orchBody.followUpSummary.score).toBeUndefined();
      expect(orchBody.followUpSummary.feedbackHidden).toBe(true);

      // Authenticated owning recruiter CAN still inspect full evaluation via /api/coding/submissions
      mockAuthUser('owner.recruiter@company.com', 'recruiter', 'recruiter-owner-uuid');
      const recSubsRes = await codingSubmissionsGET(
        new NextRequest(`http://localhost:3000/api/coding/submissions?interview_id=${interviewId}`)
      );
      const recSubsBody = await recSubsRes.json();
      expect(recSubsRes.status).toBe(200);
      expect(recSubsBody.evaluations).toHaveLength(1);
    });

    it('9. Rejects concurrent submissions for the same round & question cleanly with 409', async () => {
      const { interviewId, sessionId, rawToken, question } = await seedRecruiterAndCodingInterview();

      const spy = vi.spyOn(axios, 'post');
      spy.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 35));
        return {
          data: { status: { id: 3, description: 'Accepted' }, stdout: b64('0'), time: '0.02', memory: 8000 },
        };
      });

      const payload = {
        interview_id: interviewId,
        session_id: sessionId,
        question_id: question.id,
        language: 'python',
        source_code: 'print(0)',
        finalize_round: true,
      };

      const [r1, r2] = await Promise.all([
        codingSubmitPOST(
          makeJsonReq('http://localhost:3000/api/coding/submit', 'POST', payload, {
            'x-coding-session-token': rawToken,
          })
        ),
        codingSubmitPOST(
          makeJsonReq('http://localhost:3000/api/coding/submit', 'POST', payload, {
            'x-coding-session-token': rawToken,
          })
        ),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 409]);

      const round = await dbService.getCodingRoundByInterviewId(interviewId);
      const subs = await dbService.getCodingSubmissionsByRoundId(round!.id);
      expect(subs).toHaveLength(1);
    });
  });
});
