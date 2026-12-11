import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../../services/dbService';
import { sanitizeQuestionForCandidate } from '../../../../../services/codingQuestionService';
import {
  extractCandidateTokenFromRequest,
  sanitizeCodingSessionForClient,
  validateCandidateCodingSessionAccess,
} from '../../../../../services/codingSessionTokenService';
import { CodingSubmission, normalizeInterviewStage } from '../../../../../types/coding';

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

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ sessionId?: string }> | { sessionId?: string } }
) {
  try {
    const rawParams = await props.params;
    const sessionId = (rawParams?.sessionId || '').trim();
    if (!sessionId || !UUID_REGEX.test(sessionId)) {
      return NextResponse.json(
        { error: 'Invalid coding session ID format.' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const candidateEmail = (searchParams.get('candidateEmail') || '').trim().toLowerCase() || undefined;
    const rawToken = extractCandidateTokenFromRequest(request);

    const access = await validateCandidateCodingSessionAccess({
      sessionId,
      rawToken,
      candidateEmail,
      requireActiveForMutation: false,
    });

    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const { interview, round } = access;
    if (!round) {
      return NextResponse.json({ error: 'Coding round configuration missing.' }, { status: 404 });
    }
    let activeSession = access.session;

    // Activate session if newly opened
    if (activeSession.status === 'created') {
      const now = new Date();
      const expiresAt =
        activeSession.expires_at ||
        round.expires_at ||
        new Date(now.getTime() + (round.duration || 30) * 60_000).toISOString();
      activeSession =
        (await dbService.updateCodingSession(activeSession.id, {
          status: 'active',
          started_at: activeSession.started_at || now.toISOString(),
          expires_at: expiresAt,
        })) || activeSession;
    }

    // Check expiration
    const effectiveExpiresAt = activeSession.expires_at || round.expires_at;
    let remainingSeconds = (round.duration || 30) * 60;
    if (activeSession.status === 'evaluated' || activeSession.status === 'submitted') {
      remainingSeconds = 0;
    } else if (effectiveExpiresAt) {
      remainingSeconds = Math.max(0, Math.floor((new Date(effectiveExpiresAt).getTime() - Date.now()) / 1000));
      if (remainingSeconds === 0 && activeSession.status !== 'expired') {
        activeSession =
          (await dbService.updateCodingSession(activeSession.id, { status: 'expired' })) || {
            ...activeSession,
            status: 'expired',
          };
        await dbService.updateCodingRoundStatus(round.id, 'expired');
      }
    }

    if (activeSession.status === 'expired') {
      return NextResponse.json(
        { error: 'This coding session has expired.' },
        { status: 410 }
      );
    }

    const questions = await dbService.getCodingQuestionsByRoundId(round.id);
    const submissions = await dbService.getCodingSubmissionsByRoundId(round.id);
    const evaluations = await dbService.getCodingEvaluationsByRoundId(round.id);
    const showFeedback = round.evaluation_criteria?.showFeedbackToCandidate !== false;

    return NextResponse.json({
      success: true,
      session: sanitizeCodingSessionForClient(activeSession),
      interview: {
        interview_id: interview.interview_id,
        jobPosition: interview.jobPosition,
        interview_stage: normalizeInterviewStage(interview.interview_stage || 'DSA_ROUND_ACTIVE'),
      },
      round,
      questions: questions.map((q) => sanitizeQuestionForCandidate(q)),
      submissions: submissions.map((s) => sanitizeSubmissionForCandidate(s, showFeedback)),
      evaluations: showFeedback ? evaluations : [],
      remainingSeconds,
    });
  } catch (err: any) {
    console.error('[API /coding/session/[sessionId] GET] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to validate coding session.' },
      { status: 500 }
    );
  }
}
