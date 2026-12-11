import { NextRequest, NextResponse } from 'next/server';
import { authServer } from '../../../services/authServer';
import {
  isGeminiConfigured,
  evaluateAnswerWithGemini,
  evaluateTranscriptWithGemini,
  createUnavailableStrictEvaluation,
} from '../../../services/geminiEvaluationService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const EvaluateSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format').optional(),
  candidateEmail: z.string().email().optional(),
  interview_session_token: z.string().optional(),
  jobPosition: z.string().optional().default('Software Engineer'),
  jobDescription: z.string().optional().default('Technical interview evaluation for engineering role.'),
  transcript: z.string().optional(),
  answer: z.string().optional(),
  question: z.string().optional(),
  questionList: z.array(z.any()).optional().default([]),
  expectedKeyPoints: z.array(z.any()).optional().default([]),
  resumeInfo: z.any().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json(
        { error: 'Candidate answer or transcript is required for evaluation.' },
        { status: 400 }
      );
    }

    const validation = EvaluateSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid evaluation request payload.' },
        { status: 400 }
      );
    }

    const {
      interview_id,
      candidateEmail,
      interview_session_token,
      jobPosition,
      jobDescription,
      transcript,
      answer,
      question,
      questionList,
      expectedKeyPoints,
      resumeInfo,
    } = validation.data;

    const authCheck = await authServer.authorizeInterviewParticipantOrInternal({
      request,
      interviewId: interview_id,
      candidateEmail,
      bodySessionToken: interview_session_token,
      requireInterviewIdForCandidate: true,
      allowCodingSessionToken: false,
      checkExpiry: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const candidateText = (answer || transcript || '').trim();

    if (!candidateText && !question) {
      return NextResponse.json(
        { error: 'Candidate answer or transcript is required for evaluation.' },
        { status: 400 }
      );
    }

    const evaluationQuestions = question
      ? [{ question, answer: candidateText, expectedKeyPoints: Array.isArray(expectedKeyPoints) ? expectedKeyPoints.map(String) : [] }]
      : (Array.isArray(questionList) ? questionList : []).map((item: any) => ({
          question: typeof item === 'string' ? item : String(item?.question || ''),
          answer: '',
          expectedKeyPoints: Array.isArray(item?.expectedKeyPoints) ? item.expectedKeyPoints.map(String) : [],
        }));

    if (!isGeminiConfigured()) {
      const strictEvaluation = createUnavailableStrictEvaluation(
        evaluationQuestions,
        'Gemini is not configured. No technical score was assigned.'
      );
      return NextResponse.json(
        { success: false, provider: 'gemini', status: 'unavailable', strict_evaluation: strictEvaluation },
        { status: 503 }
      );
    }

    try {
      // Single answer and transcript paths use the same strict rubric and JSON shape.
      if (question && candidateText) {
        const geminiResult = await evaluateAnswerWithGemini({
          question,
          answer: candidateText,
          jobPosition,
          jobDescription,
          expectedKeyPoints: Array.isArray(expectedKeyPoints) ? expectedKeyPoints.map(String) : [],
        });
        return NextResponse.json({
          success: true,
          provider: 'gemini',
          status: 'complete',
          evaluation: geminiResult,
          strict_evaluation: geminiResult.strict_evaluation,
        });
      }

      const geminiTranscriptRes = await evaluateTranscriptWithGemini({
        transcript: candidateText,
        questionList: Array.isArray(questionList) ? questionList : [],
        jobPosition,
        jobDescription,
      });
      return NextResponse.json({
        success: true,
        provider: 'gemini',
        status: geminiTranscriptRes.strictEvaluation.status,
        evaluation: geminiTranscriptRes.evaluation,
        strict_evaluation: geminiTranscriptRes.strictEvaluation,
        scores: geminiTranscriptRes.scores,
        recommendations: geminiTranscriptRes.recommendations,
        decision: geminiTranscriptRes.decision,
      });
    } catch (geminiErr: any) {
      console.warn('Strict Gemini evaluation unavailable; no fallback score will be assigned.');
      const strictEvaluation = createUnavailableStrictEvaluation(
        evaluationQuestions,
        'Gemini did not return a valid strict evaluation. No technical score was assigned.'
      );
      return NextResponse.json(
        { success: false, provider: 'gemini', status: 'unavailable', strict_evaluation: strictEvaluation },
        { status: 503 }
      );
    }
  } catch (error: any) {
    console.error('Error in /api/evaluate:', error);
    return NextResponse.json(
      { error: error.message || 'Evaluation failed' },
      { status: 500 }
    );
  }
}
