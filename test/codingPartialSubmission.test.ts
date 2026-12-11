import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/coding/eligibility/route';

const mocks = vi.hoisted(() => ({ getAttempt: vi.fn(), update: vi.fn(), grade: vi.fn() }));

vi.mock('../services/dbService', () => ({ dbService: { getInterviewById: async () => ({}) } }));
vi.mock('../services/codeExecutionService', () => ({ checkExecutionRateLimit: () => ({ allowed: true }) }));
vi.mock('../services/candidateCodingEligibility', () => ({
  getCodingCandidate: async () => ({ ok: true, authUser: { id: 'candidate-id' } }),
  getCodingStore: () => ({ update: mocks.update }),
  getCandidateAttempt: mocks.getAttempt,
  publicAssessment: (attempt: unknown) => attempt,
}));
vi.mock('../services/roleCodingAssessment', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/roleCodingAssessment')>(),
  gradeAssessmentProblem: mocks.grade,
}));

const interviewId = '11f8941e-26f9-438f-b2ef-9c9857448591';
const solution = { language: 'javascript', source: 'console.log(1)' };
const invalidSubmissions: Record<string, typeof solution>[] = [
  {}, { unknown: solution }, { first: { ...solution, language: 'python' } },
];

function submit(solutions: Record<string, typeof solution>) {
  return POST(new NextRequest('http://localhost/api/coding/eligibility', {
    method: 'POST',
    body: JSON.stringify({ action: 'submit', interviewId, solutions }),
  }));
}

function mutationResult(data: unknown) {
  const chain = { eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data }) };
  return chain;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getAttempt.mockResolvedValue({
    status: 'pending', revision: 3,
    questions: ['first', 'second'].map(id => ({
      id, languages: ['javascript'], marks: 50, sample_cases: [{}], hidden_test_cases: [{}],
      time_limit_seconds: 1, memory_limit_mb: 64,
    })),
  });
});

describe('partial Coding Round submission', () => {
  it('grades answered questions only and persists zero marks for blanks', async () => {
    mocks.grade.mockResolvedValue({
      passedTestCases: 2, totalTestCases: 2,
      results: Array.from({ length: 2 }, () => ({ passed: true, execution_time_ms: 1, memory_used_kb: 1 })),
    });
    mocks.update.mockReturnValueOnce(mutationResult({ revision: 4 }));
    mocks.update.mockImplementationOnce(data => mutationResult(data));

    const response = await submit({ first: solution });
    expect(response.status).toBe(200);
    expect(mocks.grade).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'first' }), solution, true);
    expect((await response.json()).attempt).toMatchObject({
      status: 'failed', score: 50,
      results: [{ id: 'first', credit: 1 }, { id: 'second', credit: 0, unanswered: true }],
    });
  });

  it.each(invalidSubmissions)(
    'rejects empty or invalid answers before claiming the attempt', async (answers) => {
      const response = await submit(answers);
      expect(response.status).toBe(400);
      expect(mocks.update).not.toHaveBeenCalled();
      expect(mocks.grade).not.toHaveBeenCalled();
    },
  );
});
