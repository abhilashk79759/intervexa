import { describe, it, expect, vi, afterEach } from 'vitest';
import { DELETE, GET } from '../app/api/interview/[interview_id]/route';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';

function mockAuthAs(email: string, role: 'recruiter' | 'candidate' | 'admin' = 'recruiter', id = uuidv4()) {
  const cleanEmail = email.toLowerCase();
  vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
    ok: true,
    authUser: { id, email: cleanEmail, role },
    profile: { id, email: cleanEmail, role, credits: 5, created_at: new Date().toISOString() },
  });
}

describe('DELETE /api/interview/[interview_id] Route Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 when unauthenticated', async () => {
    const randomId = uuidv4();
    const req = new NextRequest(`http://localhost:3000/api/interview/${randomId}`);
    const response = await DELETE(req, { params: { interview_id: randomId } });

    expect(response.status).toBe(401);
  });

  it('returns 404 when interview does not exist', async () => {
    const nonExistentId = uuidv4();
    mockAuthAs('someone@example.com');
    const req = new NextRequest(
      `http://localhost:3000/api/interview/${nonExistentId}?userEmail=someone@example.com`
    );
    const response = await DELETE(req, { params: { interview_id: nonExistentId } });

    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data.error).toContain('Interview not found');
  });

  it('returns 403 when a non-owner user attempts to delete someone elses interview', async () => {
    const interviewId = uuidv4();
    const ownerEmail = 'real-creator@company.com';
    const attackerEmail = 'unauthorized-user@other.com';

    // 1. Create interview under owner
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: ownerEmail,
      jobPosition: 'Senior Frontend Developer',
      jobDescription: 'Build next-gen React applications.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [{ question: 'Explain React Server Components.' }],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    });

    // 2. Attacker attempts to delete it
    mockAuthAs(attackerEmail);
    const req = new NextRequest(
      `http://localhost:3000/api/interview/${interviewId}?userEmail=${encodeURIComponent(attackerEmail)}`
    );
    const response = await DELETE(req, { params: { interview_id: interviewId } });

    expect(response.status).toBe(403);
    const data = await response.json();
    expect(data.error).toContain('Forbidden');

    // 3. Verify interview still exists
    const getReq = new NextRequest(`http://localhost:3000/api/interview/${interviewId}`);
    const getRes = await GET(getReq, { params: { interview_id: interviewId } });
    expect(getRes.status).toBe(200);

    // Clean up
    await dbService.deleteInterview(interviewId, ownerEmail);
  });

  it('returns 200 and permanently deletes interview when called by the legitimate owner (case-insensitive)', async () => {
    const interviewId = uuidv4();
    const ownerEmail = 'owner@company.com';

    // 1. Create interview
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: ownerEmail,
      jobPosition: 'Machine Learning Engineer',
      jobDescription: 'Deploy and evaluate transformer models.',
      duration: '30 mins',
      type: 'Technical',
      questionList: [{ question: 'What is attention mechanism?' }],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    });

    // 2. Owner requests deletion using uppercase/mixed-case email to verify case insensitivity
    mockAuthAs('OWNER@COMPANY.COM');
    const req = new NextRequest(
      `http://localhost:3000/api/interview/${interviewId}?userEmail=${encodeURIComponent('OWNER@COMPANY.COM')}`
    );
    const response = await DELETE(req, { params: { interview_id: interviewId } });

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.message).toBe('Interview deleted successfully.');

    // 3. Verify the interview is gone (404)
    const getReq = new NextRequest(`http://localhost:3000/api/interview/${interviewId}`);
    const getRes = await GET(getReq, { params: { interview_id: interviewId } });
    expect(getRes.status).toBe(404);
  });

  it('cascades deletion and removes associated candidate results', async () => {
    const interviewId = uuidv4();
    const ownerEmail = 'evaluator@company.com';

    // 1. Create interview
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: ownerEmail,
      jobPosition: 'Fullstack Engineer',
      jobDescription: 'Node and React stack.',
      duration: '20 mins',
      type: 'Technical',
      questionList: [{ question: 'Explain REST vs GraphQL.' }],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    });

    // 2. Submit candidate interview result
    await dbService.submitInterviewResult({
      id: uuidv4(),
      interview_id: interviewId,
      fullname: 'Test Candidate',
      email: 'candidate@company.com',
      scores: {
        technical: 9,
        communication: 8,
        problem_solving: 8,
        experience: 9,
        overall: 8.5,
        ml_similarity_score: 85,
      },
      recommendations: 'Strong candidate with great API knowledge.',
      decision: 'selected',
      conversation_transcript: 'Sample interview transcript',
      created_at: new Date().toISOString(),
    });

    // 3. Confirm result is present before deletion
    const resultsBefore = await dbService.getResultsByInterviewId(interviewId);
    expect(resultsBefore.length).toBeGreaterThan(0);

    // 4. Delete the interview
    mockAuthAs(ownerEmail);
    const req = new NextRequest(
      `http://localhost:3000/api/interview/${interviewId}?userEmail=${encodeURIComponent(ownerEmail)}`
    );
    const response = await DELETE(req, { params: { interview_id: interviewId } });
    expect(response.status).toBe(200);

    // 5. Verify results are cascade deleted
    const resultsAfter = await dbService.getResultsByInterviewId(interviewId);
    expect(resultsAfter.length).toBe(0);
  });
});
