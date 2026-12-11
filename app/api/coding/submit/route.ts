import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { dbService } from '../../../../services/dbService';
import {
  extractCandidateTokenFromRequest,
  validateCandidateCodingSessionAccess,
} from '../../../../services/codingSessionTokenService';
import { checkExecutionRateLimit, executeTestSuite } from '../../../../services/codeExecutionService';
import { evaluateCodingSubmission } from '../../../../services/codingEvaluationService';
import { createCorrelationId, logOrchestrationEvent } from '../../../../services/interviewLogger';
import { CodingLanguage, CodingSubmission } from '../../../../types/coding';

export const dynamic = 'force-dynamic';

const SubmitCodeSchema = z.object({
  interview_id: z.string().uuid('Invalid interview ID'),
  session_id: z.string().uuid().optional(),
  session_token: z.string().min(10).optional(),
  question_id: z.string().min(1, 'Question ID is required'),
  language: z.enum(['python', 'java', 'cpp']),
  source_code: z.string().min(1, 'Source code cannot be empty').max(65536, 'Code exceeds 64KB limit'),
  candidate_email: z.string().email('Valid candidate email is required').optional(),
  candidate_id: z.string().optional(),
  finalize_round: z.boolean().optional().default(true),
  correlationId: z.string().optional(),
});

function sanitizeSubmissionResponse(sub: CodingSubmission, showFeedback: boolean): CodingSubmission {
  const safeCases = (sub.test_case_results || [])
    .filter((tc) => showFeedback || !tc.is_hidden)
    .map((tc) =>
      tc.is_hidden
        ? {
            test_case_index: tc.test_case_index,
            is_hidden: true,
            passed: tc.passed,
            status: tc.status,
            execution_time_ms: tc.execution_time_ms,
            memory_used_kb: tc.memory_used_kb,
          }
        : tc
    );

  if (!showFeedback) {
    return {
      ...sub,
      passed_test_cases: 0,
      total_test_cases: safeCases.length,
      test_case_results: safeCases,
    };
  }

  return {
    ...sub,
    test_case_results: safeCases,
  };
}

export async function POST(request: NextRequest) {
  let claimedSlot: { roundId: string; questionId: string } | null = null;
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = SubmitCodeSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Invalid submission payload.';
      return NextResponse.json({ error: msg, details: validation.error.format() }, { status: 400 });
    }

    const {
      interview_id,
      session_id,
      session_token,
      question_id,
      language,
      source_code,
      candidate_email,
      candidate_id,
      finalize_round,
      correlationId: incomingCorrId,
    } = validation.data;

    const correlationId = incomingCorrId || createCorrelationId('submit');
    logOrchestrationEvent({
      tag: '[DSA] Candidate submission received',
      interviewId: interview_id,
      correlationId,
      details: { sessionId: session_id || null, questionId: question_id, language, finalize_round },
    });

    const rawToken = extractCandidateTokenFromRequest(request, session_token);
    const access = await validateCandidateCodingSessionAccess({
      sessionId: session_id,
      interviewId: interview_id,
      rawToken,
      candidateEmail: candidate_email,
      requireActiveForMutation: true,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const { interview, round, session: targetSession } = access;
    if (!round) {
      return NextResponse.json({ error: 'Coding round not found for this interview.' }, { status: 404 });
    }

    // Rate limiting
    const forwardedIp = request.headers.get('x-forwarded-for') || 'local';
    const rateKey = `submit:${targetSession.id}:${candidate_email || forwardedIp}:${interview_id}`;
    const rate = checkExecutionRateLimit(rateKey, 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Submission rate limit reached. Please wait ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    if (round.status === 'expired' || (round.expires_at && new Date(round.expires_at).getTime() < Date.now())) {
      await dbService.updateCodingRoundStatus(round.id, 'expired');
      await dbService.revokeCodingSessionToken(targetSession.id);
      return NextResponse.json({ error: 'Coding round has expired.' }, { status: 403 });
    }

    if (round.languages && !round.languages.includes(language as CodingLanguage)) {
      return NextResponse.json(
        { error: `Language "${language}" is not allowed in this coding round.` },
        { status: 403 }
      );
    }

    const question = await dbService.getCodingQuestionById(question_id);
    if (!question || question.interview_id !== interview_id || question.coding_round_id !== round.id) {
      return NextResponse.json({ error: 'Coding question not found.' }, { status: 404 });
    }

    // Prevent concurrent duplicate submissions for the same round & question
    if (!dbService.claimCodingSubmissionSlot(round.id, question_id)) {
      return NextResponse.json(
        { error: 'A submission for this question is already being processed.' },
        { status: 409 }
      );
    }
    claimedSlot = { roundId: round.id, questionId: question_id };

    // Prevent duplicate finalized or duplicate per-question submissions
    const existingSubs = await dbService.getCodingSubmissionsByRoundId(round.id);
    const alreadySubmittedForQuestion = existingSubs.find((s) => s.question_id === question_id);
    if (alreadySubmittedForQuestion || round.status === 'evaluated' || round.status === 'submitted') {
      return NextResponse.json(
        { error: 'This coding question or round has already been submitted.' },
        { status: 409 }
      );
    }

    // 1. Execute against ALL official test cases (sample + hidden) in sandboxed Judge0
    await dbService.updateInterviewStage(interview_id, 'DSA_SUBMITTED');
    const suiteResult = await executeTestSuite({
      language,
      sourceCode: source_code,
      sampleCases: question.sample_cases || [],
      hiddenCases: question.hidden_test_cases || [],
      timeLimitSeconds: question.time_limit_seconds,
      memoryLimitMb: question.memory_limit_mb,
      includeHiddenDetailsForRecruiter: false,
    });

    const submissionRecord: CodingSubmission = {
      id: uuidv4(),
      coding_round_id: round.id,
      question_id: question.id,
      interview_id,
      candidate_id: candidate_id || null,
      candidate_email: candidate_email ? candidate_email.toLowerCase() : null,
      language,
      source_code,
      execution_status: suiteResult.executionStatus,
      passed_test_cases: suiteResult.passedTestCases,
      total_test_cases: suiteResult.totalTestCases,
      test_case_results: suiteResult.results,
      execution_time: suiteResult.averageTimeMs,
      memory_used: suiteResult.maxMemoryKb,
      compile_output: suiteResult.compileOutput,
      stderr: suiteResult.stderr,
      submitted_at: new Date().toISOString(),
    };

    const savedSubmission = await dbService.saveCodingSubmission(submissionRecord);

    // 2. Run Automatic Coding Evaluation (Execution ground truth + Gemini analysis)
    const evaluation = await evaluateCodingSubmission({
      question,
      submission: savedSubmission,
      criteria: round.evaluation_criteria,
      jobPosition: interview.jobPosition,
    });

    const savedEvaluation = await dbService.saveCodingEvaluation(evaluation);
    await dbService.updateInterviewStage(interview_id, 'DSA_EVALUATION_COMPLETED');

    logOrchestrationEvent({
      tag: '[DSA] Evaluation completed',
      interviewId: interview_id,
      correlationId,
      details: {
        submissionId: savedSubmission.id,
        evaluationId: savedEvaluation.id,
        score: savedEvaluation.score,
        passedTestCases: savedSubmission.passed_test_cases,
        totalTestCases: savedSubmission.total_test_cases,
      },
    });

    // 3. Update round status, coding session, & interview stage for AI Voice Follow-Up handoff
    const normalizedEmail = (candidate_email || targetSession.candidate_email || round.candidate_email || '').toLowerCase() || null;

    if (finalize_round) {
      const completedAt = new Date().toISOString();
      await dbService.updateCodingRoundStatus(round.id, 'evaluated', {
        completed_at: completedAt,
        candidate_email: normalizedEmail,
      });
      await dbService.updateCodingSession(targetSession.id, {
        status: 'evaluated',
        completed_at: completedAt,
        session_token_hash: null,
        token_expires_at: completedAt,
      });
      await dbService.updateInterviewStage(interview_id, 'DSA_FOLLOW_UP');
    } else {
      await dbService.updateInterviewStage(interview_id, 'DSA_SUBMITTED');
    }

    const showFeedback = round.evaluation_criteria?.showFeedbackToCandidate !== false;

    return NextResponse.json({
      success: true,
      showFeedback,
      submission: sanitizeSubmissionResponse(savedSubmission, showFeedback),
      evaluation: showFeedback ? savedEvaluation : null,
      followUpSummary: showFeedback
        ? {
            questionTitle: question.title,
            language,
            executionStatus: savedSubmission.execution_status,
            passedTestCases: savedSubmission.passed_test_cases,
            totalTestCases: savedSubmission.total_test_cases,
            score: savedEvaluation.score,
            algorithmIdentified: savedEvaluation.algorithm_identified,
            timeComplexity: savedEvaluation.time_complexity,
            spaceComplexity: savedEvaluation.space_complexity,
            followUpQuestions: savedEvaluation.follow_up_questions,
            strengths: savedEvaluation.strengths,
            weaknesses: savedEvaluation.weaknesses,
          }
        : {
            questionTitle: question.title,
            language,
            executionStatus: savedSubmission.execution_status,
            feedbackHidden: true,
            followUpQuestions: [],
          },
    });
  } catch (err: any) {
    console.error('[API /coding/submit] Error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to submit coding solution.' }, { status: 500 });
  } finally {
    if (claimedSlot) {
      dbService.releaseCodingSubmissionSlot(claimedSlot.roundId, claimedSlot.questionId);
    }
  }
}
