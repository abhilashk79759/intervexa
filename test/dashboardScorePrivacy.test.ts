import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { GET as candidateResultsGet } from '../app/api/candidate/results/route';
import { NextRequest } from 'next/server';

describe('Dashboard Score Privacy & Data Isolation', () => {
  const recruiterEmail = 'lead-recruiter@test.com';
  const candidateEmail = 'applicant-alex@test.com';
  let interviewId: string;

  beforeEach(async () => {
    dbService.resetStore();

    // 1. Create recruiter and candidate profiles
    await dbService.createUser({
      email: recruiterEmail,
      credits: 5,
      role: 'recruiter',
    });
    await dbService.createUser({
      email: candidateEmail,
      credits: 0,
      role: 'candidate',
    });

    const interview = await dbService.createInterview({
      userEmail: recruiterEmail,
      jobPosition: 'Staff Frontend Engineer',
      jobDescription: 'React, Next.js, Architecture',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['Explain SSR vs SSG.'],
    });
    interviewId = interview.interview_id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Candidate API hides scores and feedback while decision is under review', async () => {
    const candidateProfile = (await dbService.getUser(candidateEmail))!;
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: candidateProfile.id, email: candidateEmail, role: 'candidate' },
      profile: candidateProfile,
    });
    // Candidate submits interview result (defaults to 're-evaluate' / under review)
    await dbService.submitInterviewResult({
      interview_id: interviewId,
      fullname: 'Alex Candidate',
      email: candidateEmail,
      conversation_transcript: 'Candidate answered SSR questions.',
      scores: {
        overall: 8,
        technical: 9,
        communication: 8,
        problem_solving: 8,
        experience: 8,
      },
      recommendations: 'Strong technical grasp of Next.js architecture.',
      decision: 're-evaluate',
    });

    // Request as the candidate
    const req = new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(candidateEmail)}`);
    const res = await candidateResultsGet(req);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.results.length).toBe(1);

    const result = body.results[0];
    // Scores must be zeroed/redacted server-side
    expect(result.scores.overall).toBe(0);
    expect(result.isUnderReview).toBe(true);
    // Internal recruiter feedback must not be exposed
    expect(result.recommendations).not.toContain('Strong technical grasp');
    expect(result.recommendations).toContain('unavailable');
    expect(result.scores.completion_evaluation).toMatchObject({ voiceScore: null, finalStatus: 'rejected' });
  });

  it('2. Candidate API releases score and feedback when recruiter makes a decision (selected)', async () => {
    // Candidate submits interview result
    const saved = await dbService.submitInterviewResult({
      interview_id: interviewId,
      fullname: 'Alex Candidate',
      email: candidateEmail,
      conversation_transcript: 'Candidate answered SSR questions.',
      scores: {
        overall: 9,
        technical: 9,
        communication: 9,
        problem_solving: 9,
        experience: 9,
      },
      recommendations: 'Exceptional candidate, recommended for hire.',
      decision: 'selected',
    });

    // Request as candidate
    const candidateProfile = (await dbService.getUser(candidateEmail))!;
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: candidateProfile.id, email: candidateEmail, role: 'candidate' },
      profile: candidateProfile,
    });
    const req = new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(candidateEmail)}`);
    const res = await candidateResultsGet(req);
    const body = await res.json();

    const result = body.results[0];
    expect(result.decision).toBe('selected');
    expect(result.scores.overall).toBe(9);
    expect(result.recommendations).toBe('Exceptional candidate, recommended for hire.');
  });

  it('3. Recruiter retains full visibility of scores even during evaluation', async () => {
    await dbService.submitInterviewResult({
      interview_id: interviewId,
      fullname: 'Alex Candidate',
      email: candidateEmail,
      conversation_transcript: 'Candidate answers...',
      scores: {
        overall: 7,
        technical: 7,
        communication: 8,
        problem_solving: 7,
        experience: 7,
      },
      recommendations: 'Needs follow-up question on caching.',
      decision: 're-evaluate',
    });

    // Request as recruiter
    const recruiterProfile = (await dbService.getUser(recruiterEmail))!;
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: recruiterProfile.id, email: recruiterEmail, role: 'recruiter' },
      profile: recruiterProfile,
    });
    const req = new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(recruiterEmail)}`);
    const res = await candidateResultsGet(req);
    const body = await res.json();

    const candidateResult = body.results.find((r: any) => r.email === candidateEmail);
    expect(candidateResult).toBeDefined();
    // Recruiter must see full score
    expect(candidateResult.scores.overall).toBe(7);
    expect(candidateResult.recommendations).toBe('Needs follow-up question on caching.');
  });
});
