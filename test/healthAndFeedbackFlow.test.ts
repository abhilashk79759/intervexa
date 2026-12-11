import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { GET as healthGET } from '../app/api/health/route';
import { GET as interviewDetailGET } from '../app/api/interview/[interview_id]/route';
import { POST as candidateDecisionPOST } from '../app/api/candidate/decision/route';
import { buildDecisionRequestPayload } from '../services/authClient';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import * as supabaseClientModule from '../services/supabaseClient';

function makeJsonReq(url: string, method: string, body?: Record<string, any>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockAuthUser(
  email: string,
  role: 'recruiter' | 'candidate' | 'admin',
  id: string = crypto.randomUUID()
) {
  const cleanEmail = email.trim().toLowerCase();
  return vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
    ok: true,
    authUser: { id, email: cleanEmail, role },
    profile: {
      id,
      email: cleanEmail,
      role,
      credits: 10,
      created_at: new Date().toISOString(),
    },
  });
}

describe('Health Route Privileged Check & Interview Detail Decision Flow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dbService.resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('GET /api/health', () => {
    it('returns 503 degraded and never falls back to anon client when SUPABASE_SERVICE_ROLE_KEY is missing', async () => {
      vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
      vi.spyOn(supabaseClientModule, 'getServiceSupabase').mockReturnValue(null);

      const anonFromSpy = vi.fn();
      if (supabaseClientModule.supabase) {
        vi.spyOn(supabaseClientModule.supabase, 'from').mockImplementation(anonFromSpy as any);
      }

      const res = await healthGET(new NextRequest('http://localhost:3000/api/health'));
      expect(res.status).toBe(503);

      const body = await res.json();
      expect(body.status).toBe('degraded');
      expect(body.database.configured).toBe(true);
      expect(body.database.reachable).toBe(false);
      expect(body.database.error).toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(anonFromSpy).not.toHaveBeenCalled();
    });

    it('returns 200 healthy when the server-side service-role client probe succeeds', async () => {
      vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
      const limitMock = vi.fn().mockResolvedValue({ data: [{ id: 'u-1' }], error: null });
      const selectMock = vi.fn().mockReturnValue({ limit: limitMock });
      const fromMock = vi.fn().mockReturnValue({ select: selectMock });
      vi.spyOn(supabaseClientModule, 'getServiceSupabase').mockReturnValue({ from: fromMock } as any);

      const res = await healthGET(new NextRequest('http://localhost:3000/api/health'));
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.status).toBe('healthy');
      expect(body.database.configured).toBe(true);
      expect(body.database.reachable).toBe(true);
      expect(body.database.error).toBeUndefined();
      expect(fromMock).toHaveBeenCalledWith('users');
    });

    it('returns 503 degraded when the service-role client probe returns a database error', async () => {
      vi.spyOn(supabaseClientModule, 'isSupabaseConfigured').mockReturnValue(true);
      const limitMock = vi.fn().mockResolvedValue({ data: null, error: { message: 'connection refused' } });
      const selectMock = vi.fn().mockReturnValue({ limit: limitMock });
      const fromMock = vi.fn().mockReturnValue({ select: selectMock });
      vi.spyOn(supabaseClientModule, 'getServiceSupabase').mockReturnValue({ from: fromMock } as any);

      const res = await healthGET(new NextRequest('http://localhost:3000/api/health'));
      expect(res.status).toBe(503);

      const body = await res.json();
      expect(body.status).toBe('degraded');
      expect(body.database.configured).toBe(true);
      expect(body.database.reachable).toBe(false);
      expect(body.database.error).toBe('connection refused');
    });
  });

  describe('Interview Detail Page Decision Flow & FeedbackModal Payload', () => {
    it('removes hardcoded recruiter@demo.com fallback and uses verified auth context email', () => {
      const modalSrc = fs.readFileSync(
        path.resolve(__dirname, '../components/FeedbackModal.tsx'),
        'utf8'
      );
      expect(modalSrc).not.toContain('recruiter@demo.com');
      expect(modalSrc).toContain('useAuth');

      const detailPageSrc = fs.readFileSync(
        path.resolve(__dirname, '../app/recruiter/interviews/[interview_id]/page.tsx'),
        'utf8'
      );
      expect(detailPageSrc).toContain('recruiterEmail={user?.email}');

      const missingEmailPayload = buildDecisionRequestPayload({
        resultId: 'res-123',
        decision: 'selected',
        notes: 'Good',
        authenticatedEmail: undefined,
      });
      expect(missingEmailPayload.recruiterEmail).toBeUndefined();
    });

    it('allows owning recruiter to fetch interview details without result.userEmail and submit decision using verified email', async () => {
      const owner = await dbService.createUser({
        id: crypto.randomUUID(),
        email: 'owning.recruiter@company.com',
        role: 'recruiter',
        credits: 5,
      });

      const interviewId = crypto.randomUUID();
      await dbService.createInterview({
        interview_id: interviewId,
        userEmail: owner.email,
        jobPosition: 'Platform Engineer',
        jobDescription: 'Kubernetes, Terraform, and PostgreSQL reliability.',
        duration: '30 mins',
        type: 'Technical',
        questionList: [{ question: 'Describe connection pooling.' }],
      });

      const submittedResult = await dbService.submitInterviewResult({
        id: crypto.randomUUID(),
        interview_id: interviewId,
        fullname: 'Alex Candidate',
        email: 'alex.candidate@example.com',
        conversation_transcript: 'Candidate answered thoroughly.',
        scores: {
          technical: 9,
          communication: 8,
          problem_solving: 9,
          experience: 8,
          overall: 8.5,
        },
        recommendations: 'Recommend hire.',
        decision: 're-evaluate',
      });

      mockAuthUser(owner.email, 'recruiter', owner.id);

      // Step 1: Interview detail page loads interview + results via ?includeResults=true
      const detailRes = await interviewDetailGET(
        new NextRequest(`http://localhost:3000/api/interview/${interviewId}?includeResults=true`),
        { params: Promise.resolve({ interview_id: interviewId }) }
      );
      expect(detailRes.status).toBe(200);
      const detailData = await detailRes.json();
      expect(detailData.results).toHaveLength(1);
      // Confirm API result row does not carry result.userEmail (the scenario that previously triggered recruiter@demo.com)
      expect(detailData.results[0].userEmail).toBeUndefined();

      // Step 2: FeedbackModal builds payload using authenticated context email (owner.email)
      const payload = buildDecisionRequestPayload({
        resultId: detailData.results[0].id,
        decision: 'selected',
        notes: 'Approved from interview detail view.',
        authenticatedEmail: owner.email,
      });
      expect(payload.recruiterEmail).toBe('owning.recruiter@company.com');

      // Step 3: Submit decision to /api/candidate/decision -> 200 OK
      const decisionRes = await candidateDecisionPOST(
        makeJsonReq('http://localhost:3000/api/candidate/decision', 'POST', payload)
      );
      expect(decisionRes.status).toBe(200);
      const decisionData = await decisionRes.json();
      expect(decisionData.success).toBe(true);
      expect(decisionData.decision).toBe('selected');
      expect(decisionData.decided_by).toBe('owning.recruiter@company.com');

      const updated = await dbService.getInterviewResultById(submittedResult.id!);
      expect(updated?.decision).toBe('selected');
      expect(updated?.recruiter_notes).toBe('Approved from interview detail view.');
    });

    it('allows verified admin to load interview detail results and update decisions with admin email', async () => {
      const owner = await dbService.createUser({
        id: crypto.randomUUID(),
        email: 'recruiter.a@company.com',
        role: 'recruiter',
        credits: 5,
      });
      const admin = await dbService.createUser({
        id: crypto.randomUUID(),
        email: 'admin.user@company.com',
        role: 'admin',
        credits: 0,
      });

      const interviewId = crypto.randomUUID();
      await dbService.createInterview({
        interview_id: interviewId,
        userEmail: owner.email,
        jobPosition: 'ML Engineer',
        jobDescription: 'Production NLP and model serving.',
        duration: '20 mins',
        type: 'Technical',
        questionList: [{ question: 'How do you evaluate precision/recall?' }],
      });

      const submittedResult = await dbService.submitInterviewResult({
        id: crypto.randomUUID(),
        interview_id: interviewId,
        fullname: 'Sam Candidate',
        email: 'sam.candidate@example.com',
        conversation_transcript: 'Detailed ML discussion.',
        scores: {
          technical: 8,
          communication: 8,
          problem_solving: 8,
          experience: 8,
          overall: 8,
        },
        recommendations: 'Solid ML fundamentals.',
        decision: 're-evaluate',
      });

      mockAuthUser(admin.email, 'admin', admin.id);

      const detailRes = await interviewDetailGET(
        new NextRequest(`http://localhost:3000/api/interview/${interviewId}?includeResults=true`),
        { params: Promise.resolve({ interview_id: interviewId }) }
      );
      expect(detailRes.status).toBe(200);
      const detailData = await detailRes.json();

      const payload = buildDecisionRequestPayload({
        resultId: detailData.results[0].id,
        decision: 'rejected',
        notes: 'Admin override decision.',
        authenticatedEmail: admin.email,
      });
      expect(payload.recruiterEmail).toBe('admin.user@company.com');

      const decisionRes = await candidateDecisionPOST(
        makeJsonReq('http://localhost:3000/api/candidate/decision', 'POST', payload)
      );
      expect(decisionRes.status).toBe(200);
      const decisionData = await decisionRes.json();
      expect(decisionData.decided_by).toBe('admin.user@company.com');

      const updated = await dbService.getInterviewResultById(submittedResult.id!);
      expect(updated?.decision).toBe('rejected');
      expect(updated?.decided_by).toBe('admin.user@company.com');
    });

    it('rejects non-owning recruiter on both interview detail GET and candidate decision POST', async () => {
      const owner = await dbService.createUser({
        id: crypto.randomUUID(),
        email: 'owner.one@company.com',
        role: 'recruiter',
        credits: 5,
      });
      const intruder = await dbService.createUser({
        id: crypto.randomUUID(),
        email: 'intruder.two@company.com',
        role: 'recruiter',
        credits: 5,
      });

      const interviewId = crypto.randomUUID();
      await dbService.createInterview({
        interview_id: interviewId,
        userEmail: owner.email,
        jobPosition: 'Security Engineer',
        jobDescription: 'Cloud and application security.',
        duration: '25 mins',
        type: 'Technical',
        questionList: [{ question: 'Explain JWT verification.' }],
      });

      const submittedResult = await dbService.submitInterviewResult({
        id: crypto.randomUUID(),
        interview_id: interviewId,
        fullname: 'Taylor Candidate',
        email: 'taylor@example.com',
        conversation_transcript: 'Transcript',
        scores: {
          technical: 7,
          communication: 7,
          problem_solving: 7,
          experience: 7,
          overall: 7,
        },
        recommendations: 'Needs review.',
        decision: 're-evaluate',
      });

      mockAuthUser(intruder.email, 'recruiter', intruder.id);

      const detailRes = await interviewDetailGET(
        new NextRequest(`http://localhost:3000/api/interview/${interviewId}?includeResults=true`),
        { params: Promise.resolve({ interview_id: interviewId }) }
      );
      expect(detailRes.status).toBe(403);

      const payload = buildDecisionRequestPayload({
        resultId: submittedResult.id!,
        decision: 'selected',
        notes: 'Unauthorized attempt.',
        authenticatedEmail: intruder.email,
      });
      const decisionRes = await candidateDecisionPOST(
        makeJsonReq('http://localhost:3000/api/candidate/decision', 'POST', payload)
      );
      expect(decisionRes.status).toBe(403);
    });
  });
});
