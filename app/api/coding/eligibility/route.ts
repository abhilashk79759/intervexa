import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { dbService } from '../../../../services/dbService';
import { getCandidateAttempt, getCodingCandidate, getCodingStore, isCodingEvaluationLeaseExpired, publicAssessment, type CandidateCodingAttempt } from '../../../../services/candidateCodingEligibility';
import { assessmentDifficulty, generateRoleAssessment, gradeAssessmentProblem, scoreRoleAssessment, summarizeAssessmentExecution, summarizeUnansweredQuestion } from '../../../../services/roleCodingAssessment';
import { ASSESSMENT_LANGUAGES } from '../../../../types/codingEligibility';
import { checkExecutionRateLimit } from '../../../../services/codeExecutionService';

export const dynamic = 'force-dynamic';

const interviewIdSchema = z.string().uuid();
const solutionSchema = z.object({ language: z.enum(ASSESSMENT_LANGUAGES), source: z.string().trim().min(1).max(65536) });
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), interviewId: interviewIdSchema, name: z.string().trim().min(1).max(150) }),
  z.object({ action: z.literal('run'), interviewId: interviewIdSchema, questionId: z.string().min(1), solution: solutionSchema }),
  z.object({ action: z.literal('submit'), interviewId: interviewIdSchema, solutions: z.record(z.string(), solutionSchema) }),
]);

const failure = (error: string, status: number) => NextResponse.json({ error }, { status });
const progress = (attempt: CandidateCodingAttempt | null) => NextResponse.json({ attempt: attempt ? publicAssessment(attempt) : null });

async function identifyCandidate(request: NextRequest, interviewId: string) {
  const candidate = await getCodingCandidate(request, interviewId);
  if (!candidate) return { response: failure('Staff accounts can take practice interviews and interviews they own. Use a candidate account for other interview links.', 403) } as const;
  if (!candidate.ok) return { response: candidate.response } as const;
  return { id: candidate.authUser.id } as const;
}

export async function GET(request: NextRequest) {
  try {
    const parsed = interviewIdSchema.safeParse(request.nextUrl.searchParams.get('interviewId'));
    if (!parsed.success) return failure('Invalid interview link.', 400);
    const caller = await identifyCandidate(request, parsed.data);
    if (caller.response) return caller.response;
    const interview = await dbService.getInterviewById(parsed.data);
    if (!interview) return failure('Interview not found.', 404);
    return NextResponse.json({
      attempt: await getCandidateAttempt(parsed.data, caller.id).then(attempt => attempt && publicAssessment(attempt)),
      interview: { role: interview.jobPosition, experience: interview.experience_level, difficulty: assessmentDifficulty(interview), duration: interview.duration },
    });
  } catch {
    return failure('Unable to load Coding Round progress. Please retry.', 503);
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsed = requestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return failure('The Coding Round request is incomplete or invalid.', 400);
    const data = parsed.data;
    const caller = await identifyCandidate(request, data.interviewId);
    if (caller.response) return caller.response;
    const candidateId = caller.id;
    const { interviewId } = data;
    const limit = checkExecutionRateLimit(`eligibility:${candidateId}:${interviewId}:${data.action}`, data.action === 'run' ? 20 : 8, 60_000);
    if (!limit.allowed) return failure(`Please retry in ${limit.retryAfterSeconds} seconds.`, 429);
    const interview = await dbService.getInterviewById(interviewId);
    if (!interview) return failure('Interview not found.', 404);
    if (interview.link_expiry && new Date(interview.link_expiry).getTime() <= Date.now()) return failure('This interview link has expired.', 410);
    const attempt = await getCandidateAttempt(interviewId, candidateId);

    if (data.action === 'start') {
      if (attempt) return progress(attempt);
      const questions = await generateRoleAssessment(interview);
      const { error } = await getCodingStore().upsert({
        interview_id: interviewId, candidate_id: candidateId, candidate_name: data.name, questions,
      }, { onConflict: 'interview_id,candidate_id', ignoreDuplicates: true });
      if (error) throw error;
      return progress(await getCandidateAttempt(interviewId, candidateId));
    }

    if (!attempt) return failure('Enter your candidate details first.', 409);
    if (attempt.status === 'passed' || attempt.status === 'failed') return progress(attempt);
    if (attempt.status === 'evaluating' && !isCodingEvaluationLeaseExpired(attempt)) return failure('Evaluation is already running.', 409);

    if (data.action === 'run') {
      const problem = attempt.questions.find(question => question.id === data.questionId);
      if (!problem || !problem.languages.includes(data.solution.language)) return failure('Invalid question or language.', 400);
      const result = await gradeAssessmentProblem(problem, data.solution, false);
      return NextResponse.json({ result });
    }

    const submittedAnswers = Object.entries(data.solutions);
    if (!submittedAnswers.length) return failure('Enter at least one solution before submitting.', 400);
    const questionsById = new Map(attempt.questions.map(question => [question.id, question]));
    if (submittedAnswers.some(([id, solution]) => !questionsById.get(id)?.languages.includes(solution.language))) {
      return failure('Invalid question or language.', 400);
    }
    const solutionsById = new Map(submittedAnswers);

    const lockedRevision = attempt.revision + 1;
    const { data: claimed, error: claimError } = await getCodingStore().update({
      status: 'evaluating', revision: lockedRevision, updated_at: new Date().toISOString(), solutions: data.solutions,
    }).eq('candidate_id', candidateId).eq('interview_id', interviewId).eq('revision', attempt.revision).select('revision').maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) return failure('Evaluation is already running or has just completed. Refresh your progress.', 409);

    try {
      const results = await Promise.all(attempt.questions.map(async question => {
        const solution = solutionsById.get(question.id);
        if (!solution) return summarizeUnansweredQuestion(question);
        const result = await gradeAssessmentProblem(question, solution, true);
        return summarizeAssessmentExecution(question, solution, result);
      }));
      const decision = scoreRoleAssessment(results);
      const { data: saved, error } = await getCodingStore().update({
        ...decision, results, revision: lockedRevision + 1, updated_at: new Date().toISOString(),
      }).eq('candidate_id', candidateId).eq('interview_id', interviewId).eq('revision', lockedRevision).select('*').maybeSingle();
      if (error || !saved) throw new Error('The saved eligibility could not be confirmed.');
      return progress(saved as CandidateCodingAttempt);
    } catch (error) {
      await getCodingStore().update({ status: 'pending', revision: lockedRevision + 1, updated_at: new Date().toISOString() })
        .eq('candidate_id', candidateId).eq('interview_id', interviewId).eq('revision', lockedRevision).eq('status', 'evaluating');
      throw error;
    }
  } catch (error) {
    console.error('Coding Round request failed', error instanceof Error ? error.message : 'Storage failure');
    return failure('Coding Round services could not complete the request. Your saved progress is available when you retry.', 503);
  }
}
