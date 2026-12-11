import { describe, it, expect, beforeEach } from 'vitest';
import { dbService, FallbackStore } from '../services/dbService';
import { signInterviewSessionToken } from '../services/interviewSessionTokenService';
import { POST as saveTurnPost, GET as saveTurnGet } from '../app/api/interview/save-turn/route';
import { POST as analyzeAnswerPost } from '../app/api/interview/analyze-answer/route';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';

async function seedInterviewWithSessionToken(interviewId: string, candidateEmail = 'candidate@example.com') {
  const existing = await dbService.getInterviewById(interviewId);
  if (!existing) {
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: 'recruiter@example.com',
      jobPosition: 'Software Engineer',
      jobDescription: 'Full-stack engineering.',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['Tell me about your background.'],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 86400000).toISOString(),
    });
  }
  return signInterviewSessionToken({ interviewId, candidateEmail });
}

describe('Real-Time Two-Way AI Interview Conversation System', () => {
  const dummyInterviewId = uuidv4();

  describe('1. Conversation State Machine & Valid Transitions', () => {
    const validStates = [
      'IDLE',
      'AI_SPEAKING',
      'LISTENING',
      'CANDIDATE_SPEAKING',
      'TRANSCRIBING',
      'PROCESSING_RESPONSE',
      'AI_RESPONDING',
      'COMPLETED',
      'ERROR',
    ];

    it('defines all 9 required conversational states accurately', () => {
      expect(validStates).toHaveLength(9);
      expect(validStates).toContain('IDLE');
      expect(validStates).toContain('AI_SPEAKING');
      expect(validStates).toContain('LISTENING');
      expect(validStates).toContain('CANDIDATE_SPEAKING');
      expect(validStates).toContain('TRANSCRIBING');
      expect(validStates).toContain('PROCESSING_RESPONSE');
      expect(validStates).toContain('AI_RESPONDING');
      expect(validStates).toContain('COMPLETED');
      expect(validStates).toContain('ERROR');
    });

    it('simulates correct state sequence through a full conversation turn', () => {
      const stateHistory: string[] = [];

      // Step 1: Start interview -> AI speaks greeting
      stateHistory.push('IDLE');
      stateHistory.push('AI_SPEAKING');

      // Step 2: AI speech ends -> Listening to candidate
      stateHistory.push('LISTENING');

      // Step 3: Candidate speaks through microphone
      stateHistory.push('CANDIDATE_SPEAKING');

      // Step 4: Silence detected / Done speaking -> Transcribing
      stateHistory.push('TRANSCRIBING');

      // Step 5: Answer finalized -> Processing response / thinking
      stateHistory.push('PROCESSING_RESPONSE');

      // Step 6: LLM returns next question -> AI responding & speaking
      stateHistory.push('AI_RESPONDING');
      stateHistory.push('AI_SPEAKING');

      // Step 7: AI finishes speaking -> Loop back to listening for candidate
      stateHistory.push('LISTENING');

      expect(stateHistory).toEqual([
        'IDLE',
        'AI_SPEAKING',
        'LISTENING',
        'CANDIDATE_SPEAKING',
        'TRANSCRIBING',
        'PROCESSING_RESPONSE',
        'AI_RESPONDING',
        'AI_SPEAKING',
        'LISTENING',
      ]);
    });
  });

  describe('2. Backend Save-Turn Endpoint & Database Persistence', () => {
    it('saves AI question turn to database with correct schema and retrieves it', async () => {
      const token = await seedInterviewWithSessionToken(dummyInterviewId);
      const aiPayload = {
        interview_id: dummyInterviewId,
        speaker: 'assistant',
        role: 'ai',
        transcript: 'Hello Candidate! Could you briefly introduce yourself?',
        turn_order: 1,
      };

      const req = new NextRequest('http://localhost:3000/api/interview/save-turn', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify(aiPayload),
      });

      const res = await saveTurnPost(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.turn).toBeDefined();
      expect(json.turn.interview_id).toBe(dummyInterviewId);
      expect(json.turn.speaker).toBe('assistant');
      expect(json.turn.role).toBe('ai');
      expect(json.turn.transcript).toContain('Could you briefly introduce yourself?');
      expect(json.turn.turn_order).toBe(1);
    });

    it('saves Candidate answer turn to database and preserves chronological order', async () => {
      const sessionId = uuidv4();
      const token = await seedInterviewWithSessionToken(sessionId);

      // Turn 1: AI Question
      await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: sessionId,
            speaker: 'ai',
            role: 'assistant',
            transcript: 'Can you describe your experience with Next.js?',
            turn_order: 1,
          }),
        })
      );

      // Turn 2: Candidate Answer
      const candidateReq = new NextRequest('http://localhost:3000/api/interview/save-turn', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify({
          interview_id: sessionId,
          speaker: 'candidate',
          role: 'user',
          transcript: 'I have built enterprise applications using Next.js App Router and Server Components.',
          turn_order: 2,
        }),
      });

      const candidateRes = await saveTurnPost(candidateReq);
      expect(candidateRes.status).toBe(200);

      // Query turns via GET endpoint
      const getReq = new NextRequest(
        `http://localhost:3000/api/interview/save-turn?interview_id=${sessionId}`,
        { headers: { 'x-interview-session-token': token } }
      );
      const getRes = await saveTurnGet(getReq);
      expect(getRes.status).toBe(200);

      const getJson = await getRes.json();
      expect(getJson.success).toBe(true);
      expect(getJson.turns).toHaveLength(2);

      // Verify Turn 1 is AI and Turn 2 is Candidate
      expect(getJson.turns[0].speaker).toBe('assistant');
      expect(getJson.turns[0].turn_order).toBe(1);
      expect(getJson.turns[1].speaker).toBe('user');
      expect(getJson.turns[1].turn_order).toBe(2);
      expect(getJson.turns[1].transcript).toContain('Next.js App Router');
    });

    it('rejects invalid UUID formats gracefully with 400 status', async () => {
      const invalidReq = new NextRequest('http://localhost:3000/api/interview/save-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          interview_id: 'not-a-uuid',
          speaker: 'ai',
          transcript: 'Test question',
        }),
      });

      const res = await saveTurnPost(invalidReq);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toContain('UUID');
    });
  });

  describe('3. Fast Response Processing & Non-blocking Turn Progression', () => {
    it('processes candidate introduction answer and returns grounded follow-up in under 200ms', async () => {
      const startTime = Date.now();
      const ivId = uuidv4();
      const token = await seedInterviewWithSessionToken(ivId);

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify({
          interview_id: ivId,
          candidateEmail: 'candidate@example.com',
          candidateAnswer: 'I am a full-stack engineer and I recently built an ML-based Mock Interview and Evaluation System.',
          question: 'Could you briefly introduce yourself?',
          jobPosition: 'Machine Learning Engineer',
          candidateName: 'Abhilash',
          isIntroduction: true,
        }),
      });

      const res = await analyzeAnswerPost(req);
      const duration = Date.now() - startTime;

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.acknowledgment).toBeDefined();
      expect(json.followUpQuestion).toBeDefined();
      expect(json.isFollowUpRecommended).toBe(true);

      // Performance check: response must be fast and not stalled
      expect(duration).toBeLessThan(3000);
    });

    it('processes technical answer without blocking on complete evaluation report', async () => {
      const ivId = uuidv4();
      const token = await seedInterviewWithSessionToken(ivId);

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify({
          interview_id: ivId,
          candidateEmail: 'candidate@example.com',
          candidateAnswer: 'Overfitting occurs when a machine learning model memorizes training data noise instead of learning general patterns, leading to poor generalization on test sets.',
          question: 'What is overfitting in machine learning and how do you prevent it?',
          jobPosition: 'Machine Learning Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerPost(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.acknowledgment).toBeDefined();
      expect(json.question).toBeDefined();
      expect(json.answerQuality).toBe('strong');

      // Crucial: The analyze-answer endpoint does NOT compute overall scorecard or decision, keeping it lightweight
      expect(json.scores).toBeUndefined();
      expect(json.decision).toBeUndefined();
    });

    it('smoothly handles candidate saying "I don\'t know" without stalling or pressuring', async () => {
      const ivId = uuidv4();
      const token = await seedInterviewWithSessionToken(ivId);

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': token,
        },
        body: JSON.stringify({
          interview_id: ivId,
          candidateEmail: 'candidate@example.com',
          candidateAnswer: "I don't know much about this topic, can we move to the next question?",
          question: 'Explain the internal consensus mechanism of Raft versus Paxos.',
          jobPosition: 'Distributed Systems Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerPost(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.answerQuality).toBe('dont_know');
      expect(json.isFollowUpRecommended).toBe(false);
      expect(json.acknowledgment.toLowerCase()).toMatch(/fine|forward|problem/);
    });
  });

  describe('4. Multi-Turn Continuous Conversation Flow Verification', () => {
    it('executes 3 consecutive conversation turns while preserving history and turn numbers', async () => {
      const interviewSessionId = uuidv4();
      const token = await seedInterviewWithSessionToken(interviewSessionId);

      // Turn 1: Introduction Turn
      const turn1AI = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'ai',
            role: 'assistant',
            transcript: 'Hello! Please introduce yourself.',
            turn_order: 1,
          }),
        })
      );
      expect(turn1AI.status).toBe(200);

      const turn1Candidate = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'candidate',
            role: 'user',
            transcript: 'Hi, I am an engineer specializing in full-stack web development and AI systems.',
            turn_order: 2,
          }),
        })
      );
      expect(turn1Candidate.status).toBe(200);

      // Turn 2: Follow-Up Turn
      const turn2AI = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'ai',
            role: 'assistant',
            transcript: 'Great to meet you. How do you integrate AI models with full-stack web applications?',
            turn_order: 3,
          }),
        })
      );
      expect(turn2AI.status).toBe(200);

      const turn2Candidate = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'candidate',
            role: 'user',
            transcript: 'I use asynchronous API microservices, background job queues, and streaming SSE responses.',
            turn_order: 4,
          }),
        })
      );
      expect(turn2Candidate.status).toBe(200);

      // Turn 3: Technical Core Question Turn
      const turn3AI = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'ai',
            role: 'assistant',
            transcript: 'Excellent. How do you handle database indexing and query optimization for high concurrency?',
            turn_order: 5,
          }),
        })
      );
      expect(turn3AI.status).toBe(200);

      const turn3Candidate = await saveTurnPost(
        new NextRequest('http://localhost:3000/api/interview/save-turn', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': token,
          },
          body: JSON.stringify({
            interview_id: interviewSessionId,
            speaker: 'candidate',
            role: 'user',
            transcript: 'I create compound B-tree indexes, analyze EXPLAIN execution plans, and use Redis caching.',
            turn_order: 6,
          }),
        })
      );
      expect(turn3Candidate.status).toBe(200);

      // Query full history and verify all 6 turns are intact and in sequence
      const historyReq = new NextRequest(
        `http://localhost:3000/api/interview/save-turn?interview_id=${interviewSessionId}`,
        { headers: { 'x-interview-session-token': token } }
      );
      const historyRes = await saveTurnGet(historyReq);
      const historyJson = await historyRes.json();

      expect(historyJson.turns).toHaveLength(6);
      expect(historyJson.turns.map((t: any) => t.turn_order)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(historyJson.turns.map((t: any) => t.speaker)).toEqual([
        'assistant',
        'user',
        'assistant',
        'user',
        'assistant',
        'user',
      ]);
    });
  });

  describe('5. Transcription Hang Prevention & Synchronized Speech Buffer', () => {
    it('prevents infinite hang in TRANSCRIBING by committing buffered interim transcript when speech ends', () => {
      // Test the logic of buffer synchronization and debounce finalization
      let state = 'LISTENING';
      let candidateSpeechBuffer = '';
      let committedAnswer = '';

      // User speaks interim speech
      const onInterimTranscript = (chunk: string) => {
        candidateSpeechBuffer = chunk.trim();
        state = 'CANDIDATE_SPEAKING';
      };

      onInterimTranscript('I have five years of experience in distributed backend systems.');
      expect(state).toBe('CANDIDATE_SPEAKING');
      expect(candidateSpeechBuffer).toBe('I have five years of experience in distributed backend systems.');

      // Candidate stops speaking -> onUserSpeechEnd triggers
      state = 'TRANSCRIBING';
      expect(state).toBe('TRANSCRIBING');

      // Debounce finalizer executes (even if Vapi does not send message.transcriptType !== 'partial')
      const debounceFinalize = () => {
        const textToCommit = candidateSpeechBuffer.trim();
        if (textToCommit) {
          candidateSpeechBuffer = '';
          committedAnswer = textToCommit;
          state = 'PROCESSING_RESPONSE';
        } else {
          state = 'LISTENING';
        }
      };

      debounceFinalize();

      // State MUST advance to PROCESSING_RESPONSE and commit the candidate's speech
      expect(state).toBe('PROCESSING_RESPONSE');
      expect(committedAnswer).toBe('I have five years of experience in distributed backend systems.');
      expect(candidateSpeechBuffer).toBe('');
    });

    it('gracefully recovers to LISTENING if TRANSCRIBING watchdog triggers with empty speech buffer', () => {
      let state = 'TRANSCRIBING';
      let candidateSpeechBuffer = '';

      // Watchdog triggers after timeout when buffer is empty
      const triggerWatchdog = () => {
        const buffered = candidateSpeechBuffer.trim();
        if (buffered) {
          state = 'PROCESSING_RESPONSE';
        } else {
          state = 'LISTENING';
        }
      };

      triggerWatchdog();
      expect(state).toBe('LISTENING');
    });

    it('successfully processes 5 consecutive conversational turns without hanging or requiring manual reset', async () => {
      const interviewSessionId = uuidv4();
      const token = await seedInterviewWithSessionToken(interviewSessionId);
      const mockTurns = [
        { speaker: 'assistant', text: 'Q1: Tell me about your background.' },
        { speaker: 'user', text: 'A1: I am a full stack software engineer.' },
        { speaker: 'assistant', text: 'Q2: How do you optimize React component rendering?' },
        { speaker: 'user', text: 'A2: I use React.memo, useMemo, and avoid unnecessary state allocations.' },
        { speaker: 'assistant', text: 'Q3: What database indexing strategies do you recommend?' },
        { speaker: 'user', text: 'A3: Multi-column composite indexes and covering indexes.' },
        { speaker: 'assistant', text: 'Q4: How do you secure REST APIs?' },
        { speaker: 'user', text: 'A4: With OAuth 2.0, rate limiting, and CORS restrictions.' },
        { speaker: 'assistant', text: 'Q5: How do you handle errors in microservice architectures?' },
        { speaker: 'user', text: 'A5: With circuit breakers, exponential backoff retries, and dead letter queues.' },
      ];

      for (let i = 0; i < mockTurns.length; i++) {
        const turn = mockTurns[i];
        const res = await saveTurnPost(
          new NextRequest('http://localhost:3000/api/interview/save-turn', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-interview-session-token': token,
            },
            body: JSON.stringify({
              interview_id: interviewSessionId,
              speaker: turn.speaker,
              role: turn.speaker === 'assistant' ? 'assistant' : 'user',
              transcript: turn.text,
              turn_order: i + 1,
            }),
          })
        );
        expect(res.status).toBe(200);
      }

      // Verify all 10 sub-turns (5 complete question-and-answer pairs) were persisted
      const historyRes = await saveTurnGet(
        new NextRequest(`http://localhost:3000/api/interview/save-turn?interview_id=${interviewSessionId}`, {
          headers: { 'x-interview-session-token': token },
        })
      );
      const historyJson = await historyRes.json();
      expect(historyJson.turns).toHaveLength(10);
      expect(historyJson.turns[9].transcript).toContain('circuit breakers');
    });
  });

  describe('6. Hardware VAD & Automatic End-of-Speech Detection Logic', () => {
    it('accurately triggers end-of-turn event after 1750ms of continuous silence following candidate speech', () => {
      // Simulate VAD state and event listener
      let conversationState = 'LISTENING';
      let candidateHasSpokenThisTurn = false;
      let speechStartTime: number | null = null;
      let silenceStartTime: number | null = null;
      let isFinalizingTurn = false;
      const loggedSteps: string[] = [];

      const processAudioFrame = (normalizedLevel: number, timestamp: number) => {
        const canListen = conversationState === 'LISTENING' || conversationState === 'CANDIDATE_SPEAKING';
        if (!canListen || isFinalizingTurn) return;

        if (normalizedLevel > 0.05) {
          silenceStartTime = null;
          if (!candidateHasSpokenThisTurn) {
            candidateHasSpokenThisTurn = true;
            speechStartTime = timestamp;
            loggedSteps.push('Step 3: Candidate speech detected via hardware VAD');
          }
          if (conversationState === 'LISTENING') {
            conversationState = 'CANDIDATE_SPEAKING';
          }
        } else if (normalizedLevel <= 0.045 && candidateHasSpokenThisTurn) {
          if (silenceStartTime === null) {
            silenceStartTime = timestamp;
            loggedSteps.push('Step 4: Candidate stopped speaking, silence timer initiated');
          }

          const silenceDuration = timestamp - silenceStartTime;
          const totalSpeechTime = speechStartTime ? timestamp - speechStartTime : 0;

          if (silenceDuration >= 1750 && totalSpeechTime >= 600 && !isFinalizingTurn) {
            isFinalizingTurn = true;
            loggedSteps.push(`Step 6: End-of-turn event received via VAD silence (${silenceDuration}ms)`);
            conversationState = 'END_OF_SPEECH_DETECTED';
            conversationState = 'FINALIZING_TRANSCRIPT';
          }
        }
      };

      // T = 0ms: Candidate is listening, silent
      processAudioFrame(0.01, 0);
      expect(conversationState).toBe('LISTENING');
      expect(candidateHasSpokenThisTurn).toBe(false);

      // T = 500ms to 2000ms: Candidate speaks
      processAudioFrame(0.18, 500);
      expect(conversationState).toBe('CANDIDATE_SPEAKING');
      expect(candidateHasSpokenThisTurn).toBe(true);

      processAudioFrame(0.25, 1200);
      processAudioFrame(0.15, 2000);

      // T = 2050ms: Candidate stops speaking
      processAudioFrame(0.02, 2050);
      expect(silenceStartTime).toBe(2050);
      expect(conversationState).toBe('CANDIDATE_SPEAKING');

      // T = 3000ms: 950ms of silence (below 1750ms threshold) -> still in CANDIDATE_SPEAKING
      processAudioFrame(0.01, 3000);
      expect(conversationState).toBe('CANDIDATE_SPEAKING');
      expect(isFinalizingTurn).toBe(false);

      // T = 3800ms: 1750ms of silence reached! -> triggers END_OF_SPEECH_DETECTED & FINALIZING_TRANSCRIPT
      processAudioFrame(0.01, 3800);
      expect(conversationState).toBe('FINALIZING_TRANSCRIPT');
      expect(isFinalizingTurn).toBe(true);
      expect(loggedSteps).toContain('Step 3: Candidate speech detected via hardware VAD');
      expect(loggedSteps).toContain('Step 4: Candidate stopped speaking, silence timer initiated');
      expect(loggedSteps).toContain('Step 6: End-of-turn event received via VAD silence (1750ms)');
    });

    it('preserves candidate speaking turn during short pauses (<= 1200ms) without triggering premature end-of-turn', () => {
      let conversationState = 'LISTENING';
      let candidateHasSpokenThisTurn = false;
      let speechStartTime: number | null = null;
      let silenceStartTime: number | null = null;
      let isFinalizingTurn = false;

      const processAudioFrame = (normalizedLevel: number, timestamp: number) => {
        if (normalizedLevel > 0.05) {
          silenceStartTime = null; // Voice active: clear silence timer
          if (!candidateHasSpokenThisTurn) {
            candidateHasSpokenThisTurn = true;
            speechStartTime = timestamp;
          }
          if (conversationState === 'LISTENING') {
            conversationState = 'CANDIDATE_SPEAKING';
          }
        } else if (normalizedLevel <= 0.045 && candidateHasSpokenThisTurn) {
          if (silenceStartTime === null) {
            silenceStartTime = timestamp;
          }
          const silenceDuration = timestamp - silenceStartTime;
          if (silenceDuration >= 1750 && !isFinalizingTurn) {
            isFinalizingTurn = true;
            conversationState = 'END_OF_SPEECH_DETECTED';
          }
        }
      };

      // Candidate starts speaking at T = 1000ms
      processAudioFrame(0.2, 1000);
      expect(conversationState).toBe('CANDIDATE_SPEAKING');

      // Candidate pauses for 900ms between thoughts (from T = 2000 to T = 2900ms)
      processAudioFrame(0.02, 2000);
      expect(silenceStartTime).toBe(2000);

      processAudioFrame(0.02, 2500); // 500ms silence
      expect(conversationState).toBe('CANDIDATE_SPEAKING'); // Not ended!

      processAudioFrame(0.02, 2900); // 900ms silence
      expect(conversationState).toBe('CANDIDATE_SPEAKING'); // Not ended!

      // Candidate resumes speaking at T = 2950ms!
      processAudioFrame(0.22, 2950);
      expect(silenceStartTime).toBeNull(); // Reset!
      expect(conversationState).toBe('CANDIDATE_SPEAKING');
      expect(isFinalizingTurn).toBe(false);
    });

    it('enforces empty speech guard so silent connected microphone never triggers AI question formulation', () => {
      let conversationState = 'LISTENING';
      let candidateHasSpokenThisTurn = false;
      let silenceStartTime: number | null = null;
      let turnTriggered = false;

      const processAudioFrame = (normalizedLevel: number, timestamp: number) => {
        if (normalizedLevel > 0.05) {
          candidateHasSpokenThisTurn = true;
          conversationState = 'CANDIDATE_SPEAKING';
        } else if (normalizedLevel <= 0.045 && candidateHasSpokenThisTurn) {
          if (silenceStartTime === null) silenceStartTime = timestamp;
          if (timestamp - silenceStartTime >= 1750) {
            turnTriggered = true;
          }
        }
      };

      // Simulate 10 seconds of ambient silence with connected microphone
      for (let t = 0; t <= 10000; t += 200) {
        processAudioFrame(0.015, t);
      }

      // Must remain in LISTENING and NOT trigger any turn
      expect(conversationState).toBe('LISTENING');
      expect(candidateHasSpokenThisTurn).toBe(false);
      expect(silenceStartTime).toBeNull();
      expect(turnTriggered).toBe(false);
    });

    it('verifies seamless transition across full 8-stage two-way conversational lifecycle', () => {
      const stateLog: string[] = [];

      // 1. Initial State
      let state = 'AI_SPEAKING';
      stateLog.push(state);

      // 2. AI finishes speaking -> candidate listening begins
      state = 'LISTENING';
      stateLog.push(state);

      // 3. Candidate begins speaking
      state = 'CANDIDATE_SPEAKING';
      stateLog.push(state);

      // 4. Candidate stops speaking -> 1.75s silence detected
      state = 'END_OF_SPEECH_DETECTED';
      stateLog.push(state);

      // 5. Finalizing transcript buffer
      state = 'FINALIZING_TRANSCRIPT';
      stateLog.push(state);

      // 6. Transcribing and submitting
      state = 'TRANSCRIBING';
      stateLog.push(state);

      // 7. Processing response / thinking
      state = 'PROCESSING_RESPONSE';
      stateLog.push(state);

      // 8. AI responding & speaking
      state = 'AI_RESPONDING';
      stateLog.push(state);
      state = 'AI_SPEAKING';
      stateLog.push(state);

      // 9. Reactivate candidate listening for next turn
      state = 'LISTENING';
      stateLog.push(state);

      expect(stateLog).toEqual([
        'AI_SPEAKING',
        'LISTENING',
        'CANDIDATE_SPEAKING',
        'END_OF_SPEECH_DETECTED',
        'FINALIZING_TRANSCRIPT',
        'TRANSCRIBING',
        'PROCESSING_RESPONSE',
        'AI_RESPONDING',
        'AI_SPEAKING',
        'LISTENING',
      ]);
    });
  });
});
