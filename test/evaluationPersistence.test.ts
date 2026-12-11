import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import * as gemini from '../services/geminiEvaluationService';
import * as codingEligibility from '../services/candidateCodingEligibility';
import { voiceCriterionKeys } from '../services/voicePerformanceRubric';
import {
  PRACTICE_INTERVIEW_ID,
  PRACTICE_OWNER_EMAIL,
  signInterviewSessionToken,
} from '../services/interviewSessionTokenService';
import {
  getOverallScorePercent,
  getRandomForestPercent,
  extractStrengthsAndImprovements,
  getVisibleRecommendations,
} from '../services/evaluationViewHelpers';
import { POST as submitPOST } from '../app/api/candidate/submit/route';
import { GET as resultsGET } from '../app/api/candidate/results/route';
import { POST as validatePOST } from '../app/api/interview/validate/route';

describe('Evaluation & Performance Persistence, Idempotency & User Isolation', () => {
  const recruiterEmail = 'eval-recruiter@test.com';
  const candidateAEmail = 'candidate-a@test.com';
  const candidateBEmail = 'candidate-b@test.com';

  beforeEach(async () => {
    dbService.resetStore();
    vi.spyOn(gemini, 'callGeminiWithFallback').mockImplementation(async prompt => {
      const { answers } = JSON.parse(prompt.split('INPUT DATA: ').at(-1)!);
      return JSON.stringify({ answers: answers.map(({ index, answer }: { index: number; answer: string }) => ({
        index,
        classification: 'correct',
        criteria: Object.fromEntries(voiceCriterionKeys.map(key => [key, { score: 9, quote: answer }])),
        strengths: [{ quote: answer, text: 'Explained the technical approach.' }],
        weaknesses: [], incorrectAnswers: [], improvements: [],
      })) });
    });
    await dbService.createUser({
      id: 'rec-eval-1',
      email: recruiterEmail,
      role: 'recruiter',
      credits: 5,
    });
    await dbService.createUser({
      id: 'cand-eval-a',
      email: candidateAEmail,
      role: 'candidate',
      credits: 0,
    });
    await dbService.createUser({
      id: 'cand-eval-b',
      email: candidateBEmail,
      role: 'candidate',
      credits: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Executes Random Forest evaluation, saves scores/strengths/suggestions, and prevents duplicate results on repeated submission', async () => {
    const iv = await dbService.createInterview({
      interview_id: uuidv4(),
      userEmail: recruiterEmail,
      jobPosition: 'Full Stack Engineer',
      jobDescription: 'Next.js, TypeScript, PostgreSQL, and Distributed Systems.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'Explain Next.js App Router and Server Components.',
          expectedKeyPoints: ['Server Components', 'Data fetching', 'Client boundaries'],
        },
      ],
      credit_deducted: true,
    });

    const ivToken = signInterviewSessionToken({
      interviewId: iv.interview_id,
      candidateEmail: candidateAEmail,
    });

    const buildSubmitReq = () =>
      new NextRequest('http://localhost:3000/api/candidate/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': ivToken,
        },
        body: JSON.stringify({
          interview_id: iv.interview_id,
          fullname: 'Candidate A',
          email: candidateAEmail,
          conversation_transcript:
            'AI: Explain Next.js App Router and Server Components.\nCandidate: Server Components execute on the server for data fetching and keep bundle size small while Client boundaries handle interactivity.',
          question_evaluations: [
            {
              question: 'Explain Next.js App Router and Server Components.',
              answer:
                'Server Components execute on the server for data fetching and keep bundle size small while Client boundaries handle interactivity.',
              classification: 'RELEVANT',
              relevance_score: 3,
              correctness_score: 3,
              completeness_score: 2,
              reasoning_score: 2,
              final_score: 9,
              feedback: 'Accurate and concise explanation.',
              is_valid_answer: true,
              retries: 0,
            },
          ],
        }),
      });

    const res1 = await submitPOST(buildSubmitReq());
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);
    expect(body1.result.scores.random_forest_score).toBeGreaterThanOrEqual(1);
    expect(body1.result.scores.overall).toBeGreaterThanOrEqual(1);
    expect(body1.result.scores.technical).toBeGreaterThanOrEqual(1);
    expect(body1.result.scores.communication).toBeGreaterThanOrEqual(1);
    expect(body1.result.scores.problem_solving).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(body1.result.scores.strengths)).toBe(true);

    const updatedIv = await dbService.getInterviewById(iv.interview_id);
    expect(updatedIv?.status).toBe('completed');

    // Repeated completion event must be idempotent and NOT create duplicate rows
    const res2 = await submitPOST(buildSubmitReq());
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.result.id).toBe(body1.result.id);
    expect(body2.result.scores.completion_evaluation).toEqual(body1.result.scores.completion_evaluation);

    const allForInterview = await dbService.getResultsByInterviewId(iv.interview_id);
    expect(allForInterview).toHaveLength(1);

    // Visible helper never exposes Gemini as a separate evaluation model
    const visibleSummary = getVisibleRecommendations(body1.result);
    expect(visibleSummary.toLowerCase()).not.toContain('gemini');
    expect(getOverallScorePercent(body1.result)).toBeGreaterThan(0);
    expect(getRandomForestPercent(body1.result)).toBeGreaterThan(0);
    const { strengths } = extractStrengthsAndImprovements(body1.result);
    expect(strengths.length).toBeGreaterThan(0);
  });

  it('2. Upgrades disconnected-session placeholder instead of creating duplicate result', async () => {
    const iv = await dbService.createInterview({
      interview_id: uuidv4(),
      userEmail: recruiterEmail,
      jobPosition: 'Backend Engineer',
      jobDescription: 'PostgreSQL and Node.js APIs.',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['How do you index PostgreSQL tables?'],
      credit_deducted: true,
    });

    await dbService.reconcileCallEndOfReport({
      interviewId: iv.interview_id,
      vapiCallId: 'call_placeholder_1',
      transcript: 'AI: How do you index PostgreSQL tables?\nCandidate: Using B-Tree indexes.',
    });

    const before = await dbService.getResultsByInterviewId(iv.interview_id);
    expect(before).toHaveLength(1);
    expect(before[0].fullname).toBe('Candidate (Disconnected Session)');

    const ivToken = signInterviewSessionToken({
      interviewId: iv.interview_id,
      candidateEmail: candidateAEmail,
    });

    const submitRes = await submitPOST(
      new NextRequest('http://localhost:3000/api/candidate/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': ivToken,
        },
        body: JSON.stringify({
          interview_id: iv.interview_id,
          fullname: 'Candidate A',
          email: candidateAEmail,
          conversation_transcript:
            'AI: How do you index PostgreSQL tables?\nCandidate: Using B-Tree indexes and covering indexes for read-heavy queries.',
        }),
      })
    );
    expect(submitRes.status).toBe(200);
    const submitJson = await submitRes.json();
    expect(submitJson.result.fullname).toBe('Candidate A');
    expect(submitJson.result.scores.overall).toBeGreaterThanOrEqual(1);

    const after = await dbService.getResultsByInterviewId(iv.interview_id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
  });

  it('3. Practice interview validates even with expired link_expiry, reveals Random Forest evaluation to candidate, and preserves history', async () => {
    // Simulate practice interview row with expired link_expiry in store
    await dbService.createInterview({
      interview_id: PRACTICE_INTERVIEW_ID,
      userEmail: PRACTICE_OWNER_EMAIL,
      jobPosition: 'Full Stack Engineer (Practice)',
      jobDescription: 'Practice mock interview.',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['Explain Server Components.'],
      link_expiry: new Date(Date.now() - 86400000).toISOString(),
    });

    const candAProfile = (await dbService.getUser(candidateAEmail))!;
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: candAProfile.id, email: candidateAEmail, role: 'candidate' },
      profile: candAProfile,
    });
    const codingAttempt: NonNullable<Awaited<ReturnType<typeof codingEligibility.getCandidateAttempt>>> = {
      candidate_name: 'Candidate A', status: 'passed', score: 70, questions: [], solutions: {},
      revision: 1, updated_at: new Date().toISOString(),
    };
    vi.spyOn(codingEligibility, 'getCandidateAttempt').mockResolvedValue(codingAttempt);
    const valRes = await validatePOST(
      new NextRequest('http://localhost:3000/api/interview/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interview_id: PRACTICE_INTERVIEW_ID,
          candidate_email: candidateAEmail,
          candidate_name: 'Candidate A',
        }),
      })
    );
    expect(valRes.status).toBe(200);
    const valData = await valRes.json();
    expect(valData.valid).toBe(true);

    // Practice session 1
    const sub1 = await submitPOST(
      new NextRequest('http://localhost:3000/api/candidate/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': valData.sessionToken,
        },
        body: JSON.stringify({
          interview_id: PRACTICE_INTERVIEW_ID,
          fullname: 'Candidate A',
          email: candidateAEmail,
          conversation_transcript:
            'AI: Explain Server Components.\nCandidate: Server Components render on the server and reduce client JavaScript.',
        }),
      })
    );
    expect(sub1.status).toBe(200);

    // Practice session 2 with distinct transcript preserves history
    const sub2 = await submitPOST(
      new NextRequest('http://localhost:3000/api/candidate/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': valData.sessionToken,
        },
        body: JSON.stringify({
          interview_id: PRACTICE_INTERVIEW_ID,
          fullname: 'Candidate A',
          email: candidateAEmail,
          conversation_transcript:
            'AI: Explain Server Components.\nCandidate: They allow zero-bundle server-side data fetching and streaming suspense boundaries.',
        }),
      })
    );
    expect(sub2.status).toBe(200);

    const resA = await resultsGET(
      new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(candidateAEmail)}`)
    );
    expect(resA.status).toBe(200);
    const dataA = await resA.json();
    expect(dataA.results).toHaveLength(2);
    expect(dataA.results[0].isUnderReview).toBeUndefined();
    expect(dataA.results[0].scores.overall).toBeGreaterThan(0);
    expect(dataA.results[0].scores.random_forest_score).toBeGreaterThan(0);
    expect(dataA.results[0].scores.completion_evaluation).toMatchObject({ codingScore: 70, voiceScore: 90, finalStatus: 'selected' });

    // User B cannot access User A's evaluation
    const candBProfile = (await dbService.getUser(candidateBEmail))!;
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: candBProfile.id, email: candidateBEmail, role: 'candidate' },
      profile: candBProfile,
    });

    const forbiddenRes = await resultsGET(
      new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(candidateAEmail)}`)
    );
    expect(forbiddenRes.status).toBe(403);

    const resB = await resultsGET(
      new NextRequest(`http://localhost:3000/api/candidate/results?email=${encodeURIComponent(candidateBEmail)}`)
    );
    expect(resB.status).toBe(200);
    const dataB = await resB.json();
    expect(dataB.results).toHaveLength(0);
  });
});
