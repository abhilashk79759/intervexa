import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  candidate: vi.fn(), attempt: vi.fn(), validate: vi.fn(), issueToken: vi.fn(() => 'test-interview-session'),
}));

vi.mock('../services/candidateCodingEligibility', () => ({ getCodingCandidate: fixtures.candidate, getCandidateAttempt: fixtures.attempt }));
vi.mock('../services/dbService', () => ({ dbService: { validateInterviewForCall: fixtures.validate } }));
vi.mock('../services/interviewSessionTokenService', () => ({
  getInterviewSessionCookieName: () => 'test_interview_cookie', signInterviewSessionToken: fixtures.issueToken,
}));

import { POST } from '../app/api/interview/validate/route';

const id = '00000000-0000-4000-8000-000000000001';
const email = 'candidate@example.com';

function request(candidateEmail = email) {
  return new NextRequest('http://localhost/api/interview/validate', {
    method: 'POST', body: JSON.stringify({ interview_id: id, candidate_email: candidateEmail }),
  });
}

describe('backend voice eligibility gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixtures.candidate.mockResolvedValue({ ok: true, authUser: { id: 'trusted-id', email } });
    fixtures.validate.mockResolvedValue({ valid: true, interview: { interview_id: id } });
  });

  it.each([null, { status: 'pending', score: null }, { status: 'failed', score: 69.99 }, { status: 'passed', score: 69.99 }])('blocks unqualified progress %o', async attempt => {
    fixtures.attempt.mockResolvedValue(attempt);
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(fixtures.attempt).toHaveBeenCalledWith(id, 'trusted-id');
    expect(fixtures.issueToken).not.toHaveBeenCalled();
  });

  it('issues the original interview token at 70% for the verified identity', async () => {
    fixtures.attempt.mockResolvedValue({ status: 'passed', score: 70 });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(fixtures.issueToken).toHaveBeenCalledWith({ interviewId: id, candidateEmail: email });
  });

  it('rejects a different candidate identity before reading an attempt', async () => {
    const response = await POST(request('other@example.com'));
    expect(response.status).toBe(403);
    expect(fixtures.attempt).not.toHaveBeenCalled();
  });

  it('handles storage errors without issuing an interview token', async () => {
    fixtures.attempt.mockRejectedValue(new Error('Temporary storage error'));
    expect((await POST(request())).status).toBe(500);
    expect(fixtures.issueToken).not.toHaveBeenCalled();
  });
});
