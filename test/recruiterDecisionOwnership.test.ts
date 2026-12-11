import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import crypto from 'crypto';
import { POST as candidateDecisionPOST } from '../app/api/candidate/decision/route';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { InterviewResult } from '../types/database';

function makeDecisionReq(body: Record<string, any>): NextRequest {
  return new NextRequest('http://localhost:3000/api/candidate/decision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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

async function seedInterviewAndResult(ownerEmail: string): Promise<{
  interviewId: string;
  result: InterviewResult;
}> {
  const interviewId = crypto.randomUUID();
  await dbService.createInterview({
    interview_id: interviewId,
    userEmail: ownerEmail,
    jobPosition: 'Backend Software Engineer',
    jobDescription: 'Build secure APIs with PostgreSQL and TypeScript.',
    duration: '15 mins',
    type: 'Technical',
    questionList: [{ question: 'Explain row-level security.' }],
  });

  const result = await dbService.submitInterviewResult({
    id: crypto.randomUUID(),
    interview_id: interviewId,
    fullname: 'Jane Candidate',
    email: 'jane.candidate@example.com',
    conversation_transcript: 'Candidate explained RLS clearly.',
    scores: {
      technical: 8,
      communication: 8,
      problem_solving: 8,
      experience: 7,
      overall: 8,
    },
    recommendations: 'Strong candidate.',
    decision: 're-evaluate',
  });

  return { interviewId, result };
}

describe('POST /api/candidate/decision - Recruiter Ownership Authorization', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dbService.resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows the owning recruiter to update their own candidate decision (case-insensitive email)', async () => {
    const owner = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'owner.recruiter@company.com',
      role: 'recruiter',
      credits: 5,
    });
    const { result } = await seedInterviewAndResult('Owner.Recruiter@Company.com');

    mockAuthUser(owner.email, 'recruiter', owner.id);

    const res = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'selected',
        notes: 'Strong system design answers.',
      })
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.decision).toBe('selected');
    expect(data.recruiter_notes).toBe('Strong system design answers.');
    expect(data.decided_by).toBe('owner.recruiter@company.com');
    expect(data.decided_at).toBeDefined();

    const persisted = await dbService.getInterviewResultById(result.id!);
    expect(persisted?.decision).toBe('selected');
    expect(persisted?.recruiter_notes).toBe('Strong system design answers.');
    expect(persisted?.decided_by).toBe('owner.recruiter@company.com');
  });

  it('rejects another recruiter attempting to update a different recruiter result (403) and leaves record unchanged', async () => {
    const owner = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'real.owner@company.com',
      role: 'recruiter',
      credits: 5,
    });
    const otherRecruiter = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'other.recruiter@company.com',
      role: 'recruiter',
      credits: 5,
    });
    const { result } = await seedInterviewAndResult(owner.email);

    mockAuthUser(otherRecruiter.email, 'recruiter', otherRecruiter.id);

    // Even if body tries to spoof role or owner email, authorization must reject
    const spoofRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'rejected',
        notes: 'Unauthorized override attempt',
        recruiterEmail: owner.email,
        role: 'admin',
      })
    );
    expect(spoofRes.status).toBe(403);

    const directRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'rejected',
        notes: 'Direct cross-recruiter update attempt',
      })
    );
    expect(directRes.status).toBe(403);
    const errBody = await directRes.json();
    expect(errBody.error).toMatch(/forbidden|own/i);

    const persisted = await dbService.getInterviewResultById(result.id!);
    expect(persisted?.decision).toBe('re-evaluate');
    expect(persisted?.decided_by).toBeUndefined();
  });

  it('rejects unauthenticated callers (401) and non-recruiter callers such as candidates (403)', async () => {
    const { result } = await seedInterviewAndResult('owner@company.com');

    // Unauthenticated -> 401
    const unauthRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'selected',
      })
    );
    expect(unauthRes.status).toBe(401);

    // Candidate role (even if spoofing body role/email) -> 403
    const candidateUser = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'jane.candidate@example.com',
      role: 'candidate',
      credits: 0,
    });
    mockAuthUser(candidateUser.email, 'candidate', candidateUser.id);

    const candRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'selected',
        role: 'recruiter',
        recruiterEmail: 'owner@company.com',
      })
    );
    expect(candRes.status).toBe(403);

    const persisted = await dbService.getInterviewResultById(result.id!);
    expect(persisted?.decision).toBe('re-evaluate');
  });

  it('allows verified admin users to update decisions per existing admin authorization rules', async () => {
    await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'owner@company.com',
      role: 'recruiter',
      credits: 5,
    });
    const adminUser = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'platform.admin@company.com',
      role: 'admin',
      credits: 0,
    });
    const { result } = await seedInterviewAndResult('owner@company.com');

    mockAuthUser(adminUser.email, 'admin', adminUser.id);

    const res = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: result.id!,
        decision: 'selected',
        notes: 'Approved by platform admin.',
      })
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.decision).toBe('selected');
    expect(data.decided_by).toBe('platform.admin@company.com');

    const persisted = await dbService.getInterviewResultById(result.id!);
    expect(persisted?.decision).toBe('selected');
    expect(persisted?.decided_by).toBe('platform.admin@company.com');
  });

  it('returns 404 when the target interview result or its associated interview is missing', async () => {
    const recruiter = await dbService.createUser({
      id: crypto.randomUUID(),
      email: 'owner@company.com',
      role: 'recruiter',
      credits: 5,
    });
    mockAuthUser(recruiter.email, 'recruiter', recruiter.id);

    // 1. Missing resultId -> 404
    const missingResultRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: crypto.randomUUID(),
        decision: 'selected',
      })
    );
    expect(missingResultRes.status).toBe(404);
    const missingResultData = await missingResultRes.json();
    expect(missingResultData.error).toMatch(/result not found/i);

    // 2. Result exists but associated interview is missing -> 404
    const orphanResult = await dbService.submitInterviewResult({
      id: crypto.randomUUID(),
      interview_id: crypto.randomUUID(),
      fullname: 'Orphan Candidate',
      email: 'orphan@example.com',
      conversation_transcript: 'Transcript',
      scores: {
        technical: 6,
        communication: 6,
        problem_solving: 6,
        experience: 6,
        overall: 6,
      },
      recommendations: 'Pending',
      decision: 're-evaluate',
    });

    const missingIvRes = await candidateDecisionPOST(
      makeDecisionReq({
        resultId: orphanResult.id!,
        decision: 'selected',
      })
    );
    expect(missingIvRes.status).toBe(404);
    const missingIvData = await missingIvRes.json();
    expect(missingIvData.error).toMatch(/interview not found/i);
  });
});
