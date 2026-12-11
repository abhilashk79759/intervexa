import { NextRequest, NextResponse } from 'next/server';
import axios from 'axios';
import { authServer } from '../../../../services/authServer';
import { validateAndFormatQuestion } from '../../../../services/questionQualityService';
import { extractTechnicalSkills } from '../../../../services/mlService';
import {
  validateCandidateAnswer,
  AnswerValidationResult,
  ResponseClassification,
  ValidationCategory,
  mapToValidationCategory,
} from '../../../../services/answerValidationService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const AnalyzeAnswerSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format').optional(),
  candidateEmail: z.string().email().optional(),
  interview_session_token: z.string().optional(),
  candidateAnswer: z.string().trim().min(1, 'Candidate answer is required.'),
  question: z.string().optional().default(''),
  jobPosition: z.string().optional().default('Software Engineer'),
  jobDescription: z.string().optional().default(''),
  candidateName: z.string().optional().default('Candidate'),
  isIntroduction: z.boolean().optional().default(false),
  previousQuestions: z.array(z.string()).optional().default([]),
  currentDifficulty: z.string().optional().default('Medium'),
  interviewStage: z.string().optional().default('technical_core'),
  retryCount: z.number().int().nonnegative().optional().default(0),
  codingContext: z
    .object({
      questionTitle: z.string().optional(),
      language: z.string().optional(),
      executionStatus: z.string().optional(),
      passedTestCases: z.number().optional(),
      totalTestCases: z.number().optional(),
      algorithmIdentified: z.string().optional(),
      timeComplexity: z.string().optional(),
      spaceComplexity: z.string().optional(),
    })
    .optional(),
});

export type AnswerQuality = 'strong' | 'partially_correct' | 'incomplete' | 'incorrect' | 'dont_know';

export interface AnswerAnalysisResult {
  acknowledgment: string;
  followUpQuestion: string;
  question?: string;
  category?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  skill?: string;
  reason?: string;
  answerQuality?: AnswerQuality;
  detectedTopics: string[];
  isFollowUpRecommended: boolean;
  classification?: ResponseClassification;
  validation_category?: ValidationCategory;
  relevance_score?: number;
  correctness_score?: number;
  completeness_score?: number;
  reasoning_score?: number;
  final_score?: number;
  feedback?: string;
  is_valid_answer?: boolean;
  should_advance?: boolean;
  retry_required?: boolean;
  next_action?: string;
  spoken_response?: string;
  retry_count?: number;
}

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json(
        { error: 'Candidate answer is required.' },
        { status: 400 }
      );
    }

    const validation = AnalyzeAnswerSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Candidate answer is required.' },
        { status: 400 }
      );
    }

    const {
      interview_id,
      candidateEmail,
      interview_session_token,
      candidateAnswer,
      question,
      jobPosition,
      jobDescription,
      candidateName,
      isIntroduction,
      previousQuestions,
      currentDifficulty,
      interviewStage,
      retryCount,
      codingContext,
    } = validation.data;

    const authCheck = await authServer.authorizeInterviewParticipantOrInternal({
      request,
      interviewId: interview_id,
      candidateEmail,
      bodySessionToken: interview_session_token,
      requireInterviewIdForCandidate: true,
      allowCodingSessionToken: true,
      checkExpiry: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const cleanAnswer = candidateAnswer.trim();
    const enrichedQuestion =
      (interviewStage === 'CODING_FOLLOW_UP' || interviewStage === 'DSA_FOLLOW_UP') && codingContext
        ? `${question} [Context: Candidate submitted ${codingContext.language || 'code'} for "${codingContext.questionTitle || 'coding challenge'}", status ${codingContext.executionStatus || 'evaluated'}, ${codingContext.passedTestCases ?? 0}/${codingContext.totalTestCases ?? 0} test cases passed, approach: ${codingContext.algorithmIdentified || 'implemented'}, complexity: ${codingContext.timeComplexity || 'N/A'} time / ${codingContext.spaceComplexity || 'N/A'} space]`
        : question;
    const isIntro = isIntroduction || /introduce yourself|tell me about yourself|who are you/i.test(question);
    const trackedPrevious = Array.isArray(previousQuestions) ? previousQuestions : [question];

    // 1. Run Intelligent Answer Validation & Classification
    const validationResult: AnswerValidationResult = await validateCandidateAnswer({
      candidateAnswer: cleanAnswer,
      question: enrichedQuestion,
      jobPosition,
      jobDescription,
      candidateName,
      isIntroduction: isIntro,
      previousQuestions: trackedPrevious,
      currentDifficulty,
      interviewStage,
      retryCount,
    });

    // 2. Strict Gate: If answer is INVALID (e.g. GREETING, EMPTY, IRRELEVANT), do NOT advance!
    if (!validationResult.is_valid_answer) {
      console.log(`[ANSWER VALIDATION] Invalid response detected: ${validationResult.classification}. Retry required: ${validationResult.retry_required}`);
      return NextResponse.json({
        success: true,
        classification: validationResult.classification,
        validation_category: validationResult.validation_category || mapToValidationCategory(validationResult.classification),
        relevance_score: validationResult.relevance_score,
        correctness_score: validationResult.correctness_score,
        completeness_score: validationResult.completeness_score,
        reasoning_score: validationResult.reasoning_score,
        final_score: validationResult.final_score,
        feedback: validationResult.feedback,
        is_valid_answer: false,
        should_advance: validationResult.should_advance,
        retry_required: validationResult.retry_required,
        next_action: validationResult.next_action,
        spoken_response: validationResult.spoken_response,
        acknowledgment: validationResult.acknowledgment,
        question,
        followUpQuestion: question,
        category: 'Answer Clarification',
        difficulty: 'Medium',
        skill: 'Communication',
        reason: validationResult.feedback,
        answerQuality: validationResult.answerQuality || 'incomplete',
        detectedTopics: [],
        isFollowUpRecommended: false,
        retry_count: validationResult.retry_count,
        evaluation: validationResult.evaluation,
        provider: 'validation_service',
      });
    }

    // 3. Candidate Introduction Flow (when valid introduction answer received)
    if (isIntro) {
      const lower = cleanAnswer.toLowerCase();
      const mentionsMockInterview = lower.includes('mock interview') || lower.includes('evaluation system');
      const mentionsAI = lower.includes('artificial intelligence') || lower.includes('machine learning') || lower.includes('ai') || lower.includes('ml');
      const mentionsDatabases = lower.includes('database') || lower.includes('sql') || lower.includes('mongodb');
      const mentionsDiploma = lower.includes('diploma') || lower.includes('ece') || lower.includes('electronics');
      const mentionsBE = lower.includes('b.e') || lower.includes('bachelor') || lower.includes('b.tech');

      const topics: string[] = [];
      if (mentionsMockInterview) topics.push('ML-based Mock Interview & Skill Evaluation System');
      if (mentionsAI) topics.push('Artificial Intelligence & Machine Learning');
      if (mentionsDatabases) topics.push('Databases');
      if (mentionsDiploma || mentionsBE) topics.push('Academic Engineering Background');

      const nameGreeting = candidateName ? `, ${candidateName}` : '';
      let acknowledgment = `Thank you for introducing yourself${nameGreeting}.`;
      let followUp = `Could you tell me more about your recent technical projects and how they relate to the ${jobPosition} role?`;
      let skill = 'Candidate Experience';
      let reason = 'Connects candidate introduction to job requirements';

      if (mentionsMockInterview) {
        acknowledgment = `Thank you for sharing that${nameGreeting}. Your background in AI, ML, and software development is very relevant.`;
        followUp = `Could you explain the architecture of your ML-based mock interview and skill evaluation system, and how you evaluated candidate skills using machine learning?`;
        skill = 'ML Evaluation Systems';
        reason = 'Probes architecture of candidate-cited mock interview evaluation system';
      } else if (mentionsAI && mentionsDatabases) {
        acknowledgment = `Thank you for sharing that${nameGreeting}.`;
        followUp = `Can you share how you integrated AI models with your database layer, and what trade-offs you considered?`;
        skill = 'AI & Database Architecture';
        reason = 'Explores AI and database integration cited in introduction';
      } else if (mentionsAI) {
        acknowledgment = `Thank you for sharing your background${nameGreeting}.`;
        followUp = `Could you describe one machine learning project you built and what algorithms or libraries you worked with?`;
        skill = 'Machine Learning';
        reason = 'Explores machine learning projects cited by candidate';
      }

      return NextResponse.json({
        success: true,
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 2,
        reasoning_score: 2,
        final_score: 10,
        feedback: 'Candidate successfully provided professional introduction.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: `${acknowledgment} ${followUp}`,
        acknowledgment,
        question: followUp,
        followUpQuestion: followUp,
        category: 'Project-based Deep Dive',
        difficulty: 'Easy',
        skill,
        reason,
        answerQuality: 'strong',
        detectedTopics: topics.length > 0 ? topics : ['Candidate Background'],
        isFollowUpRecommended: true,
        retry_count: retryCount,
        evaluation: validationResult.evaluation,
        provider: 'validation_service',
      });
    }

    // 4. Candidate gave an uncertain answer ("I don't know" / pass)
    if (validationResult.classification === 'UNCERTAIN') {
      return NextResponse.json({
        success: true,
        classification: 'UNCERTAIN',
        relevance_score: 0,
        correctness_score: 0,
        completeness_score: 0,
        reasoning_score: 0,
        final_score: 0,
        feedback: validationResult.feedback,
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: validationResult.spoken_response,
        acknowledgment: validationResult.acknowledgment,
        question: validationResult.spoken_response,
        followUpQuestion: '',
        category: 'Topic Transition',
        difficulty: 'Medium',
        skill: 'General',
        reason: 'Candidate passed or was unfamiliar with topic; transitions smoothly without pressure',
        answerQuality: 'dont_know',
        detectedTopics: ['Topic Transition'],
        isFollowUpRecommended: false,
        retry_count: retryCount,
        evaluation: validationResult.evaluation,
        provider: 'validation_service',
      });
    }

    // 5. Technical Questions: Format validated question / follow-up
    let followUpQ = validationResult.followUpQuestion || '';
    if (followUpQ) {
      const qualityCheck = validateAndFormatQuestion(
        {
          question: followUpQ,
          category: validationResult.category || 'Technical',
          difficulty: validationResult.difficulty || 'Medium',
          skill: validationResult.skill || 'Technical Concept',
          reason: validationResult.reason || 'Technical exploration',
        },
        trackedPrevious,
        { jobPosition }
      );
      followUpQ = qualityCheck.cleanedQuestion.question;
    }

    return NextResponse.json({
      success: true,
      classification: validationResult.classification,
      validation_category: validationResult.validation_category || mapToValidationCategory(validationResult.classification),
      relevance_score: validationResult.relevance_score,
      correctness_score: validationResult.correctness_score,
      completeness_score: validationResult.completeness_score,
      reasoning_score: validationResult.reasoning_score,
      final_score: validationResult.final_score,
      feedback: validationResult.feedback,
      is_valid_answer: validationResult.is_valid_answer,
      should_advance: validationResult.should_advance,
      retry_required: validationResult.retry_required,
      next_action: validationResult.next_action,
      spoken_response: validationResult.spoken_response,
      acknowledgment: validationResult.acknowledgment,
      question: followUpQ || question,
      followUpQuestion: followUpQ,
      category: validationResult.category || 'Technical',
      difficulty: validationResult.difficulty || 'Medium',
      skill: validationResult.skill || 'Technical Concept',
      reason: validationResult.reason || validationResult.feedback,
      answerQuality: validationResult.answerQuality || (validationResult.final_score >= 7 ? 'strong' : 'partially_correct'),
      detectedTopics: validationResult.detectedTopics || [],
      isFollowUpRecommended: validationResult.isFollowUpRecommended ?? (validationResult.classification === 'PARTIALLY_RELEVANT'),
      retry_count: retryCount,
      evaluation: validationResult.evaluation,
      provider: 'validation_service',
    });
  } catch (error: any) {
    console.error('Error in /api/interview/analyze-answer:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to analyze answer' },
      { status: 500 }
    );
  }
}
