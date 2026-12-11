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
import {
  buildFollowUpSummary,
  orchestrateDsaTransition,
  resolveRoundAndQuestions,
} from '../../../../services/interviewOrchestrator';
import { createCorrelationId, logOrchestrationEvent } from '../../../../services/interviewLogger';
import { Interview } from '../../../../types/database';
import { normalizeInterviewStage } from '../../../../types/coding';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OrchestratePostSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID'),
  currentStage: z.string().optional().default('TECHNICAL_INTERVIEW'),
  askedTechnicalCount: z.number().int().nonnegative().optional().default(0),
  totalTechnicalQuestions: z.number().int().nonnegative().optional(),
  candidateEmail: z.string().email().optional(),
  candidateName: z.string().optional(),
  forceTrigger: z.boolean().optional().default(false),
  explicitToolCall: z.boolean().optional().default(false),
  triggerSource: z.string().optional(),
  correlationId: z.string().optional(),
  interview_session_token: z.string().optional(),
});

async function authorizeOrchestrateAccess(params: {
  request: NextRequest;
  interview: Interview;
  candidateEmail?: string;
  bodySessionToken?: string | null;
}): Promise<
  | { ok: true; isRecruiter: boolean; verifiedCandidateEmail?: string }
  | { ok: false; status: 401 | 403; error: string }
> {
  const { request, interview, candidateEmail, bodySessionToken } = params;

  // 1. Authenticated owning recruiter / admin
  const recruiterAuth = await authServer.getAuthenticatedOwningRecruiter(request, interview);
  if (recruiterAuth) {
    return { ok: true, isRecruiter: true };
  }

  // 2. Cryptographically signed interview session token (header, body, or HttpOnly cookie)
  const ivToken = extractInterviewSessionTokenFromRequest(
    request,
    interview.interview_id,
    bodySessionToken
  );
  let explicitAuthError: { status: 401 | 403; error: string } | null = null;

  if (ivToken) {
    const ivCheck = verifyInterviewSessionToken(ivToken, interview.interview_id, candidateEmail);
    if (ivCheck.ok) {
      return {
        ok: true,
        isRecruiter: false,
        verifiedCandidateEmail: ivCheck.payload.candidate_email || candidateEmail,
      };
    }
    explicitAuthError = { status: ivCheck.status, error: ivCheck.error };
  }

  // 3. Valid active coding session token for this interview
  const codingToken = extractCandidateTokenFromRequest(request);
  if (codingToken) {
    const codingCheck = await validateCandidateCodingSessionAccess({
      interviewId: interview.interview_id,
      rawToken: codingToken,
      candidateEmail,
      requireActiveForMutation: false,
    });
    if (codingCheck.ok) {
      return {
        ok: true,
        isRecruiter: false,
        verifiedCandidateEmail: codingCheck.session.candidate_email,
      };
    }
    if (!explicitAuthError || codingCheck.status === 403) {
      explicitAuthError = {
        status: codingCheck.status === 403 ? 403 : 401,
        error: codingCheck.error,
      };
    }
  }

  if (explicitAuthError) {
    return { ok: false, status: explicitAuthError.status, error: explicitAuthError.error };
  }

  return {
    ok: false,
    status: 401,
    error: 'Authentication required: Valid interview session or recruiter authorization is required.',
  };
}

export async function GET(request: NextRequest) {
  const correlationId = createCorrelationId('orch_get');
  try {
    const { searchParams } = new URL(request.url);
    const interviewId = (searchParams.get('interview_id') || '').trim();
    const candidateEmail = (searchParams.get('candidateEmail') || '').trim().toLowerCase() || undefined;

    if (!interviewId || !UUID_REGEX.test(interviewId)) {
      return NextResponse.json({ error: 'Valid interview_id UUID is required.' }, { status: 400 });
    }

    const resolved = await resolveRoundAndQuestions(interviewId, correlationId);
    if (!resolved) {
      return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
    }

    const { interview, codingEnabled, round, questions } = resolved;
    if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
      return NextResponse.json({ error: 'This interview link has expired.' }, { status: 410 });
    }

    const access = await authorizeOrchestrateAccess({
      request,
      interview,
      candidateEmail,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const stage = normalizeInterviewStage(interview.interview_stage);

    if (!codingEnabled || !round) {
      return NextResponse.json({
        success: true,
        correlationId,
        codingEnabled: false,
        stage,
        codingSession: null,
        codingUrl: null,
        followUpSummary: null,
      });
    }

    const effectiveEmail = candidateEmail || access.verifiedCandidateEmail;
    const session =
      (await dbService.getCodingSessionByInterview(interviewId, effectiveEmail || undefined)) ||
      (effectiveEmail ? await dbService.getCodingSessionByInterview(interviewId) : null);
    const submissions = await dbService.getCodingSubmissionsByRoundId(round.id);
    const evaluations = await dbService.getCodingEvaluationsByRoundId(round.id);
    const rawFollowUp = buildFollowUpSummary(questions, submissions, evaluations);

    const showFeedback =
      access.isRecruiter || round.evaluation_criteria?.showFeedbackToCandidate !== false;

    const followUpSummary = rawFollowUp
      ? showFeedback
        ? rawFollowUp
        : {
            questionTitle: rawFollowUp.questionTitle,
            language: rawFollowUp.language,
            executionStatus: rawFollowUp.executionStatus,
            feedbackHidden: true,
            followUpQuestions: rawFollowUp.followUpQuestions,
          }
      : null;

    // Ensure GET never exposes raw session token hashes or tokenized URLs
    const cleanCodingUrl = session ? `/candidate/coding/${session.id}` : null;

    const expiresAt = session?.expires_at || round.expires_at;
    const remainingSeconds =
      round.status === 'evaluated' || round.status === 'submitted' || round.status === 'expired'
        ? 0
        : expiresAt
        ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
        : (round.duration || 30) * 60;

    return NextResponse.json({
      success: true,
      correlationId,
      codingEnabled: true,
      stage,
      codingUrl: cleanCodingUrl,
      codingSession: session
        ? {
            sessionId: session.id,
            codingUrl: cleanCodingUrl,
            status: session.status,
            questionCount: questions.length,
            difficulty: round.difficulty,
            durationMinutes: round.duration,
            remainingSeconds,
            languages: round.languages,
            topics: round.topics,
          }
        : null,
      followUpSummary,
    });
  } catch (err: any) {
    logOrchestrationEvent({
      tag: '[API /interview/orchestrate GET] Error',
      correlationId,
      level: 'error',
      details: { message: err?.message || 'Unknown error' },
    });
    return NextResponse.json({ error: err?.message || 'Failed to inspect orchestration state.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const correlationId =
    request.headers.get('x-correlation-id') || createCorrelationId('orch_post');
  try {
    const rawBody = await request.json().catch(() => null);
    const validation = OrchestratePostSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid orchestration request.', details: validation.error.format() },
        { status: 400 }
      );
    }

    const { interview_id, candidateEmail, interview_session_token, ...rest } = validation.data;
    const interview = await dbService.getInterviewById(interview_id);
    if (!interview) {
      return NextResponse.json({ error: 'Interview not found.', correlationId }, { status: 404 });
    }

    if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
      return NextResponse.json({ error: 'This interview link has expired.', correlationId }, { status: 410 });
    }

    const access = await authorizeOrchestrateAccess({
      request,
      interview,
      candidateEmail,
      bodySessionToken: interview_session_token,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.error, correlationId }, { status: access.status });
    }

    const result = await orchestrateDsaTransition({
      ...rest,
      interview_id,
      candidateEmail: access.verifiedCandidateEmail || candidateEmail,
      correlationId: validation.data.correlationId || correlationId,
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (err: any) {
    logOrchestrationEvent({
      tag: '[API /interview/orchestrate POST] Error',
      correlationId,
      level: 'error',
      details: { message: err?.message || 'Orchestration error' },
    });
    return NextResponse.json({ error: err?.message || 'Orchestration error.', correlationId }, { status: 500 });
  }
}
