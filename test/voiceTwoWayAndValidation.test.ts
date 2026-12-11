import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import {
  VapiVoiceManager,
  normalizeErrorMessage,
  unlockPersistentInterviewAudio,
  getPersistentAudioContext,
  isBrowserAudioUnlocked,
  resetPersistentAudioUnlockForTests,
} from '../services/vapiService';
import {
  ENDPOINTING_CONFIG,
  evaluateCandidateTurnReadiness,
  mergeCandidateTranscriptChunk,
  estimateAiSpeechPlaybackMs,
} from '../services/voiceTurnController';
import { validateCandidateAnswer } from '../services/answerValidationService';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import { POST as candidateSubmitRoute } from '../app/api/candidate/submit/route';
import { dbService } from '../services/dbService';
import { signInterviewSessionToken } from '../services/interviewSessionTokenService';

describe('Master Task Verification: Two-Way Voice, Audio Confirmation, Turn-Taking & Answer Validation', () => {
  let mockVapi: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapi = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'vapi-live-test' }),
      stop: vi.fn().mockResolvedValue(undefined),
      say: vi.fn(),
      setMuted: vi.fn(),
    };
    manager = new VapiVoiceManager();
    (manager as any).vapi = mockVapi;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  it('Test 1 & 7: say() does not falsely confirm audio playback until remote audio/speech-update fires, and handles autoplay blocking explicitly', async () => {
    const handlers: Record<string, Function> = {};
    mockVapi.on.mockImplementation((event: string, handler: Function) => {
      handlers[event] = handler;
    });

    const onAssistantSpeechStart = vi.fn();
    const onAudioPlaybackConfirmed = vi.fn();
    const onAudioAutoplayBlocked = vi.fn();

    await manager.startCall({
      jobPosition: 'ML Engineer',
      candidateName: 'Abhilash',
      questions: ['What is Random Forest?'],
      onAssistantSpeechStart,
      onAudioPlaybackConfirmed,
      onAudioAutoplayBlocked,
    });

    // Dispatch say() -> invokes SDK say and sets UI speaking hook, but audioPlaybackConfirmed stays false until real remote audio arrives
    const dispatched = manager.say('What is Random Forest?');
    expect(dispatched).toBe(true);
    expect(mockVapi.say).toHaveBeenCalledWith('What is Random Forest?', false, true, true);
    expect(manager.hasConfirmedAudioPlayback()).toBe(false);
    expect(onAudioPlaybackConfirmed).not.toHaveBeenCalled();

    // Simulate blocked HTMLAudioElement autoplay
    const blockedPlayer = {
      muted: false,
      volume: 1,
      addEventListener: vi.fn(),
      play: vi.fn().mockRejectedValue(new Error('NotAllowedError: play() failed because the user did not interact')),
    } as any;
    handlers['audio']?.(blockedPlayer);
    await new Promise((r) => setTimeout(r, 15));
    expect(onAudioAutoplayBlocked).toHaveBeenCalledWith(blockedPlayer);
    expect(manager.hasConfirmedAudioPlayback()).toBe(false);

    // Simulate user-gesture retry succeeding
    blockedPlayer.play = vi.fn().mockResolvedValue(undefined);
    const retried = await manager.retryAudioPlayback();
    expect(retried).toBe(true);
    expect(manager.hasConfirmedAudioPlayback()).toBe(true);

    // Simulate real remote assistant speech start
    handlers['message']?.({
      type: 'speech-update',
      role: 'assistant',
      status: 'started',
    });
    expect(onAssistantSpeechStart).toHaveBeenCalled();
    expect(onAudioPlaybackConfirmed).toHaveBeenCalled();
  });

  it('Test 2: Long 30-60s candidate answer preserves multi-chunk speech completely before finalizing', () => {
    const chunks = [
      'Random Forest is an ensemble learning algorithm that builds multiple decision trees during training.',
      'Each tree is trained on a bootstrap sample of the dataset using bagging,',
      'and at each split only a random subset of features is considered so the trees are decorrelated.',
      'For classification it takes majority voting and for regression it averages predictions, reducing variance and overfitting.',
    ];

    let buffer = '';
    for (const chunk of chunks) {
      buffer = mergeCandidateTranscriptChunk(buffer, chunk, 'delta');
    }

    expect(buffer).toContain('ensemble learning algorithm');
    expect(buffer).toContain('bootstrap sample');
    expect(buffer).toContain('reducing variance and overfitting.');

    const notReadyYet = evaluateCandidateTurnReadiness({
      transcript: buffer,
      silenceDurationMs: 600,
      speechDurationMs: 38000,
      msSinceLastTranscriptEvent: 600,
    });
    expect(notReadyYet.ready).toBe(false);

    const readyAfterPause = evaluateCandidateTurnReadiness({
      transcript: buffer,
      silenceDurationMs: 1950,
      speechDurationMs: 39950,
      msSinceLastTranscriptEvent: 1950,
    });
    expect(readyAfterPause.ready).toBe(true);
    expect(estimateAiSpeechPlaybackMs(buffer, 0.95)).toBeGreaterThan(15000);
  });

  it('Test 3: Natural 0.5s pause does not prematurely end candidate answer', () => {
    const part1 = 'Random Forest combines multiple decision trees';
    const part2 = 'and averages their outputs to reduce variance.';

    const check500ms = evaluateCandidateTurnReadiness({
      transcript: part1,
      silenceDurationMs: 500,
      speechDurationMs: 2500,
      msSinceLastTranscriptEvent: 500,
    });
    expect(check500ms.ready).toBe(false);
    expect(ENDPOINTING_CONFIG.baseSilenceThresholdMs).toBeGreaterThanOrEqual(1500);

    const merged = mergeCandidateTranscriptChunk(part1, part2, 'delta');
    expect(merged).toBe('Random Forest combines multiple decision trees and averages their outputs to reduce variance.');
  });

  it('Part 4 Example 1: Recognizes relevant & technically correct Random Forest answer', async () => {
    const res = await validateCandidateAnswer({
      question: 'What is Random Forest?',
      candidateAnswer:
        'Random Forest is an ensemble learning algorithm that combines multiple decision trees to improve prediction performance.',
      jobPosition: 'Machine Learning Engineer',
      retryCount: 0,
    });

    expect(res.classification).toBe('RELEVANT');
    expect(res.is_valid_answer).toBe(true);
    expect(res.should_advance).toBe(true);
    expect(res.relevance_score).toBeGreaterThanOrEqual(3);
    expect(res.correctness_score).toBeGreaterThanOrEqual(3);
    expect(res.final_score).toBeGreaterThanOrEqual(8);
  });

  it('Test 4 & Part 4 Example 2: Rejects unrelated answer ("My favourite programming language is Python.") for Random Forest without advancing', async () => {
    const res = await validateCandidateAnswer({
      question: 'What is Random Forest?',
      candidateAnswer: 'My favourite programming language is Python.',
      jobPosition: 'Machine Learning Engineer',
      retryCount: 0,
    });

    expect(res.classification).toBe('IRRELEVANT');
    expect(res.is_valid_answer).toBe(false);
    expect(res.should_advance).toBe(false);
    expect(res.retry_required).toBe(true);
    expect(res.next_action).toBe('REPEAT_QUESTION');
    expect(res.final_score).toBe(0);
    expect(res.spoken_response.toLowerCase()).toContain('random forest');
  });

  it('Test 5 & Part 4 Example 3: Detects partially correct answer and generates targeted follow-up for missing unsupervised learning part', async () => {
    const res = await validateCandidateAnswer({
      question: 'Explain the difference between supervised and unsupervised learning.',
      candidateAnswer: 'Supervised learning uses labelled data.',
      jobPosition: 'Machine Learning Engineer',
      retryCount: 0,
    });

    expect(res.classification).toBe('PARTIALLY_RELEVANT');
    expect(res.is_valid_answer).toBe(true);
    expect(res.isFollowUpRecommended).toBe(true);
    expect(res.followUpQuestion?.toLowerCase()).toContain('unsupervised');
    expect(res.evaluation?.missingPoints.join(' ').toLowerCase()).toContain('unsupervised');
  });

  it('Test 6 & Part 4 Example 4: Identifies conceptual mistake in inverted overfitting answer and never marks it correct', async () => {
    const res = await validateCandidateAnswer({
      question: 'What is overfitting in machine learning?',
      candidateAnswer:
        'Overfitting means the model performs poorly on training data but well on testing data.',
      jobPosition: 'Machine Learning Engineer',
      retryCount: 0,
    });

    expect(res.classification).toBe('INCORRECT');
    expect(res.correctness_score).toBe(0);
    expect(res.final_score).toBeLessThanOrEqual(4);
    expect(res.answerQuality).toBe('incorrect');
    expect(res.isFollowUpRecommended).toBe(true);
    expect(res.followUpQuestion?.toLowerCase()).toContain('training');
    expect(res.acknowledgment.toLowerCase()).not.toContain('correct');
  });

  it('Test 8: Completes 10 consecutive Q&A turns via /api/interview/analyze-answer and preserves Random Forest evaluation on submit', async () => {
    const interviewId = uuidv4();
    const candidateEmail = 'abhilash.candidate@example.com';

    const qaPairs = [
      { q: 'What is Random Forest?', a: 'Random Forest is an ensemble algorithm that combines multiple decision trees using bagging.' },
      { q: 'Explain the difference between supervised and unsupervised learning.', a: 'Supervised learning trains on labelled data while unsupervised learning finds patterns or clusters in unlabelled data.' },
      { q: 'What is overfitting in machine learning?', a: 'Overfitting happens when a model fits training noise too closely and generalizes poorly to unseen test data.' },
      { q: 'How does binary search work?', a: 'Binary search halves a sorted array repeatedly by comparing the middle element with the target in O(log n) time.' },
      { q: 'What is database normalization?', a: 'Normalization organizes relational tables to reduce data redundancy and prevent update anomalies.' },
      { q: 'Explain polymorphism in OOP.', a: 'Polymorphism allows methods or objects to take many forms via overriding and interfaces.' },
      { q: 'What is an operating system?', a: 'An operating system manages hardware and software resources including CPU scheduling and memory.' },
      { q: 'How do you prevent SQL injection?', a: 'We use parameterized queries and prepared statements with strict input validation.' },
      { q: 'How do you optimize API latency?', a: 'We use Redis caching, database indexing, and asynchronous worker queues to reduce response times.' },
      { q: 'Why do you want to become a software engineer?', a: 'I enjoy solving complex engineering problems and building reliable software systems that help users.' },
    ];

    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: 'recruiter@example.com',
      jobPosition: 'Machine Learning & Backend Engineer',
      jobDescription: 'Build ML evaluation pipelines, REST APIs, and PostgreSQL databases.',
      duration: '30 mins',
      type: 'Technical',
      questionList: qaPairs.map((p) => ({
        question: p.q,
        expectedKeyPoints: ['Technical accuracy', 'Conceptual understanding'],
      })),
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 86400000).toISOString(),
    });

    const token = signInterviewSessionToken({ interviewId, candidateEmail });
    const questionEvaluations: any[] = [];
    const transcriptLines: string[] = [];

    for (let i = 0; i < qaPairs.length; i++) {
      const { q, a } = qaPairs[i];
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify({
          interview_id: interviewId,
          candidateEmail,
          question: q,
          candidateAnswer: a,
          jobPosition: 'Machine Learning & Backend Engineer',
          previousQuestions: qaPairs.slice(0, i).map((p) => p.q),
          retryCount: 0,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.is_valid_answer).toBe(true);
      expect(data.should_advance).toBe(true);
      expect(data.final_score).toBeGreaterThanOrEqual(6);

      transcriptLines.push(`AI: ${q}`);
      transcriptLines.push(`Candidate: ${a}`);
      questionEvaluations.push({
        question: q,
        answer: a,
        classification: data.classification,
        is_valid_answer: Boolean(data.is_valid_answer),
        relevance_score: data.relevance_score,
        correctness_score: data.correctness_score,
        completeness_score: data.completeness_score,
        reasoning_score: data.reasoning_score,
        final_score: data.final_score,
        feedback: data.feedback,
        retries: 0,
      });
    }

    expect(questionEvaluations).toHaveLength(10);

    const submitReq = new NextRequest('http://localhost:3000/api/candidate/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-interview-session-token': token,
      },
      body: JSON.stringify({
        interview_id: interviewId,
        fullname: 'Abhilash K',
        email: candidateEmail,
        conversation_transcript: transcriptLines.join('\n'),
        question_evaluations: questionEvaluations,
      }),
    });

    const submitRes = await candidateSubmitRoute(submitReq);
    expect(submitRes.status).toBe(200);
    const submitJson = await submitRes.json();
    expect(submitJson.success).toBe(true);
    expect(submitJson.result?.scores?.random_forest_score).toBeDefined();
    expect(submitJson.result?.scores?.final_report).toBeDefined();
    expect(submitJson.result?.scores?.completion_evaluation?.version).toBe(2);
    expect(['selected', 'rejected']).toContain(submitJson.result?.decision);
    expect(normalizeErrorMessage(null, 'Fallback')).toBe('Fallback');
  });

  it('Test 9: Handles unexpected WebRTC call-end cleanly, invokes onCallEnd for fallback recovery, and resets active session state', async () => {
    const handlers: Record<string, Function> = {};
    mockVapi.on.mockImplementation((event: string, handler: Function) => {
      handlers[event] = handler;
    });

    const onCallEnd = vi.fn();
    await manager.startCall({
      jobPosition: 'Full Stack Engineer',
      candidateName: 'Abhilash',
      questions: ['Explain REST APIs.'],
      onCallEnd,
    });

    expect(manager.isSessionActive()).toBe(true);
    handlers['call-end']?.();
    expect(onCallEnd).toHaveBeenCalledTimes(1);
    expect(manager.isSessionActive()).toBe(false);
    expect(manager.hasConfirmedAudioPlayback()).toBe(false);
  });

  it('Test 10: Merges cumulative SpeechRecognition updates and deduplicates repeated final transcripts', async () => {
    const cumulative1 = mergeCandidateTranscriptChunk('', 'Supervised learning uses', 'cumulative');
    const cumulative2 = mergeCandidateTranscriptChunk(cumulative1, 'Supervised learning uses labelled datasets', 'cumulative');
    const cumulative3 = mergeCandidateTranscriptChunk(cumulative2, 'and unsupervised learning finds hidden clusters', 'delta');

    expect(cumulative3).toBe('Supervised learning uses labelled datasets and unsupervised learning finds hidden clusters');

    const handlers: Record<string, Function> = {};
    mockVapi.on.mockImplementation((event: string, handler: Function) => {
      handlers[event] = handler;
    });
    const received: string[] = [];

    await manager.startCall({
      jobPosition: 'ML Engineer',
      candidateName: 'Abhilash',
      questions: ['What is Random Forest?'],
      onTranscript: (text, isUser) => {
        if (isUser) received.push(text);
      },
    });

    const msg = {
      type: 'transcript',
      role: 'user',
      transcriptType: 'final',
      transcript: 'Random Forest combines multiple decision trees.',
    };
    handlers['message']?.(msg);
    handlers['message']?.(msg);
    expect(received).toHaveLength(1);
  });

  it('Test 11: Handles empty/silence transcript gracefully without advancing interview', async () => {
    const emptyRes = await validateCandidateAnswer({
      question: 'What is Random Forest?',
      candidateAnswer: '   ',
      retryCount: 0,
    });
    expect(emptyRes.classification).toBe('EMPTY');
    expect(emptyRes.is_valid_answer).toBe(false);
    expect(emptyRes.should_advance).toBe(false);
    expect(emptyRes.retry_required).toBe(true);
  });

  it('Test 12: Persistent audio unlocker safely initializes and retains browser AudioContext & SpeechSynthesis priming', () => {
    resetPersistentAudioUnlockForTests();

    // Node/SSR check without window
    const ssrRes = unlockPersistentInterviewAudio();
    expect(ssrRes.unlocked).toBe(false);
    expect(getPersistentAudioContext()).toBeNull();

    // Mock browser window with suspended AudioContext + paused speechSynthesis
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    const bufferSourceStart = vi.fn();
    const fakeCtx: any = {
      state: 'suspended',
      destination: {},
      resume: vi.fn(() => {
        fakeCtx.state = 'running';
        return resumeSpy();
      }),
      close: closeSpy,
      createBuffer: vi.fn(() => ({})),
      createBufferSource: vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: bufferSourceStart,
      })),
      createGain: vi.fn(() => ({
        gain: { value: 1 },
        connect: vi.fn(),
      })),
    };

    const synthSpeakSpy = vi.fn();
    const synthResumeSpy = vi.fn();
    const prevWindow = (globalThis as any).window;
    const prevUtterance = (globalThis as any).SpeechSynthesisUtterance;

    try {
      (globalThis as any).SpeechSynthesisUtterance = class MockUtterance {
        text: string;
        volume = 1;
        rate = 1;
        constructor(t: string) {
          this.text = t;
        }
      };
      (globalThis as any).window = {
        AudioContext: function MockAudioContext() {
          return fakeCtx;
        },
        speechSynthesis: {
          paused: true,
          speaking: false,
          pending: false,
          getVoices: vi.fn(() => []),
          resume: synthResumeSpy,
          speak: synthSpeakSpy,
        },
      };

      const unlocked = unlockPersistentInterviewAudio();
      expect(unlocked.unlocked).toBe(true);
      expect(unlocked.speechPrimed).toBe(true);
      expect(isBrowserAudioUnlocked()).toBe(true);
      expect(getPersistentAudioContext()).toBe(fakeCtx);
      expect(resumeSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).not.toHaveBeenCalled();
      expect(bufferSourceStart).toHaveBeenCalledWith(0);
      expect(synthResumeSpy).toHaveBeenCalledTimes(1);
      expect(synthSpeakSpy).toHaveBeenCalledTimes(1);
    } finally {
      resetPersistentAudioUnlockForTests();
      (globalThis as any).window = prevWindow;
      (globalThis as any).SpeechSynthesisUtterance = prevUtterance;
    }
  });

  it('Test 13: Interview UI initializes audio synchronously on user action and never silently downgrades to Text Mode on mic denial', () => {
    const checklistSrc = fs.readFileSync(
      path.join(process.cwd(), 'components', 'PreInterviewChecklist.tsx'),
      'utf8'
    );
    const interviewPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app', 'interview', '[id]', 'page.tsx'),
      'utf8'
    );

    // PreInterviewChecklist must unlock persistent audio synchronously without closing ctx in 200ms
    expect(checklistSrc).toContain('unlockPersistentInterviewAudio()');
    expect(checklistSrc).not.toContain('ctx.close()');

    // startInterview and handleRetryVoiceConnection must call unlockPersistentInterviewAudio() synchronously
    expect(interviewPageSrc).toContain('unlockPersistentInterviewAudio();');

    // startInterview must return false in catch(micErr) without forcing textInputMode = true
    const micCatchMatch = interviewPageSrc.match(/catch \(micErr: any\) \{[\s\S]*?\n\s{8}\}/);
    expect(micCatchMatch).toBeTruthy();
    expect(micCatchMatch![0]).toContain('setTextInputMode(false)');
    expect(micCatchMatch![0]).not.toContain('setTextInputMode(true)');
    expect(micCatchMatch![0]).toContain('return false;');

    // SpeechRecognition not-allowed error must keep Voice Mode primary and surface Retry/ERROR instead of silently forcing text mode
    const sttErrorMatch = interviewPageSrc.match(/recognition\.onerror = \(event: any\) => \{[\s\S]*?\n\s{6}\};/);
    expect(sttErrorMatch).toBeTruthy();
    expect(sttErrorMatch![0]).not.toContain('setTextInputMode(true)');
    expect(sttErrorMatch![0]).toContain("updateConversationState('ERROR')");

    // Restoring session from sessionStorage must not force textInputMode = true
    expect(interviewPageSrc).not.toContain('const wantsTextFallback = candidateInfo.inputMode === \'text\' || textInputModeRef.current');
  });

  it('Test 14: Hardened heuristic rejects unrelated project-chatter for technical questions and classifies unclear audio cleanly', async () => {
    const unrelatedRes = await validateCandidateAnswer({
      question: 'What is Docker and how do containers work?',
      candidateAnswer: 'I love learning new programming languages and building small software projects in my free time.',
      jobPosition: 'DevOps Engineer',
      retryCount: 0,
    });
    expect(unrelatedRes.classification).toBe('IRRELEVANT');
    expect(unrelatedRes.validation_category).toBe('IRRELEVANT');
    expect(unrelatedRes.is_valid_answer).toBe(false);
    expect(unrelatedRes.should_advance).toBe(false);
    expect(unrelatedRes.retry_required).toBe(true);

    const unclearRes = await validateCandidateAnswer({
      question: 'What is Docker?',
      candidateAnswer: '[inaudible] muffled audio snippet',
      jobPosition: 'DevOps Engineer',
      retryCount: 0,
    });
    expect(unclearRes.validation_category).toBe('UNCLEAR_AUDIO');
    expect(unclearRes.is_valid_answer).toBe(false);
    expect(unclearRes.should_advance).toBe(false);
    expect(unclearRes.spoken_response.toLowerCase()).toContain('repeat');
  });

  it('Test 15: Voice-first UI, RMS VAD, playback queue, and Vapi audio isolation invariants are enforced', () => {
    const checklistSrc = fs.readFileSync(
      path.join(process.cwd(), 'components', 'PreInterviewChecklist.tsx'),
      'utf8'
    );
    const interviewPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app', 'interview', '[id]', 'page.tsx'),
      'utf8'
    );

    // Text fallback checkbox removed from default pre-interview checklist; bottom bar has no Use Text button
    expect(checklistSrc).not.toContain('Use Text Input Fallback Mode (optional)');
    expect(interviewPageSrc).not.toContain("{textInputMode ? 'Use Voice' : 'Use Text'}");

    // Time-domain RMS VAD + persistent AudioContext preservation + single-speaker playback queue
    expect(interviewPageSrc).toContain('getByteTimeDomainData');
    expect(interviewPageSrc).toContain('playbackQueueRef');
    expect(interviewPageSrc).toContain('vapiVoiceManager.pauseRemoteAudio()');
    expect(interviewPageSrc).toContain('vapiVoiceManager.interruptAssistantSpeech()');
    expect(interviewPageSrc).toContain("questionRetryCountsRef.current['intro_followup']");
  });
});
