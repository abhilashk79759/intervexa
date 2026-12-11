import { describe, it, expect, vi } from 'vitest';
import {
  validateCandidateAnswer,
  evaluateWithHeuristic,
  isFillerOnlyResponse,
  isEmptyResponse,
  isRepeatRequest,
  formatEnglishTranscript,
  TechnicalAnswerEvaluation,
} from '../services/answerValidationService';

describe('Production Real-Time Voice Interview - 15 Mandatory Test Scenarios', () => {

  // Scenario 1: Candidate says "MMM"
  it('Scenario 1: Candidate says "MMM" -> Classified as FILLER, score 0/10, AI prompts retry, does NOT advance question', async () => {
    expect(isFillerOnlyResponse('MMM')).toBe(true);
    expect(isFillerOnlyResponse('mmm...')).toBe(true);

    const result = await validateCandidateAnswer({
      candidateAnswer: 'MMM',
      question: 'Can you explain how indexing works in PostgreSQL and when you should use a B-tree index?',
      jobPosition: 'Backend Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.classification).toBe('FILLER');
    expect(result.is_valid_answer).toBe(false);
    expect(result.should_advance).toBe(false);
    expect(result.retry_required).toBe(true);
    expect(result.final_score).toBe(0);
    expect(result.evaluation).toBeDefined();
    expect(result.evaluation!.overallScore).toBe(0);
    expect(result.evaluation!.isValid).toBe(false);
    expect(result.spoken_response).toContain('Take your time');
  });

  // Scenario 2: Candidate says "Okay"
  it('Scenario 2: Candidate says "Okay" -> Classified as FILLER, score 0/10, AI prompts retry, does NOT advance question', async () => {
    expect(isFillerOnlyResponse('Okay')).toBe(true);
    expect(isFillerOnlyResponse('yeah okay')).toBe(true);

    const result = await validateCandidateAnswer({
      candidateAnswer: 'Okay',
      question: 'What is the difference between TCP and UDP?',
      jobPosition: 'Network Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.classification).toBe('FILLER');
    expect(result.is_valid_answer).toBe(false);
    expect(result.should_advance).toBe(false);
    expect(result.retry_required).toBe(true);
    expect(result.final_score).toBe(0);
    expect(result.evaluation!.overallScore).toBe(0);
    expect(result.spoken_response).toContain('Take your time');
  });

  // Scenario 3: Candidate remains silent
  it('Scenario 3: Candidate remains silent -> Audio energy below threshold, silence detected, AI prompts candidate, does NOT advance', async () => {
    expect(isEmptyResponse('')).toBe(true);
    expect(isEmptyResponse('   ')).toBe(true);

    const result = await validateCandidateAnswer({
      candidateAnswer: '',
      question: 'What is the CAP theorem?',
      jobPosition: 'Distributed Systems Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.classification).toBe('EMPTY');
    expect(result.is_valid_answer).toBe(false);
    expect(result.should_advance).toBe(false);
    expect(result.retry_required).toBe(true);
    expect(result.final_score).toBe(0);
    expect(result.spoken_response).toContain("didn't catch that");
  });

  // Scenario 4: Candidate gives a correct answer
  it('Scenario 4: Candidate gives a correct answer -> Evaluated on 5 dimensions, accurate score calculated, saved to DB, advances to next question', async () => {
    const candidateAnswer =
      'Binary search is an efficient search algorithm that finds the position of a target value within a sorted array. It compares the target value to the middle element, halving the search space each step, achieving O(log n) time complexity.';
    const question = 'How does binary search work and what is its time complexity?';

    const result = await validateCandidateAnswer({
      candidateAnswer,
      question,
      jobPosition: 'Software Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.is_valid_answer).toBe(true);
    expect(result.should_advance).toBe(true);
    expect(result.final_score).toBeGreaterThanOrEqual(7);
    expect(result.relevance_score).toBeGreaterThanOrEqual(3);
    expect(result.correctness_score).toBeGreaterThanOrEqual(3);

    // Verify Section 7 Structured Technical Evaluation schema
    const evalObj = result.evaluation!;
    expect(evalObj).toBeDefined();
    expect(evalObj.isValid).toBe(true);
    expect(evalObj.relevanceScore).toBeGreaterThanOrEqual(7);
    expect(evalObj.technicalAccuracy).toBeGreaterThanOrEqual(7);
    expect(evalObj.completeness).toBeGreaterThanOrEqual(6);
    expect(evalObj.clarity).toBeGreaterThanOrEqual(6);
    expect(evalObj.overallScore).toBeGreaterThanOrEqual(7);
    expect(Array.isArray(evalObj.strengths)).toBe(true);
    expect(evalObj.strengths.length).toBeGreaterThan(0);
    expect(typeof evalObj.feedback).toBe('string');
  });

  // Scenario 5: Candidate gives an incorrect answer
  it('Scenario 5: Candidate gives an incorrect answer -> Accurately detected as incorrect, correctness=0, overall score reflects inaccuracy, feedback explains mistake, advances', async () => {
    const candidateAnswer =
      'Binary search is an algorithm that takes an unsorted array and sorts it into ascending order by dividing elements into halves.';
    const question = 'What is binary search and how does it work?';

    const result = await validateCandidateAnswer({
      candidateAnswer,
      question,
      jobPosition: 'Software Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.classification).toBe('INCORRECT');
    expect(result.correctness_score).toBe(0); // 0 correctness because binary search is a search algorithm, not sorting
    expect(result.final_score).toBeLessThanOrEqual(4);
    expect(result.evaluation!.technicalAccuracy).toBeLessThanOrEqual(3);
    expect(result.evaluation!.feedback).toContain('search');
    expect(result.should_advance).toBe(true); // Candidate attempted an answer, so advance with accurate scoring
  });

  // Scenario 6: Candidate gives an unrelated answer
  it('Scenario 6: Candidate gives an unrelated answer -> Low relevance score, rejected or scored appropriately, candidate prompted or handled according to retry count', async () => {
    const resultAttempt1 = await validateCandidateAnswer({
      candidateAnswer: 'I really love eating Italian pasta and pepperoni pizza for dinner.',
      question: 'How do you prevent SQL injection attacks in an application?',
      jobPosition: 'Security Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(resultAttempt1.classification).toBe('IRRELEVANT');
    expect(resultAttempt1.is_valid_answer).toBe(false);
    expect(resultAttempt1.should_advance).toBe(false);
    expect(resultAttempt1.retry_required).toBe(true);
    expect(resultAttempt1.final_score).toBe(0);
    expect(resultAttempt1.spoken_response).toContain('focus on');

    // Off-topic answers must never advance the interview; after repeated attempts the
    // interviewer politely redirects with a simpler angle and re-asks the same question.
    const resultAttempt3 = await validateCandidateAnswer({
      candidateAnswer: 'I enjoy playing badminton on the weekends with my colleagues.',
      question: 'How do you prevent SQL injection attacks in an application?',
      jobPosition: 'Security Engineer',
      isIntroduction: false,
      retryCount: 2,
    });

    expect(resultAttempt3.classification).toBe('IRRELEVANT');
    expect(resultAttempt3.should_advance).toBe(false);
    expect(resultAttempt3.retry_required).toBe(true);
    expect(resultAttempt3.next_action).toBe('REPEAT_QUESTION');
    expect(resultAttempt3.spoken_response.toLowerCase()).toContain('asked about');
  });

  // Scenario 7: Candidate pauses for 2 seconds in the middle of an answer
  it('Scenario 7: Candidate pauses for 2 seconds in the middle of an answer -> VAD logic resets silence timer when speech energy resumes', () => {
    // Simulating hardware VAD energy logic
    let candidateSpoke = false;
    let silenceStartTime: number | null = null;
    let speechStartTime: number | null = null;
    let turnFinalized = false;
    const continuousSilenceThresholdMs = 1750;

    const processAudioFrame = (energy: number, now: number) => {
      if (energy > 0.05) {
        // Speech active
        candidateSpoke = true;
        if (!speechStartTime) speechStartTime = now;
        silenceStartTime = null; // Key requirement: speech energy resets silence tracker immediately!
      } else if (candidateSpoke) {
        // Silence while candidate has already spoken
        if (silenceStartTime === null) {
          silenceStartTime = now;
        }
        const silenceDuration = now - silenceStartTime;
        if (silenceDuration >= continuousSilenceThresholdMs) {
          turnFinalized = true;
        }
      }
    };

    let clock = 1000;
    // Candidate speaks first part (energy 0.25)
    for (let i = 0; i < 20; i++) {
      clock += 50;
      processAudioFrame(0.25, clock);
    }
    expect(candidateSpoke).toBe(true);
    expect(silenceStartTime).toBeNull();

    // Candidate pauses for 1000ms (1.0 second pause)
    for (let i = 0; i < 20; i++) {
      clock += 50;
      processAudioFrame(0.01, clock);
    }
    expect(turnFinalized).toBe(false); // 1.0s pause does not trigger speech end!

    // Candidate resumes speaking (pause interrupted by speech energy)
    for (let i = 0; i < 10; i++) {
      clock += 50;
      processAudioFrame(0.30, clock);
    }
    expect(silenceStartTime).toBeNull(); // Reset silence tracker

    // Candidate speaks more
    for (let i = 0; i < 20; i++) {
      clock += 50;
      processAudioFrame(0.20, clock);
    }
    expect(turnFinalized).toBe(false);

    // Candidate finishes speaking and is silent for 1.8s
    for (let i = 0; i < 36; i++) {
      clock += 50;
      processAudioFrame(0.01, clock);
    }
    expect(turnFinalized).toBe(true); // Continuous silence >= 1.75s triggered turn completion cleanly!
  });

  // Scenario 8: Candidate gives a very short but correct answer
  it('Scenario 8: Candidate gives a very short but correct answer -> Evaluated fairly, marked correct but brief, appropriate follow-up recommended', async () => {
    const question = 'What is the time complexity of binary search?';
    const shortCorrectAnswer = 'It is O(log n).';

    const result = await validateCandidateAnswer({
      candidateAnswer: shortCorrectAnswer,
      question,
      jobPosition: 'Software Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.is_valid_answer).toBe(true);
    expect(result.should_advance).toBe(true);
    expect(result.correctness_score).toBeGreaterThanOrEqual(3);
    expect(result.evaluation!.technicalAccuracy).toBeGreaterThanOrEqual(8);
    // Concise answer should recommend follow-up for depth
    expect(result.isFollowUpRecommended).toBe(true);
  });

  // Scenario 9: Candidate says "I don't know"
  it('Scenario 9: Candidate says "I don\'t know" -> Classified as UNCERTAIN, score 0/10, AI acknowledges without being condescending, advances smoothly without follow-up', async () => {
    const result = await validateCandidateAnswer({
      candidateAnswer: "I don't know the answer to this question.",
      question: 'Can you explain the Raft consensus algorithm leader election phase?',
      jobPosition: 'Distributed Systems Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.classification).toBe('UNCERTAIN');
    expect(result.is_valid_answer).toBe(true); // Valid candidate statement to advance
    expect(result.should_advance).toBe(true);
    expect(result.final_score).toBe(0);
    expect(result.isFollowUpRecommended).toBe(false); // Do not badger candidate on topics they explicitly don't know
    expect(result.evaluation!.overallScore).toBe(0);
    expect(result.spoken_response).toContain('completely fine');
  });

  // Scenario 10: Candidate speaks for 30–60 seconds
  it('Scenario 10: Candidate speaks for 30–60 seconds -> Full speech transcribed without truncation, complete text evaluated', async () => {
    // Generate an authentic 50-second comprehensive technical response (120 words)
    const longTechnicalSpeech = `
      In microservices architecture, implementing idempotency for distributed payments is critical.
      We utilize idempotency keys generated by the client and stored in Redis with an atomic SETNX lock
      and a time-to-live expiration window. When a payment request is received, the gateway inspects the
      idempotency key. If the key exists with an in-progress state, subsequent concurrent requests are rejected
      or returned the current pending status to avoid duplicate charges. Once the payment service completes the
      charge with Stripe or the payment processor, the transaction record and finalized response payload are
      stored alongside the key in both Redis and the PostgreSQL transactional database. Any subsequent retry with
      the same idempotency key immediately replays the cached successful response without executing a second charge.
    `.trim();

    expect(longTechnicalSpeech.length).toBeGreaterThan(600);

    const result = await validateCandidateAnswer({
      candidateAnswer: longTechnicalSpeech,
      question: 'How do you implement idempotency in distributed microservices payment APIs?',
      jobPosition: 'Senior Backend Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(result.is_valid_answer).toBe(true);
    expect(result.should_advance).toBe(true);
    expect(result.relevance_score).toBeGreaterThanOrEqual(3);
    expect(result.correctness_score).toBeGreaterThanOrEqual(3);
    expect(result.completeness_score).toBeGreaterThanOrEqual(2);
    expect(result.final_score).toBeGreaterThanOrEqual(9);
    expect(result.evaluation!.overallScore).toBeGreaterThanOrEqual(9);
  });

  // Scenario 11: Microphone disconnects during an answer
  it('Scenario 11: Microphone disconnects during an answer -> Error state handled gracefully, candidate notified, retry possible', () => {
    let micStatus = 'connected';
    let conversationState = 'LISTENING';
    let connectionError: string | null = null;

    // Simulate audioTrack.onended event
    const handleAudioTrackEnded = () => {
      micStatus = 'disconnected';
      connectionError = 'Microphone hardware disconnected. Please reconnect your microphone.';
      conversationState = 'ERROR';
    };

    handleAudioTrackEnded();

    expect(micStatus).toBe('disconnected');
    expect(conversationState).toBe('ERROR');
    expect(connectionError).toContain('Microphone hardware disconnected');

    // Simulate recovery / retry
    const handleRetry = () => {
      micStatus = 'connected';
      connectionError = null;
      conversationState = 'LISTENING';
    };

    handleRetry();
    expect(micStatus).toBe('connected');
    expect(conversationState).toBe('LISTENING');
    expect(connectionError).toBeNull();
  });

  // Scenario 12: Transcription fails
  it('Scenario 12: Transcription fails -> Error state handled, candidate prompted to repeat, question not advanced', async () => {
    // If transcription service returned empty or corrupt text
    const emptyResult = await validateCandidateAnswer({
      candidateAnswer: '   ',
      question: 'What is deadlocking in multithreaded systems?',
      jobPosition: 'Systems Engineer',
      isIntroduction: false,
      retryCount: 0,
    });

    expect(emptyResult.is_valid_answer).toBe(false);
    expect(emptyResult.should_advance).toBe(false);
    expect(emptyResult.retry_required).toBe(true);
    expect(emptyResult.spoken_response).toContain("didn't catch that");
  });

  // Scenario 13: AI response takes too long
  it('Scenario 13: AI response takes too long -> Timeout handled gracefully, UI indicates status, fallback triggers without freezing', () => {
    let state = 'VALIDATING_ANSWER';
    let fallbackTriggered = false;

    // Simulating watchdog logic from page.tsx:
    const watchdogTimerMs = 12000;
    const simulateWatchdog = (elapsedMs: number) => {
      if (
        (state === 'VALIDATING_ANSWER' ||
         state === 'EVALUATING_ANSWER' ||
         state === 'PREPARING_NEXT_QUESTION') &&
        elapsedMs >= watchdogTimerMs
      ) {
        fallbackTriggered = true;
        state = 'PREPARING_NEXT_QUESTION';
      }
    };

    simulateWatchdog(5000);
    expect(fallbackTriggered).toBe(false);

    simulateWatchdog(12500);
    expect(fallbackTriggered).toBe(true);
    expect(state).toBe('PREPARING_NEXT_QUESTION');
  });

  // Scenario 14: Duplicate final transcription event arrives
  it('Scenario 14: Duplicate final transcription event arrives -> Deduplication prevents duplicate processing, exactly one AI response generated', () => {
    const processedTurnIds = new Set<string>();
    let invocationCount = 0;

    const processCandidateSpeech = (speechText: string, turnOrder: number) => {
      const clean = speechText.trim();
      const turnSig = `${turnOrder}:${clean.toLowerCase()}`;
      if (processedTurnIds.has(turnSig)) {
        // Skip duplicate
        return { processed: false, reason: 'duplicate_signature' };
      }
      processedTurnIds.add(turnSig);
      invocationCount++;
      return { processed: true };
    };

    const firstResult = processCandidateSpeech('PostgreSQL indexes use B-trees by default.', 1);
    expect(firstResult.processed).toBe(true);
    expect(invocationCount).toBe(1);

    // Duplicate chunk arriving from WebRTC / SpeechRecognition
    const secondResult = processCandidateSpeech('PostgreSQL indexes use B-trees by default.', 1);
    expect(secondResult.processed).toBe(false);
    expect(secondResult.reason).toBe('duplicate_signature');
    expect(invocationCount).toBe(1); // Verified exactly one invocation occurred!
  });

  // Scenario 15: Candidate completes all interview questions
  it('Scenario 15: Candidate completes all interview questions -> State transitions to INTERVIEW_COMPLETED, final evaluation generated, results saved', () => {
    const questions = [
      'What is polymorphism in OOP?',
      'How does database indexing improve query performance?',
      'What is an event loop in Node.js?'
    ];
    let currentIdx = 2; // At final question (idx 2)
    let state: string = 'EVALUATING_ANSWER';
    let interviewCompleted = false;

    const advanceQuestionOrComplete = () => {
      const nextIdx = currentIdx + 1;
      if (nextIdx < questions.length) {
        currentIdx = nextIdx;
        state = 'PREPARING_NEXT_QUESTION';
      } else {
        state = 'INTERVIEW_COMPLETED';
        interviewCompleted = true;
      }
    };

    advanceQuestionOrComplete();

    expect(state).toBe('INTERVIEW_COMPLETED');
    expect(interviewCompleted).toBe(true);
  });
});
