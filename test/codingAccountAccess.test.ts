import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCodingCandidate } from '../services/candidateCodingEligibility';
import { PRACTICE_OWNER_EMAIL } from '../services/interviewSessionTokenService';

const { authenticate, findInterview } = vi.hoisted(() => ({ authenticate: vi.fn(), findInterview: vi.fn() }));
vi.mock('../services/authServer', () => ({ authServer: { requireAuthenticatedUser: authenticate } }));
vi.mock('../services/dbService', () => ({ dbService: { getInterviewById: findInterview } }));

const id = '00000000-0000-4000-8000-000000000001';
const email = 'interviewer@example.com';
const request = new NextRequest('http://localhost/api/coding/eligibility');

describe('Coding Round account access', () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(['recruiter', 'admin'])('lets a signed-in %s take practice and their own interviews', async role => {
    const auth = { ok: true, authUser: { id: 'trusted-id', email }, profile: { role } };
    authenticate.mockResolvedValue(auth);
    findInterview.mockResolvedValueOnce({ interview_id: id, userEmail: PRACTICE_OWNER_EMAIL });
    await expect(getCodingCandidate(request, id)).resolves.toEqual(auth);
    findInterview.mockResolvedValueOnce({ interview_id: id, userEmail: email.toUpperCase() });
    await expect(getCodingCandidate(request, id)).resolves.toEqual(auth);
  });

  it('keeps staff out of interviews owned by a different account', async () => {
    authenticate.mockResolvedValue({ ok: true, authUser: { email }, profile: { role: 'recruiter' } });
    findInterview.mockResolvedValue({ interview_id: id, userEmail: 'other@example.com' });
    await expect(getCodingCandidate(request, id)).resolves.toBeNull();
  });

  it('retains candidate access and returns authentication failures unchanged', async () => {
    const candidate = { ok: true, authUser: { email }, profile: { role: 'candidate' } };
    const denied = { ok: false, response: new Response(null, { status: 401 }) };
    authenticate.mockResolvedValueOnce(candidate).mockResolvedValueOnce(denied);
    await expect(getCodingCandidate(request, id)).resolves.toEqual(candidate);
    await expect(getCodingCandidate(request, id)).resolves.toEqual(denied);
    expect(findInterview).not.toHaveBeenCalled();
  });
});
