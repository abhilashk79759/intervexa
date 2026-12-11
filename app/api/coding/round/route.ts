import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import {
  extractCandidateTokenFromRequest,
  validateCandidateCodingSessionAccess,
} from '../../../../services/codingSessionTokenService';
import {
  extractInterviewSessionTokenFromRequest,
  verifyInterviewSessionToken,
} from '../../../../services/interviewSessionTokenService';
import { resolveRoundAndQuestions } from '../../../../services/interviewOrchestrator';
import { sanitizeQuestionForCandidate } from '../../../../services/codingQuestionService';
import {
  CodingSubmission,
  INTERVIEW_STAGE_STATES,
  UnifiedInterviewStage,
  normalizeInterviewStage,
} from '../../../../types/coding';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeSubmissionForCandidate(
  sub: CodingSubmission,
  showFeedback: boolean
): CodingSubmission {
  const sanitizedCases = (sub.test_case_results || [])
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
      total_test_cases: sanitizedCases.length,
      test_case_results: sanitizedCases,
    };
  }

  return {
    ...sub,
    test_case_results: sanitizedCases,
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const interviewId = (searchParams.get('interview_id') || '').trim();
    const candidateEmailParam = (searchParams.get('candidateEmail') || '').trim().toLowerCase() || undefined;

    if (!interviewId || !UUID_REGEX.test(interviewId)) {
      return NextResponse.json({ error: 'Valid interview_id UUID is required.' }, { status: 400 });
    }

    const ensured = await resolveRoundAndQuestions(interviewId);
    if (!ensured) {
      return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
    }

    const { interview, round, questions } = ensured;
    if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
      return NextResponse.json({ error: 'This interview link has expired.' }, { status: 410 });
    }

    const recruiterAuth = await authServer.getAuthenticatedOwningRecruiter(request, interview);
    const isVerifiedRecruiter = Boolean(recruiterAuth);

    if (!isVerifiedRecruiter) {
      const rawToken = extractCandidateTokenFromRequest(request);
      const access = await validateCandidateCodingSessionAccess({
        interviewId,
        rawToken,
        candidateEmail: candidateEmailParam,
        requireActiveForMutation: false,
      });
      if (!access.ok) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }
    }

    if (!round) {
      return NextResponse.json({
        success: true,
        codingEnabled: false,
        round: null,
        questions: [],
        submissions: [],
        evaluations: [],
        remainingSeconds: null,
        interviewStage: interview.interview_stage || 'INTRODUCTION',
      });
    }

    const submissions = await dbService.getCodingSubmissionsByRoundId(round.id);
    const evaluations = await dbService.getCodingEvaluationsByRoundId(round.id);

    // Compute remaining timer seconds if active
    let remainingSeconds: number | null = round.duration * 60;
    let effectiveRound = round;
    if (round.status === 'active' && round.expires_at) {
      const diff = Math.floor((new Date(round.expires_at).getTime() - Date.now()) / 1000);
      remainingSeconds = Math.max(0, diff);
      if (remainingSeconds === 0) {
        effectiveRound = (await dbService.updateCodingRoundStatus(round.id, 'expired')) || {
          ...round,
          status: 'expired',
        };
      }
    } else if (round.status === 'submitted' || round.status === 'evaluated' || round.status === 'expired') {
      remainingSeconds = 0;
    }

    const showFeedback =
      isVerifiedRecruiter || round.evaluation_criteria?.showFeedbackToCandidate !== false;

    return NextResponse.json({
      success: true,
      codingEnabled: true,
      interview: {
        interview_id: interview.interview_id,
        jobPosition: interview.jobPosition,
        interview_stage: interview.interview_stage || 'INTRODUCTION',
      },
      round: effectiveRound,
      questions: isVerifiedRecruiter
        ? questions
        : questions.map((q) => sanitizeQuestionForCandidate(q)),
      submissions: isVerifiedRecruiter
        ? submissions
        : submissions.map((s) => sanitizeSubmissionForCandidate(s, showFeedback)),
      evaluations: showFeedback ? evaluations : [],
      remainingSeconds,
    });
  } catch (err: any) {
    console.error('[API /coding/round GET] Error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to load coding round.' }, { status: 500 });
  }
}

const StartRoundSchema = z.object({
  interview_id: z.string().uuid(),
  session_id: z.string().uuid().optional(),
  session_token: z.string().min(10).optional(),
  candidateEmail: z.string().email().optional(),
  candidateId: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    const validation = StartRoundSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json({ error: 'Valid interview_id is required.' }, { status: 400 });
    }

    const { interview_id, session_id, session_token, candidateEmail, candidateId } = validation.data;
    const ensured = await resolveRoundAndQuestions(interview_id);
    if (!ensured || !ensured.round) {
      return NextResponse.json({ error: 'Coding round is not enabled for this interview.' }, { status: 404 });
    }

    const { interview, round, questions } = ensured;
    if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
      return NextResponse.json({ error: 'This interview link has expired.' }, { status: 410 });
    }

    const recruiterAuth = await authServer.getAuthenticatedOwningRecruiter(request, interview);
    if (!recruiterAuth) {
      const rawToken = extractCandidateTokenFromRequest(request, session_token);
      const access = await validateCandidateCodingSessionAccess({
        sessionId: session_id,
        interviewId: interview_id,
        rawToken,
        candidateEmail,
        requireActiveForMutation: true,
      });
      if (!access.ok) {
        return NextResponse.json({ error: access.error }, { status: access.status });
      }
    }

    let updatedRound = round;
    if (round.status === 'pending') {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + (round.duration || 30) * 60_000);
      updatedRound =
        (await dbService.updateCodingRoundStatus(round.id, 'active', {
          started_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
          candidate_email: candidateEmail ? candidateEmail.toLowerCase() : round.candidate_email,
          candidate_id: candidateId || round.candidate_id,
        })) || round;
    }

    await dbService.updateInterviewStage(interview_id, 'DSA_ROUND_ACTIVE');

    const remainingSeconds =
      updatedRound.status === 'active' && updatedRound.expires_at
        ? Math.max(0, Math.floor((new Date(updatedRound.expires_at).getTime() - Date.now()) / 1000))
        : updatedRound.status === 'pending'
        ? updatedRound.duration * 60
        : 0;

    return NextResponse.json({
      success: true,
      round: updatedRound,
      questions: questions.map((q) => sanitizeQuestionForCandidate(q)),
      remainingSeconds,
    });
  } catch (err: any) {
    console.error('[API /coding/round POST] Error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to start coding round.' }, { status: 500 });
  }
}

const PatchRoundSchema = z.object({
  interview_id: z.string().uuid(),
  session_id: z.string().uuid().optional(),
  session_token: z.string().min(10).optional(),
  stage: z
    .enum([
      ...INTERVIEW_STAGE_STATES,
      'DSA_ROUND_TRIGGER',
      'CODING_LINK_GENERATION',
      'CODING_ROUND_PENDING',
      'CODING_ROUND_ACTIVE',
      'CODING_SUBMISSION',
      'CODING_SUBMITTED',
      'CODING_EVALUATION',
      'CODING_FOLLOW_UP',
    ])
    .optional(),
  roundStatus: z.enum(['pending', 'active', 'submitted', 'evaluated', 'expired']).optional(),
});

export async function PATCH(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    const validation = PatchRoundSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    const { interview_id, session_id, session_token, stage, roundStatus } = validation.data;
    const interview = await dbService.getInterviewById(interview_id);
    if (!interview) {
      return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
    }

    const normalizedStage = stage ? (normalizeInterviewStage(stage) as UnifiedInterviewStage) : null;
    const isPreCodingVoiceStage =
      !roundStatus &&
      normalizedStage !== null &&
      (normalizedStage === 'INTRODUCTION' ||
        normalizedStage === 'GENERAL_INTERVIEW' ||
        normalizedStage === 'TECHNICAL_INTERVIEW');

    const recruiterAuth = await authServer.getAuthenticatedOwningRecruiter(request, interview);
    if (!recruiterAuth) {
      const ivToken = extractInterviewSessionTokenFromRequest(request, interview_id);
      const ivAccess = isPreCodingVoiceStage && ivToken ? verifyInterviewSessionToken(ivToken, interview_id) : null;

      if (!ivAccess || !ivAccess.ok) {
        const rawToken = extractCandidateTokenFromRequest(request, session_token);
        const access = await validateCandidateCodingSessionAccess({
          sessionId: session_id,
          interviewId: interview_id,
          rawToken,
          requireActiveForMutation: false,
        });
        if (!access.ok) {
          return NextResponse.json({ error: access.error }, { status: access.status });
        }
      }
    }

    if (normalizedStage) {
      await dbService.updateInterviewStage(interview_id, normalizedStage);
    }
    if (roundStatus) {
      const round = await dbService.getCodingRoundByInterviewId(interview_id);
      if (round) {
        await dbService.updateCodingRoundStatus(
          round.id,
          roundStatus,
          roundStatus === 'submitted' || roundStatus === 'evaluated'
            ? { completed_at: new Date().toISOString() }
            : undefined
        );
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[API /coding/round PATCH] Error:', err);
    return NextResponse.json({ error: err?.message || 'Failed to update round state.' }, { status: 500 });
  }
}
