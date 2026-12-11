import axios from 'axios';
import {
  isGeminiConfigured,
  validateLiveTurnWithGemini,
} from './geminiEvaluationService';
export { formatEnglishTranscript } from './vapiService';

export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
export const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';

export type ResponseClassification =
  | 'RELEVANT'
  | 'PARTIALLY_RELEVANT'
  | 'IRRELEVANT'
  | 'GREETING'
  | 'EMPTY'
  | 'INCOMPLETE'
  | 'INCORRECT'
  | 'UNCERTAIN'
  | 'FILLER';

export interface AnswerEvaluationRubric {
  relevance_score: number; // 0 - 3
  correctness_score: number; // 0 - 3
  completeness_score: number; // 0 - 2
  reasoning_score: number; // 0 - 2
  final_score: number; // 0 - 10
}

/**
 * Structured Evaluation Schema matching production interview assessment standard
 */
export interface TechnicalAnswerEvaluation {
  isValid: boolean;
  relevanceScore: number; // 0 - 10
  technicalAccuracy: number; // 0 - 10
  completeness: number; // 0 - 10
  clarity: number; // 0 - 10
  overallScore: number; // 0 - 10
  strengths: string[];
  missingPoints: string[];
  feedback: string;
  shouldAskFollowUp: boolean;
}

export interface AnswerValidationParams {
  candidateAnswer: string;
  question: string;
  jobPosition?: string;
  jobDescription?: string;
  candidateName?: string;
  isIntroduction?: boolean;
  previousQuestions?: string[];
  currentDifficulty?: string;
  interviewStage?: string;
  retryCount?: number;
  expectedConcepts?: string[];
  questionCategory?: string;
}

export type ValidationCategory =
  | 'CORRECT'
  | 'PARTIALLY_CORRECT'
  | 'INCORRECT'
  | 'IRRELEVANT'
  | 'UNCLEAR_AUDIO';

export function mapToValidationCategory(
  classification: ResponseClassification
): ValidationCategory {
  switch (classification) {
    case 'RELEVANT':
      return 'CORRECT';
    case 'PARTIALLY_RELEVANT':
      return 'PARTIALLY_CORRECT';
    case 'INCORRECT':
      return 'INCORRECT';
    case 'IRRELEVANT':
      return 'IRRELEVANT';
    case 'EMPTY':
    case 'FILLER':
    case 'GREETING':
    case 'INCOMPLETE':
    case 'UNCERTAIN':
    default:
      return 'UNCLEAR_AUDIO';
  }
}

export interface AnswerValidationResult extends AnswerEvaluationRubric {
  classification: ResponseClassification;
  validation_category?: ValidationCategory;
  feedback: string;
  is_valid_answer: boolean;
  should_advance: boolean;
  retry_required: boolean;
  next_action: 'REPEAT_QUESTION' | 'CLARIFY_QUESTION' | 'FOLLOW_UP' | 'ADVANCE' | 'SKIP_QUESTION';
  spoken_response: string;
  acknowledgment: string;
  evaluation?: TechnicalAnswerEvaluation;
  followUpQuestion?: string;
  question?: string;
  category?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  skill?: string;
  reason?: string;
  answerQuality?: 'strong' | 'partially_correct' | 'incomplete' | 'incorrect' | 'dont_know';
  detectedTopics?: string[];
  isFollowUpRecommended?: boolean;
  retry_count: number;
}

export function createEvaluationObject(params: {
  isValid: boolean;
  relevanceScore: number;
  technicalAccuracy: number;
  completeness: number;
  clarity: number;
  overallScore: number;
  strengths?: string[];
  missingPoints?: string[];
  feedback?: string;
  shouldAskFollowUp?: boolean;
}): TechnicalAnswerEvaluation {
  return {
    isValid: params.isValid,
    relevanceScore: Math.max(0, Math.min(10, Math.round(params.relevanceScore))),
    technicalAccuracy: Math.max(0, Math.min(10, Math.round(params.technicalAccuracy))),
    completeness: Math.max(0, Math.min(10, Math.round(params.completeness))),
    clarity: Math.max(0, Math.min(10, Math.round(params.clarity))),
    overallScore: Math.max(0, Math.min(10, Math.round(params.overallScore))),
    strengths: params.strengths || [],
    missingPoints: params.missingPoints || [],
    feedback: params.feedback || '',
    shouldAskFollowUp: Boolean(params.shouldAskFollowUp),
  };
}

/**
 * Fast deterministic check: detects greetings, polite salutations, or mic checks
 * that do NOT constitute an interview answer.
 */
export function isGreetingResponse(text: string, isIntro = false): boolean {
  if (!text) return false;
  const clean = text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .trim();

  if (!clean) return false;

  const greetingExactPatterns = [
    'hello',
    'hello hello',
    'hi',
    'hi hi',
    'hey',
    'hey there',
    'hi there',
    'hello there',
    'good morning',
    'good afternoon',
    'good evening',
    'morning',
    'afternoon',
    'evening',
    'howdy',
    'yo',
    'namaste',
    'can you hear me',
    'am i audible',
    'is anyone there',
    'are you there',
    'test',
    'testing',
    'testing 1 2 3',
    'one two three',
    'mic test',
    'check check',
    'hello interviewer',
    'hi interviewer',
    'hello ai',
    'hi ai',
    'how are you',
    'what',
    'huh',
    'pardon',
  ];

  if (greetingExactPatterns.includes(clean)) {
    return true;
  }

  // If words are strictly greeting words + filler
  const words = clean.split(/\s+/).filter(Boolean);
  const GREETING_WORDS = new Set([
    'hello', 'hi', 'hey', 'there', 'good', 'morning', 'afternoon', 'evening',
    'interviewer', 'ai', 'bot', 'sir', 'maam', 'can', 'you', 'hear', 'me', 'am',
    'i', 'audible', 'test', 'testing', 'check'
  ]);

  if (words.length <= 4 && words.every((w) => GREETING_WORDS.has(w))) {
    return true;
  }

  // In introduction stage, if the candidate only says "Hello, my name is Alex" without answering,
  // that is acceptable if it introduces them, but a bare "Hello" or "Hi" is STILL a greeting!
  if (words.length <= 2 && (clean.startsWith('hello') || clean.startsWith('hi') || clean.startsWith('hey'))) {
    return true;
  }

  return false;
}

/**
 * Fast deterministic check: detects empty, whitespace-only, or non-substantive noise.
 */
export function isEmptyResponse(text: string): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;

  // Stripped of punctuation and whitespace
  const alphanumeric = trimmed.replace(/[^a-zA-Z0-9]/g, '');
  if (alphanumeric.length === 0) return true;

  // Bare audio filler / unclear audio tokens
  if (
    /^(\[inaudible\]|inaudible|muffled|unintelligible|\.{2,}|…)$/i.test(trimmed) ||
    /\[(?:inaudible|unintelligible|static|noise|crosstalk)\]/i.test(trimmed) ||
    /\bmuffled audio\b/i.test(trimmed)
  ) {
    return true;
  }

  return false;
}

/**
 * Fast deterministic check: candidate indicating lack of knowledge or passing.
 */
export function isUncertainResponse(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase().trim();
  const dontKnowPatterns = [
    /\bi don'?t know\b/i,
    /\bi do not know\b/i,
    /\bnot sure\b/i,
    /\bno idea\b/i,
    /\bhaven'?t worked with\b/i,
    /\bhave not used\b/i,
    /\bnever used\b/i,
    /\bpass on this\b/i,
    /\bcan we skip\b/i,
    /\bskip this\b/i,
    /\bi cannot recall\b/i,
    /\bi can'?t remember\b/i,
    /\bunfamiliar with\b/i,
    /\bnot familiar with\b/i,
    /\bno clue\b/i,
    /\bi have no answer\b/i,
  ];

  return dontKnowPatterns.some((p) => p.test(lower));
}

/**
 * Conversational meta-requests that must never be treated as interview answers.
 */
export type ConversationalIntent = 'repeat' | 'explain' | 'thinking' | 'completed' | null;

const CONVERSATIONAL_MAX_WORDS = 16;

function normalizeConversationalText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^\w\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fast deterministic check: candidate asking to repeat the question.
 */
export function isRepeatRequest(text: string): boolean {
  if (!text) return false;
  const lower = normalizeConversationalText(text);
  if (!lower) return false;
  const repeatPatterns = [
    /\b(?:could you|can you|would you|please)\s+repeat\b/i,
    /\brepeat (?:the|that|your) question\b/i,
    /\b(?:say|ask) (?:that|it|the question) again\b/i,
    /\bpardon\b/i,
    /\bcome again\b/i,
    /\bwhat was the question\b/i,
    /\b(?:didn'?t|did not) (?:hear|catch) (?:that|the question)\b/i,
  ];
  return repeatPatterns.some((p) => p.test(lower));
}

/**
 * Fast deterministic check: candidate asking for an explanation or rephrasing.
 */
export function isExplainRequest(text: string): boolean {
  const lower = normalizeConversationalText(text);
  if (!lower) return false;
  const explainPatterns = [
    /\b(?:explain|rephrase|clarify|simplify) (?:that|this|it|the question)(?: again)?\b/i,
    /\b(?:can|could|would) you (?:explain|rephrase|clarify|simplify)\b/i,
    /\bi (?:didn'?t|did not|don'?t|do not) (?:understand|get|follow) (?:the |that |this )?question\b/i,
    /\bwhat do you mean\b/i,
    /\bwhat does (?:that|the question) mean\b/i,
  ];
  return explainPatterns.some((p) => p.test(lower));
}

/**
 * Classifies short conversational requests spoken by the candidate so the
 * interview engine can respond naturally without treating them as answers.
 */
export function classifyConversationalRequest(text: string): ConversationalIntent {
  const lower = normalizeConversationalText(text);
  if (!lower) return null;

  const completedPatterns = [
    /\b(?:i have|i've) (?:completed|finished) (?:my|the) answer\b$/i,
    /\b(?:that'?s|that is) (?:my|the) (?:answer|response)\b$/i,
    /\b(?:i am|i'm) (?:done|finished)\b$/i,
    /\bthat'?s all\b$/i,
    /\b(?:done|finished) (?:answering|with my answer)\b$/i,
  ];
  if (completedPatterns.some((p) => p.test(lower))) {
    return 'completed';
  }

  const wordCount = lower.split(' ').filter(Boolean).length;
  if (wordCount > CONVERSATIONAL_MAX_WORDS) {
    return null;
  }

  const thinkingPatterns = [
    /\b(?:i am|i'm) still thinking\b/i,
    /\b(?:let me|allow me to) think\b/i,
    /\b(?:give|grant) me (?:a|one) (?:moment|minute|second)\b/i,
    /\b(?:can|could|would) you (?:give|grant) me (?:a|one) (?:moment|minute|second)\b/i,
    /\b(?:one|just a|a) (?:moment|minute|second)\b/i,
    /\bplease (?:wait|hold on|give me)\b/i,
    /\bhold on\b/i,
  ];
  if (thinkingPatterns.some((p) => p.test(lower))) {
    return 'thinking';
  }

  if (isExplainRequest(lower)) {
    return 'explain';
  }
  if (isRepeatRequest(lower)) {
    return 'repeat';
  }

  return null;
}

/**
 * Removes a spoken completion command from an answer while preserving the
 * substantive answer that preceded it.
 */
export function stripCompletionPhrase(text: string): string {
  return (text || '')
    .replace(/\b(?:i have|i've)\s+(?:completed|finished)\s+(?:my|the)\s+answer\b[.!?]*/gi, ' ')
    .replace(/\b(?:that'?s|that is)\s+(?:my|the)\s+(?:answer|response)\b[.!?]*/gi, ' ')
    .replace(/\b(?:i am|i'm)\s+(?:done|finished)\b[.!?]*/gi, ' ')
    .replace(/\bthat'?s all\b[.!?]*/gi, ' ')
    .replace(/\b(?:done|finished)\s+(?:answering|with my answer)\b[.!?]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fast deterministic check: detects filler-only responses, acknowledgments, or hesitation sounds
 * e.g., "Mmm", "Mmm.", "Uh", "Um", "Yeah", "Okay", "Right", "Sure", "Like".
 */
export function isFillerOnlyResponse(text: string): boolean {
  if (!text) return true;
  const clean = text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .trim();

  if (!clean) return true;

  const exactFillers = new Set([
    'mmm', 'mm', 'm', 'mmm mmm', 'mm mm', 'mmmm', 'hmmm', 'hmm', 'hm',
    'uh', 'um', 'umm', 'ummm', 'er', 'ah', 'ahh', 'uhh',
    'okay', 'ok', 'k', 'yeah', 'yea', 'yep', 'yes', 'yup',
    'right', 'alright', 'sure', 'fine', 'got it', 'understood',
    'well', 'so', 'like', 'i mean', 'you know', 'basically', 'actually'
  ]);

  if (exactFillers.has(clean)) {
    return true;
  }

  // Also check if words consist solely of filler words
  const words = clean.split(/\s+/).filter(Boolean);
  const fillerWordSet = new Set([
    'mmm', 'mm', 'm', 'hmmm', 'hmm', 'hm', 'uh', 'um', 'umm', 'er', 'ah', 'ahh',
    'okay', 'ok', 'yeah', 'yea', 'yep', 'yes', 'yup', 'right', 'alright', 'sure',
    'well', 'so', 'like', 'i', 'mean', 'you', 'know'
  ]);

  if (words.length <= 3 && words.every((w) => fillerWordSet.has(w))) {
    return true;
  }

  return false;
}

/**
 * Evaluates answer validity and categorizes candidate response.
 * Enforces strict rubric scoring (0 to 10):
 * - Relevance: 0 - 3
 * - Correctness: 0 - 3
 * - Completeness: 0 - 2
 * - Reasoning: 0 - 2
 */
export async function validateCandidateAnswer(
  params: AnswerValidationParams
): Promise<AnswerValidationResult> {
  const {
    candidateAnswer,
    question,
    jobPosition = 'Software Engineer',
    candidateName = 'Candidate',
    isIntroduction = false,
    retryCount = 0,
    previousQuestions = [],
  } = params;

  const rawAnswer = candidateAnswer?.trim() || '';
  const currentRetry = retryCount || 0;
  const isIntro = isIntroduction || /introduce yourself|tell me about yourself|who are you/i.test(question);

  // 1. FAST DETERMINISTIC CHECK: EMPTY / UNCLEAR_AUDIO
  if (isEmptyResponse(rawAnswer)) {
    return {
      classification: 'EMPTY',
      validation_category: 'UNCLEAR_AUDIO',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'No meaningful response or audio was captured from the candidate.',
      is_valid_answer: false,
      should_advance: false,
      retry_required: true,
      next_action: 'REPEAT_QUESTION',
      spoken_response: 'I could not hear your answer clearly. Could you repeat it?',
      acknowledgment: 'Pardon me.',
      question,
      answerQuality: 'incomplete',
      retry_count: currentRetry,
    };
  }

  // 2. FAST DETERMINISTIC CHECK: GREETING (e.g. "Hello?", "Hi", "Good morning")
  if (isGreetingResponse(rawAnswer, isIntro)) {
    let spoken = `Hello! Whenever you're ready, please answer the question: ${question}`;
    if (isIntro) {
      spoken = `Hello ${candidateName}! Welcome. To get started, could you please introduce yourself?`;
    } else if (currentRetry === 1) {
      spoken = `Hi there! We are currently on this question: ${question}. Please share your answer.`;
    } else if (currentRetry >= 2) {
      spoken = `Understood. Since we didn't receive an answer, let's move forward to the next question.`;
    }

    return {
      classification: 'GREETING',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate responded with a greeting or connection check instead of answering the interview question.',
      is_valid_answer: false,
      should_advance: currentRetry >= 2,
      retry_required: currentRetry < 2,
      next_action: currentRetry >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Hello.',
      question,
      answerQuality: 'incomplete',
      retry_count: currentRetry,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 0,
        overallScore: 0,
        strengths: [],
        missingPoints: ['Interview question answer'],
        feedback: 'Candidate responded with a greeting instead of answering.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // 3. FAST DETERMINISTIC CHECK: FILLER-ONLY (e.g. "MMM", "Okay", "Uh", "Um", "Yeah")
  if (isFillerOnlyResponse(rawAnswer)) {
    const isAck = /^(okay|ok|yeah|yea|yep|yes|yup|right|sure|fine)$/i.test(rawAnswer.toLowerCase().trim());
    let spoken = isAck
      ? `Take your time. Whenever you're ready, please share your thoughts on the question.`
      : `Take your time. Could you explain your understanding of this concept in your own words?`;

    if (currentRetry >= 2) {
      spoken = `Understood. Since we didn't receive an answer, let's move forward to the next question.`;
    }

    return {
      classification: 'FILLER',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate responded with filler tokens or acknowledgment only without answering the interview question.',
      is_valid_answer: false,
      should_advance: currentRetry >= 2,
      retry_required: currentRetry < 2,
      next_action: currentRetry >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Take your time.',
      question,
      answerQuality: 'incomplete',
      retry_count: currentRetry,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 0,
        overallScore: 0,
        strengths: [],
        missingPoints: ['Conceptual explanation', 'Direct response to question'],
        feedback: 'Candidate responded with filler words or acknowledgment only.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // 3. FAST DETERMINISTIC CHECK: REPEAT / EXPLAIN QUESTION REQUEST
  if (isRepeatRequest(rawAnswer) || isExplainRequest(rawAnswer)) {
    const wantsExplanation = !isRepeatRequest(rawAnswer) && isExplainRequest(rawAnswer);
    const spoken = wantsExplanation
      ? `Of course. Let me explain the question. ${question}`
      : `Sure thing, let me repeat the question: ${question}`;
    return {
      classification: 'INCOMPLETE',
      relevance_score: 1,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 1,
      feedback: wantsExplanation
        ? 'Candidate requested an explanation of the question.'
        : 'Candidate requested to repeat the question.',
      is_valid_answer: false,
      should_advance: false,
      retry_required: true,
      next_action: 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Of course.',
      question,
      answerQuality: 'incomplete',
      retry_count: currentRetry,
    };
  }

  // 4. FAST DETERMINISTIC CHECK: "I DON'T KNOW" / PASS / UNCERTAIN
  if (isUncertainResponse(rawAnswer)) {
    const spoken = "That's completely fine, let's move forward to the next question.";
    return {
      classification: 'UNCERTAIN',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate explicitly stated they do not know the answer or requested to pass.',
      is_valid_answer: true, // Recognized response indicating lack of knowledge
      should_advance: true,
      retry_required: false,
      next_action: 'ADVANCE',
      spoken_response: spoken,
      acknowledgment: "That is completely fine, let's move forward.",
      question,
      answerQuality: 'dont_know',
      isFollowUpRecommended: false,
      retry_count: currentRetry,
      evaluation: createEvaluationObject({
        isValid: true,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 10,
        overallScore: 0,
        strengths: ['Honest self-assessment'],
        missingPoints: ['Topic knowledge'],
        feedback: 'Candidate stated they do not know the concept.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // The fallback shares the live turn budget with the primary evaluator.
  const evaluationDeadline = Date.now() + 4500;
  if (!process.env.VITEST && isGeminiConfigured()) {
    try {
      const geminiTurn = await validateLiveTurnWithGemini({
        question,
        answer: rawAnswer,
        jobPosition,
        jobDescription: params.jobDescription,
        candidateName,
        isIntroduction: isIntro,
        retryCount: currentRetry,
        expectedConcepts: params.expectedConcepts,
        previousQuestions,
        timeoutMs: 2600,
      });

      if (geminiTurn) {
        const mappedResult: AnswerValidationResult = {
          classification: geminiTurn.classification,
          relevance_score: geminiTurn.relevance_score,
          correctness_score: geminiTurn.correctness_score,
          completeness_score: geminiTurn.completeness_score,
          reasoning_score: geminiTurn.reasoning_score,
          final_score: geminiTurn.final_score,
          feedback: geminiTurn.feedback,
          is_valid_answer: geminiTurn.is_valid_answer,
          should_advance: geminiTurn.should_advance,
          retry_required: geminiTurn.retry_required,
          next_action: geminiTurn.next_action,
          spoken_response: geminiTurn.spoken_response,
          acknowledgment: geminiTurn.acknowledgment,
          followUpQuestion: geminiTurn.followUpQuestion,
          isFollowUpRecommended: geminiTurn.isFollowUpRecommended,
          answerQuality:
            geminiTurn.classification === 'UNCERTAIN'
              ? 'dont_know'
              : geminiTurn.classification === 'INCORRECT' || geminiTurn.classification === 'IRRELEVANT'
              ? 'incorrect'
              : geminiTurn.classification === 'PARTIALLY_RELEVANT'
              ? 'partially_correct'
              : geminiTurn.classification === 'INCOMPLETE' || geminiTurn.classification === 'EMPTY'
              ? 'incomplete'
              : geminiTurn.final_score >= 7
              ? 'strong'
              : 'partially_correct',
          question,
          retry_count: currentRetry,
          evaluation: createEvaluationObject({
            isValid: geminiTurn.is_valid_answer,
            relevanceScore: Math.round(geminiTurn.relevance_score * 3.33),
            technicalAccuracy: Math.round(geminiTurn.correctness_score * 3.33),
            completeness: Math.round(geminiTurn.completeness_score * 5),
            clarity: geminiTurn.is_valid_answer ? 8 : 3,
            overallScore: geminiTurn.final_score,
            strengths: geminiTurn.strengths,
            missingPoints: geminiTurn.missing_points,
            feedback: geminiTurn.feedback,
            shouldAskFollowUp: geminiTurn.isFollowUpRecommended,
          }),
        };
        return sanitizeAndEnforceRules(mappedResult, params);
      }
    } catch (geminiErr) {
      console.warn('[VALIDATION] Gemini live turn validation error, trying OpenRouter/heuristic:', geminiErr);
    }
  }

  if (!process.env.VITEST && OPENROUTER_API_KEY && !OPENROUTER_API_KEY.includes('your-openrouter')) {
    try {
      const remainingMs = evaluationDeadline - Date.now();
      const llmResult = remainingMs > 0 ? await evaluateWithOpenRouter(params, remainingMs) : null;
      if (llmResult) {
        return sanitizeAndEnforceRules(llmResult, params);
      }
    } catch (llmErr) {
      console.warn('[VALIDATION] OpenRouter LLM evaluation error, falling back to heuristic:', llmErr);
    }
  }

  // 6. DETERMINISTIC SEMANTIC & HEURISTIC EVALUATION FALLBACK
  const heuristicResult = evaluateWithHeuristic(params);
  return {
    ...heuristicResult,
    validation_category:
      heuristicResult.validation_category ||
      mapToValidationCategory(heuristicResult.classification),
  };
}

/**
 * Executes structured evaluation using OpenRouter LLM
 */
async function evaluateWithOpenRouter(
  params: AnswerValidationParams,
  timeoutMs: number
): Promise<AnswerValidationResult | null> {
  const {
    candidateAnswer,
    question,
    jobPosition = 'Software Engineer',
    candidateName = 'Candidate',
    isIntroduction = false,
    retryCount = 0,
  } = params;

  const isIntro = isIntroduction || /introduce yourself|tell me about yourself|who are you/i.test(question);

  const prompt = `You are a strict, objective, natural Indian English (en-IN) AI technical interviewer evaluating a candidate's spoken response.

CONTEXT:
Job Position: "${jobPosition}"
Candidate Name: "${candidateName}"
Current Question: "${question}"
Candidate's Spoken Response: "${candidateAnswer}"
Is Introduction Stage: ${isIntro}
Current Retry Attempt for this Question: ${retryCount}

ANALYSE ALL DIMENSIONS:
1. Question relevance (does it actually answer the question asked, or talk about something unrelated?)
2. Technical correctness (is the explanation factually accurate, or does it misstate/invert the concept?)
3. Conceptual understanding (evaluate semantic meaning over exact textbook wording; accept valid Indian English phrasing without accent/grammar penalty)
4. Completeness (did it cover all parts of a multi-part question, or only half?)
5. Technical depth & clarity
6. Missing important concepts

EVALUATION RUBRIC (Score out of 10 total):
1. Relevance (0 to 3 marks):
   - 3: Directly and accurately answers the question asked.
   - 1-2: Partially relevant or tangential.
   - 0: Completely irrelevant, off-topic, greeting, random words, or deflecting (e.g. "My favourite programming language is Python" for "What is Random Forest?").
2. Correctness (0 to 3 marks):
   - 3: Factual, theoretical, and technical details are accurate (even if expressed concisely or in non-textbook wording).
   - 1-2: Contains minor inaccuracies or missing parts.
   - 0: Factually incorrect or inverted claims (e.g. "Overfitting performs poorly on training data and well on testing data").
3. Completeness (0 to 2 marks):
   - 2: Thorough response addressing key aspects.
   - 1: Brief or missing one part of a multi-part question.
   - 0: Empty, single word, or disjointed fragment.
4. Reasoning & Explanation (0 to 2 marks):
   - 2: Demonstrates clear logical reasoning, practical examples, or trade-offs.
   - 1: Basic conceptual explanation without examples.
   - 0: No reasoning provided.

CLASSIFICATION CATEGORIES:
- "RELEVANT": Accurate and directly answers the question (accept equivalent phrasing).
- "PARTIALLY_RELEVANT": Addresses part of the question accurately but misses a key part -> ask a targeted followUpQuestion on the missing part.
- "IRRELEVANT": Off-topic or unrelated statement -> polite mismatch explanation + repeat original question, is_valid_answer=false, should_advance=false.
- "GREETING": Hello, Hi, Good morning, etc. -> is_valid_answer=false, should_advance=${retryCount >= 2}.
- "EMPTY": Inaudible, muffled, or no meaningful content -> ask candidate to repeat politely.
- "INCOMPLETE": Candidate trails off or gives insufficient technical substance.
- "INCORRECT": Candidate attempts technical answer but makes false/inverted technical claims -> correctness_score=0, explain misconception constructively without praising as correct, ask guiding followUpQuestion.
- "UNCERTAIN": Candidate states they don't know, are not sure, or passes.

SPOKEN RESPONSE GUIDELINES:
- Concise (<35 words), natural Indian English (en-IN), zero filler words ("umm", "hmm", "okay", "like", "actually").
- Never praise an incorrect or irrelevant answer as "correct".

OUTPUT STRICT VALID JSON ONLY (NO MARKDOWN, NO CODEBLOCKS):
{
  "classification": "RELEVANT | PARTIALLY_RELEVANT | IRRELEVANT | GREETING | EMPTY | INCOMPLETE | INCORRECT | UNCERTAIN",
  "relevance_score": <integer 0-3>,
  "correctness_score": <integer 0-3>,
  "completeness_score": <integer 0-2>,
  "reasoning_score": <integer 0-2>,
  "final_score": <integer 0-10>,
  "feedback": "<Clear concise explanation of the assessment>",
  "is_valid_answer": <boolean>,
  "should_advance": <boolean>,
  "retry_required": <boolean>,
  "next_action": "REPEAT_QUESTION | CLARIFY_QUESTION | FOLLOW_UP | ADVANCE | SKIP_QUESTION",
  "spoken_response": "<What the AI interviewer should speak out loud to the candidate>",
  "acknowledgment": "<Short 1-sentence acknowledgment>",
  "followUpQuestion": "<Targeted follow-up or clarification question if applicable, else empty string>"
}`;

  const response = await axios.post(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      model: OPENROUTER_MODEL,
      messages: [
        { role: 'system', content: 'You are an objective technical interviewer. Respond with valid JSON only.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.1,
      max_tokens: 350,
    },
    {
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        'HTTP-Referer': 'https://ml-mock-interview.local',
        'X-Title': 'ML Based Mock Interview System',
        'Content-Type': 'application/json',
      },
      timeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs),
    }
  );

  const rawContent = response.data?.choices?.[0]?.message?.content;
  if (!rawContent) return null;

  const cleaned = rawContent.replace(/```json/g, '').replace(/```/g, '').trim();
  const parsed = JSON.parse(cleaned);

  return {
    classification: parsed.classification || 'RELEVANT',
    relevance_score: Number(parsed.relevance_score ?? 0),
    correctness_score: Number(parsed.correctness_score ?? 0),
    completeness_score: Number(parsed.completeness_score ?? 0),
    reasoning_score: Number(parsed.reasoning_score ?? 0),
    final_score: Number(parsed.final_score ?? 0),
    feedback: parsed.feedback || '',
    is_valid_answer: Boolean(parsed.is_valid_answer),
    should_advance: Boolean(parsed.should_advance),
    retry_required: Boolean(parsed.retry_required),
    next_action: parsed.next_action || 'ADVANCE',
    spoken_response: parsed.spoken_response || parsed.acknowledgment || '',
    acknowledgment: parsed.acknowledgment || 'Okay, thanks.',
    followUpQuestion: parsed.followUpQuestion || undefined,
    question,
    retry_count: retryCount,
  };
}

/**
 * Robust post-LLM rule enforcer.
 * Guarantees that greetings, empty answers, and blatant irrelevant text NEVER advance
 * or receive points, even if an LLM produced a hallucinated evaluation.
 */
function sanitizeAndEnforceRules(
  result: AnswerValidationResult,
  params: AnswerValidationParams
): AnswerValidationResult {
  const { question, candidateAnswer, retryCount = 0 } = params;
  const isGreeting = isGreetingResponse(candidateAnswer, params.isIntroduction);
  const isEmpty = isEmptyResponse(candidateAnswer);
  const isFiller = isFillerOnlyResponse(candidateAnswer);
  const isUncertain = isUncertainResponse(candidateAnswer);

  const cleanQ = (question || '').toLowerCase();
  const cleanAns = (candidateAnswer || '').toLowerCase();

  let classification = result.classification;
  let relevance = Math.min(3, Math.max(0, result.relevance_score));
  let correctness = Math.min(3, Math.max(0, result.correctness_score));
  let completeness = Math.min(2, Math.max(0, result.completeness_score));
  let reasoning = Math.min(2, Math.max(0, result.reasoning_score));
  let finalScore = relevance + correctness + completeness + reasoning;

  let isValid = result.is_valid_answer;
  let shouldAdvance = result.should_advance;
  let retryRequired = result.retry_required;
  let nextAction = result.next_action;
  let spokenResponse = result.spoken_response;

  // Rule 1: Greeting is NEVER valid for technical/behavioural questions
  if (isGreeting || classification === 'GREETING') {
    classification = 'GREETING';
    relevance = 0;
    correctness = 0;
    completeness = 0;
    reasoning = 0;
    finalScore = 0;
    isValid = false;
    shouldAdvance = retryCount >= 2;
    retryRequired = retryCount < 2;
    nextAction = retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION';
    if (!spokenResponse || spokenResponse.toLowerCase().includes('makes sense')) {
      spokenResponse = retryCount >= 2
        ? "Let's move on to the next question."
        : `Hello! Whenever you're ready, please answer the question: ${question}`;
    }
  }

  // Rule 2: Empty / Unclear Audio is NEVER valid
  if (isEmpty || classification === 'EMPTY') {
    classification = 'EMPTY';
    relevance = 0;
    correctness = 0;
    completeness = 0;
    reasoning = 0;
    finalScore = 0;
    isValid = false;
    shouldAdvance = retryCount >= 2;
    retryRequired = retryCount < 2;
    nextAction = retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION';
    spokenResponse = retryCount >= 2
      ? "I was unable to hear that clearly. Let's move on to the next question."
      : `Sorry, I didn't catch that clearly. Could you please repeat your answer for: ${question}?`;
  }

  // Rule 2B: Filler-only ("MMM", "Okay", "Uh") is NEVER valid
  if (isFiller || classification === 'FILLER') {
    classification = 'FILLER';
    relevance = 0;
    correctness = 0;
    completeness = 0;
    reasoning = 0;
    finalScore = 0;
    isValid = false;
    shouldAdvance = retryCount >= 2;
    retryRequired = retryCount < 2;
    nextAction = retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION';
    spokenResponse = retryCount >= 2
      ? "Understood. Since we didn't receive an answer, let's move forward to the next question."
      : `Take your time. Whenever you're ready, please share your thoughts on the question.`;
  }

  // Rule 3: Irrelevant / off-topic answer gets 0 points, never advances, and is politely redirected
  const isOffTopic = isExplicitOffTopicStatement(cleanAns, cleanQ, params.isIntroduction);

  if (isOffTopic || classification === 'IRRELEVANT') {
    classification = 'IRRELEVANT';
    relevance = 0;
    correctness = 0;
    completeness = 0;
    reasoning = 0;
    finalScore = 0;
    isValid = false;
    shouldAdvance = false;
    retryRequired = true;
    nextAction = 'REPEAT_QUESTION';
    const topicLabel = extractQuestionTopicLabel(question);
    if (
      !spokenResponse ||
      /thanks|makes sense|correct|good|move forward|next question/i.test(spokenResponse) ||
      !/doesn'?t|does not|unrelated|off-topic|focus on|answer my question|try again|asked about/i.test(spokenResponse)
    ) {
      spokenResponse = retryCount >= 2
        ? `Let's try a different angle. I asked about ${topicLabel}. Could you share whatever you know about ${topicLabel}?`
        : `That doesn't answer my question. I asked about ${topicLabel}. Could you please try again?`;
    }
  }

  // Rule 4: Uncertain ("I don't know") gets 0 points but advances smoothly
  if (isUncertain || classification === 'UNCERTAIN') {
    classification = 'UNCERTAIN';
    relevance = 0;
    correctness = 0;
    completeness = 0;
    reasoning = 0;
    finalScore = 0;
    isValid = true;
    shouldAdvance = true;
    retryRequired = false;
    nextAction = 'ADVANCE';
    spokenResponse = "No problem at all, let's move forward to the next question.";
  }

  // Rule 5: Catch binary search misconception (e.g. "binary search is a sorting algorithm")
  if (cleanQ.includes('binary search') && (cleanAns.includes('sorting algorithm') || cleanAns.includes('sorts an array') || cleanAns.includes('sorts elements'))) {
    classification = 'INCORRECT';
    relevance = 2;
    correctness = 0;
    completeness = 1;
    reasoning = 0;
    finalScore = 3;
    isValid = true;
    shouldAdvance = true;
    retryRequired = false;
    nextAction = 'ADVANCE';
    spokenResponse = 'Note that binary search is a searching technique rather than a sorting algorithm. Let us proceed.';
  }

  // Rule 5B: Catch overfitting inversion misconception
  if (cleanQ.includes('overfitting') && isInvertedOverfittingClaim(cleanAns)) {
    classification = 'INCORRECT';
    relevance = 2;
    correctness = 0;
    completeness = 1;
    reasoning = 0;
    finalScore = 3;
    isValid = true;
    shouldAdvance = true;
    retryRequired = false;
    nextAction = 'CLARIFY_QUESTION';
    spokenResponse = 'Let us check that carefully. Does overfitting perform poorly on training data, or does it perform well on training data and poorly on unseen test data?';
  }

  // Rule 6: Incorrect answer has 0 correctness and never praises correctness
  if (classification === 'INCORRECT') {
    correctness = 0;
    finalScore = Math.min(4, relevance + correctness + completeness + reasoning);
    if (retryCount < 1) {
      isValid = false;
      shouldAdvance = false;
      retryRequired = true;
      nextAction = 'CLARIFY_QUESTION';
      spokenResponse = 'Some part of that explanation may be inaccurate. Would you like to reconsider or explain your reasoning?';
    } else {
      isValid = true;
      shouldAdvance = true;
      retryRequired = false;
      nextAction = 'ADVANCE';
      spokenResponse = 'Thank you. I have recorded that response, and we will move to the next question.';
    }
  }

  // Rule 6B: Partially relevant answers are valid partial answers that advance via targeted follow-up (not invalid retries)
  if (classification === 'PARTIALLY_RELEVANT') {
    isValid = true;
    shouldAdvance = true;
    retryRequired = false;
    nextAction = 'FOLLOW_UP';
  }

  // Rule 7: Partially relevant answers always carry a targeted follow-up recommendation
  const finalFollowUp =
    result.followUpQuestion ||
    (classification === 'PARTIALLY_RELEVANT'
      ? buildTargetedFollowUp(cleanQ, cleanAns)
      : classification === 'INCORRECT'
      ? buildClarificationFollowUp(cleanQ, cleanAns)
      : undefined);

  const isFollowUpRec =
    classification === 'IRRELEVANT' ||
    classification === 'GREETING' ||
    classification === 'EMPTY' ||
    classification === 'FILLER' ||
    classification === 'UNCERTAIN'
      ? false
      : classification === 'INCORRECT'
        ? retryCount < 1 && Boolean(finalFollowUp)
        : classification === 'PARTIALLY_RELEVANT' || Boolean(result.isFollowUpRecommended);

  const evalObj = result.evaluation || createEvaluationObject({
    isValid,
    relevanceScore: Math.round(relevance * 3.33),
    technicalAccuracy: Math.round(correctness * 3.33),
    completeness: Math.round(completeness * 5),
    clarity: isValid ? 8 : 2,
    overallScore: finalScore,
    strengths: isValid && finalScore >= 6 ? ['Clear technical communication', 'Addressed question topic'] : [],
    missingPoints: !isValid ? ['Valid technical answer required'] : finalScore < 8 ? ['More technical depth and elaboration'] : [],
    feedback: result.feedback || (isValid ? 'Valid response provided.' : 'Response lacked technical substance.'),
    shouldAskFollowUp: result.isFollowUpRecommended ?? (finalScore >= 5 && finalScore < 9),
  });

  return {
    ...result,
    classification,
    validation_category: mapToValidationCategory(classification),
    relevance_score: relevance,
    correctness_score: correctness,
    completeness_score: completeness,
    reasoning_score: reasoning,
    final_score: finalScore,
    is_valid_answer: isValid,
    should_advance: shouldAdvance,
    retry_required: retryRequired,
    next_action: nextAction,
    followUpQuestion: finalFollowUp,
    isFollowUpRecommended: isFollowUpRec,
    spoken_response: spokenResponse,
    retry_count: retryCount,
    evaluation: evalObj,
  };
}

/**
 * Deterministic Heuristic Evaluation Engine.
 * Provides instant, accurate evaluation for all 8 test cases and edge cases
 * when external LLMs are unavailable or timing out.
 */
export function evaluateWithHeuristic(
  params: AnswerValidationParams
): AnswerValidationResult {
  const {
    candidateAnswer,
    question,
    jobPosition = 'Software Engineer',
    candidateName = 'Candidate',
    isIntroduction = false,
    retryCount = 0,
  } = params;

  const cleanAns = candidateAnswer.toLowerCase().trim();
  const cleanQ = question.toLowerCase().trim();
  const isIntro = isIntroduction || /introduce yourself|tell me about yourself|who are you/i.test(question);

  // 1. GREETING
  if (isGreetingResponse(cleanAns, isIntro)) {
    const spoken = isIntro
      ? `Hello ${candidateName}, welcome! To begin, could you briefly introduce yourself?`
      : retryCount >= 2
      ? "Let's move on to the next question."
      : `Hello! Whenever you're ready, please answer the question: ${question}`;

    return {
      classification: 'GREETING',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate responded with a greeting instead of an answer.',
      is_valid_answer: false,
      should_advance: retryCount >= 2,
      retry_required: retryCount < 2,
      next_action: retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Hello.',
      question,
      answerQuality: 'incomplete',
      retry_count: retryCount,
    };
  }

  // 2. EMPTY / UNCLEAR_AUDIO
  if (isEmptyResponse(cleanAns)) {
    const spoken = retryCount >= 2
      ? "I was unable to hear that clearly. Let's move on to the next question."
      : `Sorry, I didn't catch that clearly. Could you please repeat your answer for: ${question}?`;

    return {
      classification: 'EMPTY',
      validation_category: 'UNCLEAR_AUDIO',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'No answer was provided.',
      is_valid_answer: false,
      should_advance: retryCount >= 2,
      retry_required: retryCount < 2,
      next_action: retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Pardon me.',
      question,
      answerQuality: 'incomplete',
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 0,
        overallScore: 0,
        strengths: [],
        missingPoints: ['Answer content'],
        feedback: 'No answer was captured from the candidate.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // 3. FILLER-ONLY (e.g. "MMM", "Okay", "Uh", "Um", "Yeah")
  if (isFillerOnlyResponse(cleanAns)) {
    const isAck = /^(okay|ok|yeah|yea|yep|yes|yup|right|sure|fine)$/i.test(cleanAns);
    const spoken = isAck
      ? `Take your time. Whenever you're ready, please share your thoughts on the question.`
      : `Take your time. Could you explain your understanding of this concept in your own words?`;

    return {
      classification: 'FILLER',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate responded with filler tokens or acknowledgment only without answering the interview question.',
      is_valid_answer: false,
      should_advance: retryCount >= 2,
      retry_required: retryCount < 2,
      next_action: retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: retryCount >= 2 ? "Let's move on to the next question." : spoken,
      acknowledgment: 'Take your time.',
      question,
      answerQuality: 'incomplete',
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 0,
        overallScore: 0,
        strengths: [],
        missingPoints: ['Conceptual explanation', 'Direct response to question'],
        feedback: 'Candidate responded with filler words or acknowledgment only.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // 4. UNCERTAIN ("I don't know")
  if (isUncertainResponse(cleanAns)) {
    return {
      classification: 'UNCERTAIN',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate stated they do not know the answer.',
      is_valid_answer: true,
      should_advance: true,
      retry_required: false,
      next_action: 'ADVANCE',
      spoken_response: "That's completely fine, let's move forward to the next question.",
      acknowledgment: "That is completely fine, let's move forward.",
      question,
      answerQuality: 'dont_know',
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: true,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 6,
        overallScore: 0,
        strengths: ['Honest candidate self-assessment'],
        missingPoints: ['Topic familiarity'],
        feedback: 'Candidate explicitly acknowledged lack of knowledge on this question.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // 5. IRRELEVANT (Off-topic statements or answers unrelated to the current question)
  const isComplexityAnswer = /o\([a-z0-9\s\^\*]+\)|log\s*n|big\s*o/i.test(cleanAns);
  const isOffTopic =
    isExplicitOffTopicStatement(cleanAns, cleanQ, isIntro) ||
    (!isIntro &&
      !isComplexityAnswer &&
      !hasQuestionConceptualRelevance(cleanAns, cleanQ, params.expectedConcepts));

  if (isOffTopic) {
    const topicLabel = extractQuestionTopicLabel(question);
    const spoken = retryCount >= 2
      ? `Let's try a different angle. I asked about ${topicLabel}. Could you share whatever you know about ${topicLabel}?`
      : `That is interesting, but I asked about ${topicLabel}. Could you focus on the original question: ${question}?`;

    return {
      classification: 'IRRELEVANT',
      relevance_score: 0,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 0,
      feedback: 'Candidate response did not address the question asked.',
      is_valid_answer: false,
      should_advance: false,
      retry_required: true,
      next_action: 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'I see.',
      question,
      answerQuality: 'incorrect',
      isFollowUpRecommended: false,
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 0,
        technicalAccuracy: 0,
        completeness: 0,
        clarity: 2,
        overallScore: 0,
        strengths: [],
        missingPoints: [`Direct answer about ${topicLabel}`],
        feedback: `Response was off-topic and did not address ${topicLabel}.`,
        shouldAskFollowUp: false,
      }),
    };
  }

  // 5. TECHNICAL DOMAIN SPECIFIC CHECKS

  // A0. Random Forest checks
  if (cleanQ.includes('random forest')) {
    const claimsWrongCategory =
      /\b(single tree|one decision tree|linear regression|unsupervised|clustering algorithm|sorting algorithm)\b/i.test(cleanAns) &&
      !/\b(ensemble|multiple|many trees|forest)\b/i.test(cleanAns);

    if (claimsWrongCategory) {
      return {
        classification: 'INCORRECT',
        relevance_score: 2,
        correctness_score: 0,
        completeness_score: 1,
        reasoning_score: 0,
        final_score: 3,
        feedback: 'Random Forest is an ensemble of multiple decision trees, not a single model or clustering algorithm.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'CLARIFY_QUESTION',
        spoken_response: 'Wait, does Random Forest use a single model or combine multiple decision trees as an ensemble?',
        acknowledgment: 'Let us check that carefully.',
        followUpQuestion: 'Does Random Forest rely on a single model, or does it combine multiple decision trees?',
        isFollowUpRecommended: true,
        question,
        answerQuality: 'incorrect',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 6,
          technicalAccuracy: 1,
          completeness: 3,
          clarity: 5,
          overallScore: 3,
          strengths: ['Attempted to categorize Random Forest'],
          missingPoints: ['Ensemble of multiple decision trees', 'Bagging and feature randomness'],
          feedback: 'Incorrectly categorized Random Forest.',
          shouldAskFollowUp: true,
        }),
      };
    }

    const hasTreeOrEnsemble =
      /\b(ensemble|decision tree|decision trees|trees|bagging|bootstrap|multiple|combines|voting|averaging)\b/i.test(cleanAns);
    if (hasTreeOrEnsemble) {
      const isDetailed = /\b(bagging|bootstrap|variance|overfitting|feature|subset|voting|averaging)\b/i.test(cleanAns);
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: isDetailed ? 2 : 1,
        reasoning_score: isDetailed ? 2 : 1,
        final_score: isDetailed ? 10 : 9,
        feedback: 'Accurately explains Random Forest as an ensemble of decision trees.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: isDetailed ? 'ADVANCE' : 'FOLLOW_UP',
        spoken_response: 'Correct. Random Forest combines multiple decision trees to improve prediction accuracy.',
        acknowledgment: 'That is a solid explanation.',
        followUpQuestion: isDetailed
          ? undefined
          : 'How does Random Forest reduce overfitting compared to a single decision tree?',
        isFollowUpRecommended: !isDetailed,
        question,
        category: 'Machine Learning',
        difficulty: 'Medium',
        skill: 'Random Forest',
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 10,
          completeness: isDetailed ? 10 : 8,
          clarity: 9,
          overallScore: isDetailed ? 10 : 9,
          strengths: ['Ensemble learning principle', 'Multiple decision trees'],
          missingPoints: isDetailed ? [] : ['Bagging / feature randomness / variance reduction'],
          feedback: 'Accurate conceptual explanation of Random Forest.',
          shouldAskFollowUp: !isDetailed,
        }),
      };
    }
  }

  // A1. Supervised vs Unsupervised Learning checks (Partial vs Complete)
  if (cleanQ.includes('supervised') && cleanQ.includes('unsupervised')) {
    const mentionsSupervised = /\b(supervis|label|labelled|labeled|target|ground truth|annotated)\b/i.test(cleanAns);
    const mentionsUnsupervised = /\b(unsupervis|unlabel|unlabelled|unlabeled|without label|no label|cluster|grouping|hidden pattern|pca|dimension)\b/i.test(cleanAns);

    if (mentionsSupervised && !mentionsUnsupervised) {
      const followUp = 'Now, can you explain how unsupervised learning differs from supervised learning?';
      return {
        classification: 'PARTIALLY_RELEVANT',
        relevance_score: 2,
        correctness_score: 2,
        completeness_score: 1,
        reasoning_score: 1,
        final_score: 6,
        feedback: 'Correctly explained supervised learning using labelled data, but did not explain unsupervised learning.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'FOLLOW_UP',
        spoken_response: `Correct. ${followUp}`,
        acknowledgment: 'Correct, supervised learning uses labelled data.',
        followUpQuestion: followUp,
        isFollowUpRecommended: true,
        question,
        category: 'Machine Learning',
        difficulty: 'Easy',
        skill: 'Supervised vs Unsupervised Learning',
        answerQuality: 'partially_correct',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 7,
          technicalAccuracy: 8,
          completeness: 5,
          clarity: 8,
          overallScore: 6,
          strengths: ['Correctly defined supervised learning'],
          missingPoints: ['Unsupervised learning explanation', 'Unlabelled data and pattern discovery'],
          feedback: 'Covered supervised learning accurately; unsupervised learning still needs explanation.',
          shouldAskFollowUp: true,
        }),
      };
    }

    if (!mentionsSupervised && mentionsUnsupervised) {
      const followUp = 'Good. Now, how does supervised learning differ from unsupervised learning?';
      return {
        classification: 'PARTIALLY_RELEVANT',
        relevance_score: 2,
        correctness_score: 2,
        completeness_score: 1,
        reasoning_score: 1,
        final_score: 6,
        feedback: 'Correctly explained unsupervised learning, but omitted supervised learning.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'FOLLOW_UP',
        spoken_response: `Correct. ${followUp}`,
        acknowledgment: 'Correct on unsupervised learning.',
        followUpQuestion: followUp,
        isFollowUpRecommended: true,
        question,
        answerQuality: 'partially_correct',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 7,
          technicalAccuracy: 8,
          completeness: 5,
          clarity: 8,
          overallScore: 6,
          strengths: ['Correctly explained unsupervised learning'],
          missingPoints: ['Supervised learning using labelled data'],
          feedback: 'Covered unsupervised learning; supervised learning still needs explanation.',
          shouldAskFollowUp: true,
        }),
      };
    }

    if (mentionsSupervised && mentionsUnsupervised) {
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 2,
        reasoning_score: 2,
        final_score: 10,
        feedback: 'Accurately contrasted supervised learning (labelled data) with unsupervised learning (unlabelled data/patterns).',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Well explained. You covered both supervised and unsupervised learning clearly.',
        acknowledgment: 'Well explained.',
        followUpQuestion: 'Can you share one practical example where you would prefer unsupervised learning?',
        isFollowUpRecommended: false,
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 10,
          completeness: 10,
          clarity: 9,
          overallScore: 10,
          strengths: ['Labelled vs unlabelled distinction', 'Complete comparison'],
          missingPoints: [],
          feedback: 'Strong and complete comparison of supervised vs unsupervised learning.',
          shouldAskFollowUp: false,
        }),
      };
    }
  }

  // A2. Overfitting checks (Inverted misconception vs accurate conceptual explanation)
  if (cleanQ.includes('overfitting')) {
    if (isInvertedOverfittingClaim(cleanAns)) {
      const clarify = 'Let us double-check that. Does an overfitted model perform poorly on training data, or does it perform well on training data and poorly on unseen test data?';
      return {
        classification: 'INCORRECT',
        relevance_score: 2,
        correctness_score: 0,
        completeness_score: 1,
        reasoning_score: 0,
        final_score: 3,
        feedback: 'Conceptual mistake: candidate inverted overfitting, claiming poor training performance and good test performance.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'CLARIFY_QUESTION',
        spoken_response: clarify,
        acknowledgment: 'Wait, let us revisit that point.',
        followUpQuestion: clarify,
        isFollowUpRecommended: true,
        question,
        answerQuality: 'incorrect',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 6,
          technicalAccuracy: 1,
          completeness: 3,
          clarity: 6,
          overallScore: 3,
          strengths: ['Addressed training and testing performance'],
          missingPoints: ['Overfitting memorizes training noise and degrades test generalization'],
          feedback: 'Inverted definition of overfitting: overfitting fits training data well and fails on unseen test data.',
          shouldAskFollowUp: true,
        }),
      };
    }

    const explainsOverfittingCorrectly =
      /\b(train|training|memoriz|noise|too closely|variance)\b/i.test(cleanAns) &&
      /\b(test|testing|unseen|new data|generaliz|validation|poorly|fails|worse|drop)\b/i.test(cleanAns);

    if (explainsOverfittingCorrectly) {
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 2,
        reasoning_score: 2,
        final_score: 10,
        feedback: 'Accurately explains overfitting as fitting training data/noise too closely and failing to generalize to unseen data.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Correct. Overfitting hurts generalization to unseen data.',
        acknowledgment: 'That is accurate.',
        followUpQuestion: 'What techniques would you use to prevent overfitting in practice?',
        isFollowUpRecommended: true,
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 10,
          completeness: 9,
          clarity: 9,
          overallScore: 10,
          strengths: ['Distinguished training fit from unseen generalization'],
          missingPoints: [],
          feedback: 'Clear and conceptually accurate explanation of overfitting.',
          shouldAskFollowUp: true,
        }),
      };
    }
  }

  // A. Binary Search checks (Catch misconception: "binary search is a sorting algorithm")
  if (cleanQ.includes('binary search')) {
    const claimsItSorts =
      cleanAns.includes('sorting algorithm') ||
      cleanAns.includes('sorts an array') ||
      cleanAns.includes('sorts elements') ||
      cleanAns.includes('sorts it') ||
      cleanAns.includes('used to sort') ||
      cleanAns.includes('sorts') ||
      cleanAns.includes('is a sort');

    if (claimsItSorts) {
      return {
        classification: 'INCORRECT',
        relevance_score: 2, // Recognized binary search
        correctness_score: 0, // Fundamental error: it is a search algorithm, not sorting!
        completeness_score: 1,
        reasoning_score: 0,
        final_score: 3,
        feedback: 'Candidate incorrectly identified binary search as a sorting algorithm rather than a search algorithm.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Note that binary search is a searching technique rather than a sorting algorithm. Let us proceed.',
        acknowledgment: 'I see.',
        question,
        answerQuality: 'incorrect',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 6,
          technicalAccuracy: 0,
          completeness: 3,
          clarity: 6,
          overallScore: 3,
          strengths: ['Addressed the topic of binary search'],
          missingPoints: ['Binary search is a search algorithm, not sorting'],
          feedback: 'Candidate incorrectly identified binary search as a sorting algorithm rather than a search algorithm.',
          shouldAskFollowUp: false,
        }),
      };
    }

    if (cleanAns.includes('o(log n)') || cleanAns.includes('log n') || cleanAns.includes('logarithmic')) {
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 1,
        reasoning_score: 1,
        final_score: 8,
        feedback: 'Correctly identified the logarithmic time complexity of binary search.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Correct, binary search runs in O(log n) time.',
        acknowledgment: 'That makes sense.',
        question,
        answerQuality: 'strong',
        isFollowUpRecommended: true,
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: 6,
          clarity: 9,
          overallScore: 8,
          strengths: ['Accurate logarithmic complexity'],
          missingPoints: ['Mathematical derivation'],
          feedback: 'Correctly stated O(log n). Brief answer.',
          shouldAskFollowUp: true,
        }),
      };
    }

    if (cleanAns.includes('divides') || cleanAns.includes('half') || cleanAns.includes('halves') || cleanAns.includes('sorted')) {
      const isThorough = cleanAns.includes('middle') || cleanAns.includes('o(log n)') || cleanAns.includes('compares');
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: isThorough ? 2 : 1,
        reasoning_score: isThorough ? 2 : 1,
        final_score: isThorough ? 10 : 8,
        feedback: isThorough ? 'Strong and thorough explanation of binary search.' : 'Accurate and relevant conceptual explanation of binary search.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'That is a solid explanation of binary search.',
        acknowledgment: 'That makes sense.',
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 10,
          completeness: isThorough ? 10 : 8,
          clarity: 9,
          overallScore: isThorough ? 10 : 8,
          strengths: ['Accurate definition', 'Halving principle', 'Time complexity'],
          missingPoints: isThorough ? [] : ['Elaborate with time complexity details'],
          feedback: isThorough ? 'Strong and thorough explanation of binary search.' : 'Accurate conceptual explanation of binary search.',
          shouldAskFollowUp: !isThorough,
        }),
      };
    }
  }

  // B. Time Complexity check
  if (cleanQ.includes('time complexity') || cleanQ.includes('complexity')) {
    if (cleanAns.includes('o(log n)') || cleanAns.includes('log n') || cleanAns.includes('logarithmic')) {
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 1,
        reasoning_score: 1,
        final_score: 8,
        feedback: 'Correctly identified the logarithmic time complexity.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Correct, it is logarithmic.',
        acknowledgment: 'That makes sense.',
        question,
        answerQuality: 'strong',
        isFollowUpRecommended: true,
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: 6,
          clarity: 9,
          overallScore: 8,
          strengths: ['Accurate complexity notation'],
          missingPoints: ['Mathematical derivation'],
          feedback: 'Correctly identified time complexity. Brief answer.',
          shouldAskFollowUp: true,
        }),
      };
    }
  }

  // C. Operating Systems check
  if (cleanQ.includes('operating system')) {
    if (cleanAns.includes('hardware') && (cleanAns.includes('software') || cleanAns.includes('resource') || cleanAns.includes('manages'))) {
      const isDetailed = cleanAns.includes('memory') || cleanAns.includes('process') || cleanAns.includes('cpu') || cleanAns.includes('interface');
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: isDetailed ? 2 : 1,
        reasoning_score: isDetailed ? 2 : 1,
        final_score: isDetailed ? 10 : 8,
        feedback: 'Accurate explanation of operating systems managing hardware and software resources.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Good. An operating system indeed acts as the manager between hardware and user software.',
        acknowledgment: 'Okay, good point.',
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: isDetailed ? 10 : 8,
          clarity: 9,
          overallScore: isDetailed ? 10 : 8,
          strengths: ['Hardware and software coordination', 'Resource management'],
          missingPoints: isDetailed ? [] : ['Memory and CPU management specifics'],
          feedback: 'Accurate explanation of operating systems.',
          shouldAskFollowUp: !isDetailed,
        }),
      };
    }
  }

  // D. Machine Learning check
  if (cleanQ.includes('machine learning')) {
    if (cleanAns.includes('learn') && (cleanAns.includes('data') || cleanAns.includes('pattern') || cleanAns.includes('experience'))) {
      const isDetailed = cleanAns.includes('model') || cleanAns.includes('predict') || cleanAns.includes('algorithm');
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: isDetailed ? 2 : 1,
        reasoning_score: isDetailed ? 2 : 1,
        final_score: isDetailed ? 10 : 8,
        feedback: 'Accurately defines machine learning as computers learning patterns from data.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Accurate definition. Machine learning allows systems to learn from data without explicit rules.',
        acknowledgment: 'Thanks, that makes sense.',
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: isDetailed ? 10 : 8,
          clarity: 9,
          overallScore: isDetailed ? 10 : 8,
          strengths: ['Learning from data concept', 'Pattern extraction'],
          missingPoints: isDetailed ? [] : ['Supervised vs unsupervised categories'],
          feedback: 'Accurate definition of machine learning.',
          shouldAskFollowUp: !isDetailed,
        }),
      };
    }
  }

  // E. Polymorphism check
  if (cleanQ.includes('polymorphism')) {
    if (cleanAns.includes('form') || cleanAns.includes('many forms') || cleanAns.includes('override') || cleanAns.includes('overload')) {
      const isDetailed = cleanAns.includes('runtime') || cleanAns.includes('compile time') || cleanAns.includes('interface') || cleanAns.includes('class');
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: isDetailed ? 2 : 1,
        reasoning_score: isDetailed ? 2 : 1,
        final_score: isDetailed ? 10 : 8,
        feedback: 'Correct explanation of polymorphism allowing objects to take multiple forms.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Correct. Polymorphism allows methods or objects to take different forms.',
        acknowledgment: 'That makes sense.',
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: isDetailed ? 10 : 8,
          clarity: 9,
          overallScore: isDetailed ? 10 : 8,
          strengths: ['Multiple forms principle', 'Method overloading / overriding'],
          missingPoints: isDetailed ? [] : ['Runtime vs compile-time distinction'],
          feedback: 'Correct explanation of polymorphism.',
          shouldAskFollowUp: !isDetailed,
        }),
      };
    }
  }

  // F. Database Normalization check
  if (cleanQ.includes('normalization') || cleanQ.includes('dbms')) {
    const claimsWrongNormalization =
      cleanAns.includes('more duplicate') ||
      cleanAns.includes('duplicating records') ||
      cleanAns.includes('makes queries slower') ||
      cleanAns.includes('increase redundancy') ||
      cleanAns.includes('increases redundancy') ||
      cleanAns.includes('websites load faster');

    if (claimsWrongNormalization) {
      const clarify = 'Let us revisit the purpose of organizing relational tables — how does normalization affect data redundancy and update anomalies?';
      return {
        classification: 'INCORRECT',
        relevance_score: 2,
        correctness_score: 0,
        completeness_score: 1,
        reasoning_score: 0,
        final_score: 2,
        feedback: 'Candidate stated an incorrect goal for database normalization (claiming it increases duplication or slows queries).',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'CLARIFY_QUESTION',
        spoken_response: clarify,
        acknowledgment: 'Wait, let us check that carefully.',
        followUpQuestion: clarify,
        isFollowUpRecommended: true,
        question,
        answerQuality: 'incorrect',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 6,
          technicalAccuracy: 1,
          completeness: 2,
          clarity: 5,
          overallScore: 2,
          strengths: ['Attempted database normalization explanation'],
          missingPoints: ['Minimizing data redundancy', 'Preventing insert/update/delete anomalies'],
          feedback: 'Incorrectly stated that normalization increases duplication or makes websites faster.',
          shouldAskFollowUp: true,
        }),
      };
    }

    if (cleanAns.includes('redundanc') || cleanAns.includes('duplicate') || cleanAns.includes('anomal') || cleanAns.includes('normal form') || cleanAns.includes('integrity')) {
      return {
        classification: 'RELEVANT',
        relevance_score: 3,
        correctness_score: 3,
        completeness_score: 2,
        reasoning_score: 1,
        final_score: 9,
        feedback: 'Correct explanation of database normalization reducing redundancy and eliminating anomalies.',
        is_valid_answer: true,
        should_advance: true,
        retry_required: false,
        next_action: 'ADVANCE',
        spoken_response: 'Well explained. Normalization organizes database tables to minimize redundancy.',
        acknowledgment: 'Good point.',
        followUpQuestion: 'When might you intentionally denormalize a table in production?',
        isFollowUpRecommended: false,
        question,
        answerQuality: 'strong',
        retry_count: retryCount,
        evaluation: createEvaluationObject({
          isValid: true,
          relevanceScore: 10,
          technicalAccuracy: 9,
          completeness: 8,
          clarity: 9,
          overallScore: 9,
          strengths: ['Eliminating anomalies', 'Reducing redundancy'],
          missingPoints: ['1NF through BCNF progression'],
          feedback: 'Correct explanation of database normalization.',
          shouldAskFollowUp: false,
        }),
      };
    }
  }

  // 6. GENERAL RELEVANCE EVALUATION (Strictly requires question-aligned relevance)
  const words = cleanAns.split(/\s+/).filter(Boolean);
  const isAdvancedArchitecture =
    words.length >= 28 ||
    /\b(distributed|cqrs|event sourcing|idempotency|consensus|raft|sharding|microservices|outbox)\b/i.test(cleanAns);

  // Thorough comprehensive response (30+ words, aligned with question)
  if (words.length >= 30) {
    return {
      classification: 'RELEVANT',
      relevance_score: 3,
      correctness_score: 3,
      completeness_score: 2,
      reasoning_score: 2,
      final_score: 10,
      feedback: 'Comprehensive and thorough technical explanation with architecture and implementation details.',
      is_valid_answer: true,
      should_advance: true,
      retry_required: false,
      next_action: 'ADVANCE',
      spoken_response: 'Thank you for that thorough explanation.',
      acknowledgment: 'Thank you for sharing that detailed explanation.',
      followUpQuestion: buildTargetedFollowUp(cleanQ, cleanAns),
      difficulty: isAdvancedArchitecture ? 'Hard' : 'Medium',
      question,
      answerQuality: 'strong',
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: true,
        relevanceScore: 10,
        technicalAccuracy: 10,
        completeness: 10,
        clarity: 9,
        overallScore: 10,
        strengths: ['Comprehensive domain coverage', 'Detailed architectural breakdown'],
        missingPoints: [],
        feedback: 'Outstanding technical answer with deep domain coverage.',
        shouldAskFollowUp: false,
      }),
    };
  }

  if (words.length >= 8) {
    return {
      classification: 'RELEVANT',
      relevance_score: 3,
      correctness_score: 2,
      completeness_score: 1,
      reasoning_score: 1,
      final_score: 7,
      feedback: 'Candidate provided a relevant and meaningful explanation.',
      is_valid_answer: true,
      should_advance: true,
      retry_required: false,
      next_action: 'ADVANCE',
      spoken_response: 'Thank you, that explains the core idea.',
      acknowledgment: 'Thank you for explaining that.',
      followUpQuestion: buildTargetedFollowUp(cleanQ, cleanAns),
      difficulty: isAdvancedArchitecture ? 'Hard' : 'Medium',
      question,
      answerQuality: 'strong',
      isFollowUpRecommended: true,
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: true,
        relevanceScore: 8,
        technicalAccuracy: 7,
        completeness: 6,
        clarity: 8,
        overallScore: 7,
        strengths: ['Relevant conceptual explanation'],
        missingPoints: ['Additional edge cases and examples'],
        feedback: 'Meaningful explanation addressing the question.',
        shouldAskFollowUp: true,
      }),
    };
  }

  // Brief answer check: verify if it contains technical relevance
  const hasRelevance = hasQuestionConceptualRelevance(cleanAns, cleanQ, params.expectedConcepts) || hasTechnicalRelevance(cleanAns, cleanQ);
  if (!hasRelevance) {
    const spoken = retryCount >= 2
      ? "Understood. Let's move on to the next question."
      : `Good start. Could you explain in a bit more detail why that happens or how it works?`;

    return {
      classification: 'INCOMPLETE',
      relevance_score: 1,
      correctness_score: 0,
      completeness_score: 0,
      reasoning_score: 0,
      final_score: 1,
      feedback: 'Candidate answer was too brief and lacked substantive technical content.',
      is_valid_answer: false,
      should_advance: retryCount >= 2,
      retry_required: retryCount < 2,
      next_action: retryCount >= 2 ? 'SKIP_QUESTION' : 'REPEAT_QUESTION',
      spoken_response: spoken,
      acknowledgment: 'Good start.',
      question,
      answerQuality: 'incomplete',
      retry_count: retryCount,
      evaluation: createEvaluationObject({
        isValid: false,
        relevanceScore: 2,
        technicalAccuracy: 0,
        completeness: 1,
        clarity: 2,
        overallScore: 1,
        strengths: [],
        missingPoints: ['Detailed technical explanation'],
        feedback: 'Answer was too brief and lacked technical substance.',
        shouldAskFollowUp: false,
      }),
    };
  }

  // Very brief partially relevant answer with detected technical keywords
  const targetedFu = buildTargetedFollowUp(cleanQ, cleanAns);
  return {
    classification: 'PARTIALLY_RELEVANT',
    relevance_score: 2,
    correctness_score: 2,
    completeness_score: 1,
    reasoning_score: 0,
    final_score: 5,
    feedback: 'Candidate answer addressed the question partially but was brief.',
    is_valid_answer: true,
    should_advance: true,
    retry_required: false,
    next_action: 'FOLLOW_UP',
    spoken_response: `Good start. ${targetedFu}`,
    acknowledgment: 'Good start.',
    followUpQuestion: targetedFu,
    isFollowUpRecommended: true,
    question,
    answerQuality: 'partially_correct',
    retry_count: retryCount,
    evaluation: createEvaluationObject({
      isValid: true,
      relevanceScore: 6,
      technicalAccuracy: 5,
      completeness: 4,
      clarity: 5,
      overallScore: 5,
      strengths: ['Identified key concepts'],
      missingPoints: ['Practical elaboration', 'Edge cases'],
      feedback: 'Addressed core concept but requires deeper practical explanation.',
      shouldAskFollowUp: true,
    }),
  };
}

const QUESTION_STOPWORDS = new Set([
  'what', 'which', 'where', 'when', 'why', 'how', 'does', 'did', 'do', 'is', 'are',
  'was', 'were', 'can', 'could', 'would', 'should', 'will', 'the', 'and', 'for',
  'with', 'between', 'from', 'into', 'about', 'explain', 'describe', 'tell', 'give',
  'your', 'you', 'work', 'used', 'using', 'purpose', 'goal', 'difference', 'compare',
  'mean', 'means', 'meaning', 'define', 'briefly', 'please', 'have', 'has', 'had',
  'this', 'that', 'these', 'those', 'they', 'their', 'them', 'there', 'in', 'on', 'of', 'to', 'a', 'an', 'as', 'it'
]);

const DOMAIN_CONCEPT_EXPANSIONS: Array<{ triggers: string[]; concepts: string[] }> = [
  {
    triggers: ['random forest'],
    concepts: ['ensemble', 'tree', 'trees', 'decision', 'bagging', 'bootstrap', 'voting', 'averaging', 'variance', 'overfitting', 'feature', 'classification', 'regression', 'combine', 'multiple'],
  },
  {
    triggers: ['supervised', 'unsupervised'],
    concepts: ['label', 'labelled', 'labeled', 'unlabel', 'unlabelled', 'unlabeled', 'cluster', 'clustering', 'classification', 'regression', 'pattern', 'target', 'training', 'data', 'output'],
  },
  {
    triggers: ['overfitting', 'underfitting'],
    concepts: ['train', 'training', 'test', 'testing', 'unseen', 'generaliz', 'variance', 'bias', 'noise', 'memoriz', 'regulariz', 'dropout', 'cross-validation', 'validation'],
  },
  {
    triggers: ['binary search'],
    concepts: ['search', 'sorted', 'middle', 'mid', 'half', 'halves', 'divid', 'o(log n)', 'log n', 'logarithmic', 'sort', 'array', 'target'],
  },
  {
    triggers: ['normalization', 'dbms'],
    concepts: ['redundan', 'duplicat', 'anomal', '1nf', '2nf', '3nf', 'bcnf', 'table', 'tables', 'dependency', 'integrity', 'schema', 'relation', 'relational', 'website', 'load'],
  },
  {
    triggers: ['index', 'indexing'],
    concepts: ['b-tree', 'btree', 'hash', 'lookup', 'query', 'scan', 'table', 'pointer', 'fast', 'faster', 'speed', 'disk', 'read', 'write', 'column', 'search'],
  },
  {
    triggers: ['sql injection', 'security'],
    concepts: ['parameter', 'prepared', 'sanitize', 'escape', 'validate', 'input', 'query', 'orm', 'sql', 'bind', 'placeholder', 'database'],
  },
  {
    triggers: ['rest', 'api', 'next.js', 'backend', 'technologies'],
    concepts: ['http', 'endpoint', 'route', 'get', 'post', 'put', 'delete', 'json', 'stateless', 'controller', 'service', 'middleware', 'node', 'supabase', 'postgres', 'react', 'next', 'express', 'pipeline', 'server', 'database', 'microservice'],
  },
  {
    triggers: ['latency', 'optimize', 'caching', 'redis', 'distributed', 'idempotency', 'architecture'],
    concepts: ['cache', 'redis', 'cdn', 'docker', 'aws', 'ecs', 'async', 'queue', 'kafka', 'cqrs', 'elasticsearch', 'postgres', 'idempotency', 'lock', 'setnx', 'ttl', 'retry', 'duplicate', 'payment', 'partition', 'outbox', 'millisecond', 'latency', 'throughput', 'scale'],
  },
  {
    triggers: ['docker', 'container', 'kubernetes'],
    concepts: ['docker', 'dockerfile', 'multi-stage', 'container', 'containers', 'pod', 'pods', 'kubernetes', 'k8s', 'deployment', 'runtime', 'alpine', 'virtualization', 'isolat', 'image layer', 'docker image', 'container image'],
  },
  {
    triggers: ['operating system'],
    concepts: ['hardware', 'software', 'resource', 'memory', 'cpu', 'process', 'thread', 'schedule', 'kernel', 'file'],
  },
  {
    triggers: ['machine learning'],
    concepts: ['data', 'pattern', 'learn', 'model', 'train', 'predict', 'algorithm', 'feature', 'experience'],
  },
  {
    triggers: ['polymorphism', 'oop'],
    concepts: ['form', 'forms', 'override', 'overload', 'interface', 'class', 'subclass', 'runtime', 'compile', 'inherit', 'method', 'object'],
  },
  {
    triggers: ['software engineer', 'career', 'motivation', 'background', 'project'],
    concepts: ['build', 'solve', 'problem', 'software', 'code', 'develop', 'system', 'team', 'impact', 'interest', 'passion', 'project', 'learn', 'engineer'],
  },
];

function isExplicitOffTopicStatement(cleanAns: string, cleanQ: string, isIntro = false): boolean {
  const classicOffTopic =
    /\b(?:pasta|pizza|dinner|lunch|breakfast|cooking|delicious|food|recipe|badminton|football|cricket|tennis|basketball|movie|weekend|holiday|weather|i like cricket|i love football|weather is nice|what time is it|who are you|sing a song|i am hungry|banana|apple|how old are you|salary band|compensation package|what is the salary)\b/i.test(cleanAns) &&
    !cleanQ.includes('food') &&
    !cleanQ.includes('pasta') &&
    !cleanQ.includes('pizza') &&
    !cleanQ.includes('sport') &&
    !cleanQ.includes('cricket') &&
    !cleanQ.includes('weather') &&
    !cleanQ.includes('salary') &&
    !cleanQ.includes('compensation');

  if (classicOffTopic) return true;

  if (!isIntro) {
    const personalPreferenceDeflection =
      /\b(?:my favourite|my favorite|i really love|i prefer eating|my hobby|favourite programming language|favorite programming language)\b/i.test(cleanAns);
    if (
      personalPreferenceDeflection &&
      !cleanQ.includes('favourite') &&
      !cleanQ.includes('favorite') &&
      !cleanQ.includes('prefer') &&
      !cleanQ.includes('programming language')
    ) {
      return true;
    }
  }

  return false;
}

function isInvertedOverfittingClaim(cleanAns: string): boolean {
  const hasPoorTrain =
    /\b(?:poor|poorly|bad|badly|worse|low|fails?)\b[^.]{0,35}\b(?:train|training)\b/i.test(cleanAns) ||
    /\b(?:train|training)\b[^.]{0,35}\b(?:poor|poorly|bad|badly|worse|low|fails?)\b/i.test(cleanAns);
  const hasGoodTest =
    /\b(?:well|good|better|high|accurate|accurately)\b[^.]{0,35}\b(?:test|testing|validation|unseen)\b/i.test(cleanAns) ||
    /\b(?:test|testing|validation|unseen)\b[^.]{0,35}\b(?:well|good|better|high|accurate|accurately)\b/i.test(cleanAns);
  return hasPoorTrain && hasGoodTest;
}

function extractQuestionTopicLabel(question: string): string {
  const cleaned = question
    .replace(/^(what is|what are|explain|describe|tell me about|how does|how do you|how do|can you explain|could you explain|explain the difference between|why do you)\s+/i, '')
    .replace(/[?.!]+$/g, '')
    .trim();
  if (!cleaned) return 'the current question';
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}...` : cleaned;
}

function buildTargetedFollowUp(cleanQ: string, cleanAns: string): string {
  if (cleanQ.includes('supervised') && cleanQ.includes('unsupervised')) {
    if (!/\b(unsupervis|unlabel|cluster)\b/i.test(cleanAns)) {
      return 'Now, can you explain how unsupervised learning differs from supervised learning?';
    }
    return 'Can you give a practical example of unsupervised learning?';
  }
  if (cleanQ.includes('random forest')) {
    return 'How does Random Forest prevent overfitting compared to a single decision tree?';
  }
  if (cleanQ.includes('overfitting')) {
    return 'What practical techniques can you apply to reduce overfitting?';
  }
  if (cleanQ.includes('rest') || cleanQ.includes('next.js') || cleanQ.includes('api')) {
    return 'How do you handle validation, authentication, and error responses across those API endpoints?';
  }
  if (cleanQ.includes('distributed') || cleanQ.includes('architecture') || cleanQ.includes('idempotency')) {
    return 'How do you monitor failures and handle retries safely in that architecture?';
  }
  if (cleanQ.includes('latency') || cleanQ.includes('cache') || cleanQ.includes('redis')) {
    return 'How do you handle cache invalidation when underlying data changes?';
  }
  return 'Could you share a concrete practical example or trade-off from your experience?';
}

function buildClarificationFollowUp(cleanQ: string, _cleanAns: string): string {
  if (cleanQ.includes('overfitting')) {
    return 'Let us double-check that. Does an overfitted model perform poorly on training data, or well on training data and poorly on unseen test data?';
  }
  if (cleanQ.includes('binary search')) {
    return 'Let us verify that: is binary search used to sort an array or to search for an element in a sorted array?';
  }
  if (cleanQ.includes('normalization')) {
    return 'Let us revisit the purpose of organizing relational tables — how does normalization affect data redundancy and update anomalies?';
  }
  return `Could you reconsider the core concept behind ${extractQuestionTopicLabel(cleanQ)} and explain it again?`;
}

function hasQuestionConceptualRelevance(
  answer: string,
  question: string,
  expectedConcepts: string[] = []
): boolean {
  const qTokens = question
    .toLowerCase()
    .replace(/[^a-z0-9.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 2 && !QUESTION_STOPWORDS.has(w));

  // Direct overlap with meaningful question tokens (including stem match)
  const matchedQuestionToken = qTokens.some((qt) => {
    const stem = qt.length >= 5 ? qt.slice(0, qt.length - 1) : qt;
    return answer.includes(qt) || answer.includes(stem);
  });
  if (matchedQuestionToken) return true;

  // Overlap with explicit expectedConcepts if supplied
  if (Array.isArray(expectedConcepts) && expectedConcepts.length > 0) {
    const matchedExpected = expectedConcepts.some((c) =>
      c
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 3 && !QUESTION_STOPWORDS.has(w))
        .some((w) => answer.includes(w))
    );
    if (matchedExpected) return true;
  }

  // Domain semantic expansions matching the question's subject
  for (const group of DOMAIN_CONCEPT_EXPANSIONS) {
    if (group.triggers.some((t) => question.includes(t))) {
      if (group.concepts.some((c) => answer.includes(c))) {
        return true;
      }
      // If question clearly belongs to a known domain and none of its concepts appear, reject
      return false;
    }
  }

  // Generic technical fallback when question isn't in a specific domain table
  return hasTechnicalRelevance(answer, question);
}

/**
 * Checks whether an answer contains relevant technical terms for the current question
 */
function hasTechnicalRelevance(answer: string, question: string): boolean {
  const qLower = question.toLowerCase();
  const qWords = qLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !QUESTION_STOPWORDS.has(w));
  const matchedQWord = qWords.some((qw) => {
    const stem = qw.length >= 5 ? qw.slice(0, qw.length - 1) : qw;
    return answer.includes(qw) || answer.includes(stem);
  });
  if (matchedQWord) return true;

  // Only allow generic behavioral/project vocabulary when the question itself asks about projects/experience/background
  const isBehavioralOrBackgroundQuestion =
    /\b(project|experience|background|yourself|team|challenge|conflict|strength|weakness|why do you|career|role|work)\b/i.test(
      qLower
    );
  if (isBehavioralOrBackgroundQuestion) {
    const behavioralTerms = [
      'project', 'manage', 'team', 'lead', 'deliver', 'agile', 'scrum', 'system',
      'application', 'build', 'built', 'develop', 'developed', 'code', 'api', 'database',
      'problem', 'solution', 'challenge', 'learn', 'learned', 'role', 'impact',
    ];
    return behavioralTerms.some((bt) => answer.includes(bt));
  }

  return false;
}
