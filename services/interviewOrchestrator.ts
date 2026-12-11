import { v4 as uuidv4 } from 'uuid';
import { dbService } from './dbService';
import { generateCodingQuestions } from './codingQuestionService';
import { buildCandidateCodingUrl } from './codingSessionTokenService';
import { createCorrelationId, logOrchestrationEvent } from './interviewLogger';
import {
  CanonicalInterviewStage,
  CodingQuestion,
  DEFAULT_CODING_EVALUATION_CRITERIA,
  DSA_ANNOUNCEMENT_TEXT,
  normalizeInterviewStage,
} from '../types/coding';

const ALLOWED_STAGE_TRANSITIONS: Record<CanonicalInterviewStage, CanonicalInterviewStage[]> = {
  INTRODUCTION: ['INTRODUCTION', 'GENERAL_INTERVIEW', 'TECHNICAL_INTERVIEW', 'DSA_TRANSITION_PENDING'],
  GENERAL_INTERVIEW: ['GENERAL_INTERVIEW', 'TECHNICAL_INTERVIEW', 'DSA_TRANSITION_PENDING'],
  TECHNICAL_INTERVIEW: ['TECHNICAL_INTERVIEW', 'DSA_TRANSITION_PENDING', 'INTERVIEW_COMPLETED'],
  DSA_TRANSITION_PENDING: ['DSA_TRANSITION_PENDING', 'DSA_SESSION_CREATING', 'DSA_ROUND_ACTIVE'],
  DSA_SESSION_CREATING: ['DSA_SESSION_CREATING', 'DSA_ROUND_ACTIVE'],
  DSA_ROUND_ACTIVE: ['DSA_ROUND_ACTIVE', 'DSA_SUBMITTED', 'DSA_EVALUATION_COMPLETED', 'DSA_FOLLOW_UP'],
  DSA_SUBMITTED: ['DSA_SUBMITTED', 'DSA_EVALUATION_COMPLETED'],
  DSA_EVALUATION_COMPLETED: ['DSA_EVALUATION_COMPLETED', 'DSA_FOLLOW_UP'],
  DSA_FOLLOW_UP: ['DSA_FOLLOW_UP', 'INTERVIEW_COMPLETED'],
  INTERVIEW_COMPLETED: ['INTERVIEW_COMPLETED'],
};

export function canTransitionStage(
  current: string | null | undefined,
  next: CanonicalInterviewStage
): boolean {
  const normalizedCurrent = normalizeInterviewStage(current);
  const allowed = ALLOWED_STAGE_TRANSITIONS[normalizedCurrent] || [];
  return allowed.includes(next);
}

export async function transitionInterviewStage(params: {
  interviewId: string;
  currentStage?: string | null;
  targetStage: CanonicalInterviewStage;
  correlationId?: string;
}): Promise<{ ok: boolean; stage: CanonicalInterviewStage }> {
  const normalizedCurrent = normalizeInterviewStage(params.currentStage);
  if (!canTransitionStage(normalizedCurrent, params.targetStage)) {
    logOrchestrationEvent({
      tag: '[DSA] Invalid state transition rejected',
      interviewId: params.interviewId,
      correlationId: params.correlationId,
      level: 'warn',
      details: { from: normalizedCurrent, to: params.targetStage },
    });
    return { ok: false, stage: normalizedCurrent };
  }

  const persisted = await dbService.updateInterviewStage(params.interviewId, params.targetStage);
  if (!persisted) {
    throw new Error(`Failed to persist interview stage transition ${normalizedCurrent} -> ${params.targetStage}`);
  }
  return { ok: true, stage: params.targetStage };
}

export async function resolveRoundAndQuestions(interviewId: string, correlationId?: string) {
  const interview = await dbService.getInterviewById(interviewId);
  if (!interview) return null;

  let round = await dbService.getCodingRoundByInterviewId(interviewId);
  const cfg = interview.coding_config;
  const codingEnabled = Boolean(interview.coding_enabled || cfg?.enabled || round);

  if (!codingEnabled) {
    return { interview, codingEnabled: false, round: null, questions: [] as CodingQuestion[] };
  }

  if (!round) {
    round = await dbService.createOrUpdateCodingRound({
      id: uuidv4(),
      interview_id: interviewId,
      status: 'pending',
      difficulty: cfg?.difficulty || 'Medium',
      languages: cfg?.languages && cfg.languages.length > 0 ? cfg.languages : ['python', 'java', 'cpp'],
      topics: cfg?.topics && cfg.topics.length > 0 ? cfg.topics : ['Arrays', 'Hashing'],
      duration: cfg?.durationMinutes || 30,
      evaluation_criteria: cfg?.evaluationCriteria || DEFAULT_CODING_EVALUATION_CRITERIA,
      final_weights: cfg?.finalWeights,
    });
  }

  // Retrieve existing generated DSA questions first (by round ID or interview ID)
  let questions = await dbService.getCodingQuestionsByRoundId(round.id);
  if (questions.length === 0) {
    questions = await dbService.getCodingQuestionsByInterviewId(interviewId);
  }
  if (questions.length > 0) {
    logOrchestrationEvent({
      tag: '[DSA] Existing questions retrieved',
      interviewId,
      correlationId,
      details: {
        roundId: round.id,
        count: questions.length,
        questionIds: questions.map((q) => q.id),
      },
    });
  } else if (cfg?.questions && cfg.questions.length > 0) {
    const attached = cfg.questions.map((q, idx) => ({
      ...q,
      id: q.id || uuidv4(),
      coding_round_id: round!.id,
      interview_id: interviewId,
      order_index: idx,
    }));
    questions = await dbService.saveCodingQuestions(attached);
    logOrchestrationEvent({
      tag: '[DSA] Existing questions retrieved',
      interviewId,
      correlationId,
      details: {
        source: 'coding_config',
        roundId: round.id,
        count: questions.length,
      },
    });
  } else {
    const generated = await generateCodingQuestions({
      jobPosition: interview.jobPosition,
      jobDescription: interview.jobDescription,
      experienceLevel: interview.experience_level,
      difficulty: round.difficulty,
      topics: round.topics,
      languages: round.languages,
      questionCount: cfg?.questionCount || 1,
      customTestCases: cfg?.customTestCases,
    });
    const attached = generated.questions.map((q, idx) => ({
      ...q,
      coding_round_id: round!.id,
      interview_id: interviewId,
      order_index: idx,
    }));
    questions = await dbService.saveCodingQuestions(attached);
    logOrchestrationEvent({
      tag: '[DSA] Existing questions retrieved',
      interviewId,
      correlationId,
      details: {
        source: 'generated_on_demand',
        roundId: round.id,
        count: questions.length,
      },
    });
  }

  return { interview, codingEnabled: true, round, questions };
}

export function buildFollowUpSummary(questions: CodingQuestion[], submissions: any[], evaluations: any[]) {
  if (!submissions.length || !evaluations.length) return null;
  const latestSub = submissions[0];
  const latestEval = evaluations.find((e) => e.submission_id === latestSub.id) || evaluations[0];
  const q = questions.find((item) => item.id === latestSub.question_id);
  return {
    questionTitle: q?.title || 'Coding Challenge',
    language: latestSub.language,
    executionStatus: latestSub.execution_status,
    passedTestCases: latestSub.passed_test_cases,
    totalTestCases: latestSub.total_test_cases,
    score: latestEval.score,
    algorithmIdentified: latestEval.algorithm_identified,
    timeComplexity: latestEval.time_complexity,
    spaceComplexity: latestEval.space_complexity,
    followUpQuestions: latestEval.follow_up_questions,
    strengths: latestEval.strengths,
    weaknesses: latestEval.weaknesses,
  };
}

export interface OrchestrateDsaParams {
  interview_id: string;
  currentStage?: string;
  askedTechnicalCount?: number;
  totalTechnicalQuestions?: number;
  candidateEmail?: string;
  candidateName?: string;
  forceTrigger?: boolean;
  explicitToolCall?: boolean;
  triggerSource?: string;
  correlationId?: string;
}

export async function orchestrateDsaTransition(params: OrchestrateDsaParams) {
  const correlationId = params.correlationId || createCorrelationId('dsa');
  const {
    interview_id,
    currentStage = 'TECHNICAL_INTERVIEW',
    askedTechnicalCount = 0,
    totalTechnicalQuestions,
    candidateEmail,
    candidateName,
    forceTrigger = false,
    explicitToolCall = false,
    triggerSource = 'orchestrate_api',
  } = params;

  const resolved = await resolveRoundAndQuestions(interview_id, correlationId);
  if (!resolved) {
    return { status: 404, body: { error: 'Interview not found.', correlationId } };
  }

  const { interview, codingEnabled, round, questions } = resolved;
  if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
    return { status: 410, body: { error: 'This interview link has expired.', correlationId } };
  }

  const persistedStage = normalizeInterviewStage(interview.interview_stage || currentStage);

  if (!codingEnabled || !round) {
    return {
      status: 200,
      body: {
        success: true,
        correlationId,
        codingEnabled: false,
        shouldTriggerDSA: false,
        stage: persistedStage,
      },
    };
  }

  const cleanEmail = (
    candidateEmail ||
    round.candidate_email ||
    'candidate@example.com'
  )
    .trim()
    .toLowerCase();

  // Check if an evaluated/submitted round already exists -> route directly to DSA_FOLLOW_UP
  if (
    round.status === 'evaluated' ||
    round.status === 'submitted' ||
    persistedStage === 'DSA_FOLLOW_UP' ||
    persistedStage === 'INTERVIEW_COMPLETED'
  ) {
    const submissions = await dbService.getCodingSubmissionsByRoundId(round.id);
    const evaluations = await dbService.getCodingEvaluationsByRoundId(round.id);
    const session = await dbService.getCodingSessionByInterview(interview_id, cleanEmail);
    return {
      status: 200,
      body: {
        success: true,
        correlationId,
        codingEnabled: true,
        shouldTriggerDSA: false,
        alreadyEvaluated: true,
        stage: persistedStage === 'INTERVIEW_COMPLETED' ? 'INTERVIEW_COMPLETED' : 'DSA_FOLLOW_UP',
        codingSession: session
          ? {
              sessionId: session.id,
              codingUrl: session.coding_url,
              status: session.status,
              questionCount: questions.length,
              difficulty: round.difficulty,
              durationMinutes: round.duration,
              remainingSeconds: 0,
            }
          : null,
        followUpSummary: buildFollowUpSummary(questions, submissions, evaluations),
      },
    };
  }

  // Idempotency: if a coding session ALREADY exists for this interview/candidate, return it
  const existingSession =
    (await dbService.getCodingSessionByInterview(interview_id, cleanEmail)) ||
    (cleanEmail === 'candidate@example.com'
      ? await dbService.getCodingSessionByInterview(interview_id)
      : null);

  if (existingSession && (existingSession.status === 'active' || existingSession.status === 'created')) {
    const expiresAt =
      existingSession.expires_at ||
      round.expires_at ||
      new Date(Date.now() + (round.duration || 30) * 60_000).toISOString();
    const { session: issuedSession, rawToken } = await dbService.issueCodingSessionWithToken({
      interview_id,
      coding_round_id: round.id,
      candidate_email: cleanEmail,
      candidate_name: candidateName || existingSession.candidate_name || null,
      token_expires_at: expiresAt,
    });
    const tokenizedCodingUrl = buildCandidateCodingUrl(issuedSession.id, rawToken);
    const remainingSeconds = expiresAt
      ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
      : (round.duration || 30) * 60;

    if (persistedStage !== 'DSA_ROUND_ACTIVE') {
      await dbService.updateInterviewStage(interview_id, 'DSA_ROUND_ACTIVE');
    }

    logOrchestrationEvent({
      tag: '[DSA] Coding URL generated',
      interviewId: interview_id,
      correlationId,
      details: {
        idempotentReplay: true,
        sessionId: issuedSession.id,
        codingUrl: issuedSession.coding_url,
        triggerSource,
      },
    });

    return {
      status: 200,
      body: {
        success: true,
        correlationId,
        codingEnabled: true,
        shouldTriggerDSA: true,
        alreadyTriggered: true,
        stage: 'DSA_ROUND_ACTIVE',
        announcement: DSA_ANNOUNCEMENT_TEXT,
        codingUrl: tokenizedCodingUrl,
        codingSession: {
          sessionId: issuedSession.id,
          codingUrl: tokenizedCodingUrl,
          status: issuedSession.status,
          questionCount: questions.length,
          difficulty: round.difficulty,
          durationMinutes: round.duration,
          remainingSeconds,
          languages: round.languages,
          topics: round.topics,
        },
      },
    };
  }

  // Evaluate deterministic backend trigger condition
  const cfg = interview.coding_config;
  const triggerMode = cfg?.triggerMode || 'after_technical';
  const configuredN = Math.max(1, Number(cfg?.triggerAfterQuestions) || 2);
  const totalTech = Math.max(
    1,
    totalTechnicalQuestions ?? (Array.isArray(interview.questionList) ? interview.questionList.length : 1)
  );
  const normalizedRequestedStage = normalizeInterviewStage(currentStage);

  const shouldTrigger =
    Boolean(forceTrigger) ||
    Boolean(explicitToolCall) ||
    (triggerMode === 'after_general' &&
      (normalizedRequestedStage === 'GENERAL_INTERVIEW' ||
        normalizedRequestedStage === 'TECHNICAL_INTERVIEW')) ||
    (triggerMode === 'after_n_questions' && askedTechnicalCount >= Math.min(totalTech, configuredN)) ||
    (triggerMode === 'after_technical' && askedTechnicalCount >= totalTech);

  if (!shouldTrigger) {
    return {
      status: 200,
      body: {
        success: true,
        correlationId,
        codingEnabled: true,
        shouldTriggerDSA: false,
        stage: persistedStage,
        questionsRemainingBeforeDSA: Math.max(
          0,
          (triggerMode === 'after_n_questions' ? Math.min(totalTech, configuredN) : totalTech) -
            askedTechnicalCount
        ),
      },
    };
  }

  // ── Deterministic Backend State Machine Transition ──
  logOrchestrationEvent({
    tag: '[INTERVIEW] Technical interview completed',
    interviewId: interview_id,
    correlationId,
    details: { askedTechnicalCount, totalTech, triggerMode, triggerSource },
  });

  logOrchestrationEvent({
    tag: '[DSA] Transition requested',
    interviewId: interview_id,
    correlationId,
    details: { currentStage: persistedStage, triggerSource, explicitToolCall, forceTrigger },
  });

  const pendingStep = await transitionInterviewStage({
    interviewId: interview_id,
    currentStage: persistedStage,
    targetStage: 'DSA_TRANSITION_PENDING',
    correlationId,
  });

  if (!pendingStep.ok) {
    return {
      status: 409,
      body: {
        error: `Cannot transition to DSA round from stage ${persistedStage}.`,
        correlationId,
        stage: persistedStage,
      },
    };
  }

  logOrchestrationEvent({
    tag: '[DSA] Transition validated',
    interviewId: interview_id,
    correlationId,
    details: { stage: 'DSA_TRANSITION_PENDING', questionCount: questions.length },
  });

  await transitionInterviewStage({
    interviewId: interview_id,
    currentStage: 'DSA_TRANSITION_PENDING',
    targetStage: 'DSA_SESSION_CREATING',
    correlationId,
  });

  logOrchestrationEvent({
    tag: '[DSA] Coding session creation started',
    interviewId: interview_id,
    correlationId,
    details: { roundId: round.id },
  });

  const now = new Date();
  const durationMinutes = round.duration || 30;
  const expiresAt = round.expires_at || new Date(now.getTime() + durationMinutes * 60_000).toISOString();
  const startedAt = round.started_at || now.toISOString();

  const { session, rawToken } = await dbService.issueCodingSessionWithToken({
    interview_id,
    coding_round_id: round.id,
    candidate_email: cleanEmail,
    candidate_name: candidateName || null,
    token_expires_at: expiresAt,
  });

  const updatedSession =
    (await dbService.updateCodingSession(session.id, {
      status: 'active',
      started_at: startedAt,
      expires_at: expiresAt,
      candidate_name: candidateName || session.candidate_name || null,
    })) || { ...session, status: 'active' as const, started_at: startedAt, expires_at: expiresAt };

  const tokenizedCodingUrl = buildCandidateCodingUrl(updatedSession.id, rawToken);

  await dbService.updateCodingRoundStatus(round.id, 'active', {
    started_at: startedAt,
    expires_at: expiresAt,
    candidate_email: cleanEmail,
  });

  logOrchestrationEvent({
    tag: '[DSA] Coding session saved',
    interviewId: interview_id,
    correlationId,
    details: { sessionId: updatedSession.id, roundId: round.id, status: updatedSession.status },
  });

  await transitionInterviewStage({
    interviewId: interview_id,
    currentStage: 'DSA_SESSION_CREATING',
    targetStage: 'DSA_ROUND_ACTIVE',
    correlationId,
  });

  logOrchestrationEvent({
    tag: '[DSA] Coding URL generated',
    interviewId: interview_id,
    correlationId,
    details: { sessionId: updatedSession.id, codingUrl: updatedSession.coding_url },
  });

  const remainingSeconds = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));

  return {
    status: 200,
    body: {
      success: true,
      correlationId,
      codingEnabled: true,
      shouldTriggerDSA: true,
      alreadyTriggered: false,
      stage: 'DSA_ROUND_ACTIVE',
      announcement: DSA_ANNOUNCEMENT_TEXT,
      codingUrl: tokenizedCodingUrl,
      codingSession: {
        sessionId: updatedSession.id,
        codingUrl: tokenizedCodingUrl,
        status: updatedSession.status,
        questionCount: questions.length,
        difficulty: round.difficulty,
        durationMinutes,
        remainingSeconds,
        languages: round.languages,
        topics: round.topics,
      },
    },
  };
}
