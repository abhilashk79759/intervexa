import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { evaluateVoicePerformance } from '../../../../services/voicePerformanceEvaluation';
import { emptyVoiceEvaluation } from '../../../../services/voicePerformanceRubric';
import { translateConversationTranscript } from '../../../../services/translationService';
import {
  buildCombinedFinalReport,
  computeRandomForestEvaluation,
} from '../../../../services/finalEvaluationService';
import type { InterviewResult, EvaluationScores, CompletionEvaluation, VoicePerformanceEvaluation } from '../../../../types/database';
import { z } from 'zod';
import { getCandidateAttempt } from '../../../../services/candidateCodingEligibility';
import { buildCompletionEvaluation, collectVoiceAnswers, transcriptAnswerEvidence } from '../../../../services/completionEvaluation';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const CandidateSubmitSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format'),
  fullname: z.string().min(1, 'Full name is required'),
  email: z.string().email('Valid candidate email is required').optional(),
  conversation_transcript: z.string().optional().default('Candidate completed audio interaction with interviewer.'),
  question_evaluations: z.array(z.any()).optional().default([]),
  question_selection: z.enum(['planned', 'adaptive']).default('planned'),
  interview_session_token: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = CandidateSubmitSchema.safeParse(rawBody);
    if (!validation.success) {
      const firstErr = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: firstErr, details: validation.error.format() }, { status: 400 });
    }

    const {
      interview_id,
      fullname,
      email,
      conversation_transcript,
      question_selection,
      interview_session_token,
    } = validation.data;

    // 1. Require verified candidate interview session (bound to interview_id + email), owning recruiter, or internal auth
    const authCheck = await authServer.authorizeInterviewParticipantOrInternal({
      request,
      interviewId: interview_id,
      candidateEmail: email,
      bodySessionToken: interview_session_token,
      requireInterviewIdForCandidate: true,
      // A signed interview token bound to the interview is the identity for
      // public-link candidates who do not provide an email address.
      requireCandidateEmailMatch: Boolean(email),
      allowCodingSessionToken: false,
      checkExpiry: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const interview = authCheck.interview || (await dbService.getInterviewById(interview_id));
    if (!interview) {
      return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
    }

    // Verify signed-in candidate identity matches submitted candidate email when authenticated
    let resultEmail = email?.trim().toLowerCase() || authCheck.candidateEmail?.trim().toLowerCase() || '';
    if (authCheck.mode === 'candidate_session') {
      try {
        const signedInUser = await authServer.verifySupabaseAuthUser(request);
        if (signedInUser?.email) {
          const callerProfile = await dbService.findExistingUserReadOnly({
            id: signedInUser.id,
            email: signedInUser.email,
          });
          if (
            callerProfile?.role === 'candidate' &&
            resultEmail &&
            callerProfile.email.trim().toLowerCase() !== resultEmail
          ) {
            return NextResponse.json(
              { error: 'Forbidden: Submitted candidate email does not match your signed-in account.' },
              { status: 403 }
            );
          }
          if (callerProfile?.role === 'candidate' && !resultEmail) {
            resultEmail = callerProfile.email.trim().toLowerCase();
          }
        }
      } catch {
        // Non-blocking when auth lookup is unavailable
      }
    }

    const rawTranscript = conversation_transcript || 'Candidate completed audio interaction with interviewer.';

    // Ensure entire conversation transcript is in English, translating any Kannada candidate turns
    const transcriptText = await translateConversationTranscript(rawTranscript, {
      jobPosition: interview.jobPosition,
    });

    const canonicalQuestions = Array.isArray(interview.questionList) ? interview.questionList : [];
    const adaptive = question_selection === 'adaptive' && !interview.coding_enabled;
    const evidence = transcriptAnswerEvidence(rawTranscript);
    // Grade transcript evidence. Client-reported marks and answer pairs have no scoring authority.
    const questions = collectVoiceAnswers(transcriptText, adaptive ? [] : canonicalQuestions);
    const hasAnswers = evidence === 'meaningful' && questions.some(item => item.answer);
    let reason: CompletionEvaluation['reason'];
    let voiceEvaluation: VoicePerformanceEvaluation | undefined;

    if (evidence === 'technical_error') {
      reason = 'technical_failure';
    } else if (!hasAnswers) {
      reason = 'no_answers';
      voiceEvaluation = emptyVoiceEvaluation(questions.map(item => item.question));
    } else {
      try {
        voiceEvaluation = await evaluateVoicePerformance(questions, interview.jobPosition, interview.jobDescription);
      } catch (error) {
        console.warn('Final voice scoring was unavailable.', error instanceof Error ? error.name : 'UnknownError');
        reason = 'scoring_unavailable';
      }
    }

    const dimensions = voiceEvaluation?.scores;
    const scores: EvaluationScores = {
      technical: dimensions?.technicalKnowledge ?? 0,
      communication: dimensions?.communication ?? 0,
      problem_solving: dimensions?.problemSolving ?? 0,
      experience: 0,
      overall: voiceEvaluation?.scoreOutOfTen ?? 0,
      voice_evaluation: voiceEvaluation,
      strengths: voiceEvaluation?.strengths,
      improvement_suggestions: voiceEvaluation?.improvements,
    };
    const recommendations = reason === 'technical_failure' ? 'Interview Not Completed (Technical Failure)'
      : reason === 'scoring_unavailable' ? 'The recorded answers could not be scored because the evaluation service was unavailable.'
        : reason === 'no_answers' ? 'No usable answers were recorded. There is insufficient performance evidence.'
          : voiceEvaluation?.improvements.join('\n') ?? '';

    const codingRound = await dbService.getCodingRoundByInterviewId(interview_id);
    const codingEnabled = Boolean(interview.coding_enabled || codingRound);
    const [codingSubmissions, codingEvaluations, ml] = await Promise.all([
      codingRound ? dbService.getCodingSubmissionsByRoundId(codingRound.id) : [],
      codingRound ? dbService.getCodingEvaluationsByRoundId(codingRound.id) : [],
      hasAnswers ? computeRandomForestEvaluation({
        transcript: questions.map(item => item.answer).filter(Boolean).join('\n'),
        expectedKeyPoints: questions.flatMap(item => item.expectedKeyPoints ?? []),
        jobDescription: interview.jobDescription,
      }) : null,
    ]);
    if (ml) {
      scores.ml_similarity_score = ml.mlScore.similarityScore;
      scores.linguistic_metrics = ml.mlScore.linguisticMetrics;
      scores.random_forest_score = ml.prediction.predicted_score;
      scores.rf_confidence_interval = ml.prediction.confidence_interval;
      scores.rf_model_version = ml.prediction.model_version;
      scores.rf_source = ml.prediction.source;
    }

    const finalReport = buildCombinedFinalReport({
      voiceScores: scores,
      submissions: codingSubmissions,
      evaluations: codingEvaluations,
      randomForestPrediction: ml?.prediction,
      weights: codingRound?.final_weights || interview.coding_config?.finalWeights,
      codingEnabled,
    });
    scores.final_report = finalReport;
    if (codingEnabled) {
      scores.coding_accuracy = finalReport.measuredMetrics.codingAccuracyPercent;
      scores.coding_score = finalReport.measuredMetrics.codingScoreOutOfTen;
    }

    let codingScore: number | null = null;
    let codingLookupFailed = false;
    try {
      const identity = await authServer.verifySupabaseAuthUser(request);
      const identityEmail = identity?.email.trim().toLowerCase();
      const boundEmail = authCheck.mode === 'candidate_session' ? authCheck.candidateEmail?.trim().toLowerCase() : undefined;
      const verifiedId = identityEmail && identityEmail === resultEmail ? identity?.id : undefined;
      const candidateId = verifiedId || (boundEmail && boundEmail === resultEmail
        ? (await dbService.findExistingUserReadOnly({ email: boundEmail }))?.id : undefined);
      if (candidateId) {
        const attempt = await getCandidateAttempt(interview_id, candidateId);
        if (attempt?.status === 'passed' || attempt?.status === 'failed') codingScore = attempt.score;
      }
    } catch {
      codingLookupFailed = true;
    }

    const completion = buildCompletionEvaluation(codingScore, voiceEvaluation?.percent ?? null,
      voiceEvaluation ? 'complete' : 'technical_error', reason);
    scores.completion_evaluation = completion;
    if (codingScore !== null) scores.coding_score = codingScore / 10;
    finalReport.aiAssessments.hiringRecommendation = completion.finalStatus === 'selected' ? 'Selected for this mock interview.' : 'Rejected for this mock interview.';
    if (codingLookupFailed) console.warn('Coding evaluation could not be loaded for completion.');

    // 5. Assemble and save interview result FIRST; only mark stage completed after result persistence succeeds
    const resultRecord: InterviewResult = {
      interview_id,
      fullname,
      // Keep the database's non-null email field truthful: empty means the
      // candidate used the signed public interview session without an email.
      email: resultEmail,
      conversation_transcript: transcriptText,
      scores,
      recommendations,
      decision: completion.finalStatus,
    };

    const saved = await dbService.submitInterviewResult(resultRecord);
    await dbService.updateInterviewStage(interview_id, 'INTERVIEW_COMPLETED');

    return NextResponse.json({
      success: true,
      result: saved,
    });
  } catch (error: any) {
    console.error('Error submitting interview candidate result:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to submit interview results' },
      { status: 500 }
    );
  }
}
