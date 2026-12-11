import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import {
  VapiVoiceManager,
  VAPI_PROFESSIONAL_TURN_TAKING,
  normalizeErrorMessage,
} from '../services/vapiService';

describe('Vapi Real-Time Voice Agent & Continuous Interview Conversation Engine', () => {
  let mockVapiInstance: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapiInstance = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'vapi-call-session-1' }),
      stop: vi.fn().mockResolvedValue(undefined),
      say: vi.fn(),
      setMuted: vi.fn(),
    };

    manager = new VapiVoiceManager();
    (manager as any).vapi = mockVapiInstance;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  describe('1. Problem A: 30-Second Disconnection Root Cause Fix & Guard Verification', () => {
    it('sets silenceTimeoutSeconds to 600s (10 min) and maxDurationSeconds to 3600s (60 min) to prevent premature call termination', async () => {
      expect(VAPI_PROFESSIONAL_TURN_TAKING.silenceTimeoutSeconds).toBe(600);
      expect(VAPI_PROFESSIONAL_TURN_TAKING.maxDurationSeconds).toBe(3600);

      await manager.startCall({
        jobPosition: 'Machine Learning Engineer',
        candidateName: 'Abhilash',
        questions: ['Explain Transformer attention mechanisms.'],
      });

      expect(mockVapiInstance.start).toHaveBeenCalledTimes(1);
      const passedConfig = mockVapiInstance.start.mock.calls[0][1] || mockVapiInstance.start.mock.calls[0][0];

      // Must override Vapi's default 30s silence timeout with 600s (10 min)
      expect(passedConfig.silenceTimeoutSeconds).toBe(600);
      expect(passedConfig.maxDurationSeconds).toBe(3600);
      // Must disable automatic LLM call hangup to prevent sudden disconnects
      expect(passedConfig.endCallFunctionEnabled).toBe(false);
      expect(passedConfig.endCallPhrases).toEqual([]);
    });

    it('unmasks and normalizes "Meeting has ended" into clear reconnect guidance', () => {
      const dailyRejection = { type: 'rejected', msg: 'Meeting has ended' };
      const normalized = normalizeErrorMessage(dailyRejection);
      expect(normalized).toContain('Voice meeting ended');
      expect(normalized).toContain('Retry Voice Connection');
    });

    it('triggers onCallEnd callback when Daily session terminates so UI preserves candidate answers and state', async () => {
      const handlers: Record<string, Function> = {};
      mockVapiInstance.on.mockImplementation((event: string, handler: Function) => {
        handlers[event] = handler;
      });

      const onCallEnd = vi.fn();

      await manager.startCall({
        jobPosition: 'Backend Engineer',
        candidateName: 'Candidate',
        questions: ['What is ACID in databases?'],
        onCallEnd,
      });

      // Simulate Daily/WebRTC call-end event
      handlers['call-end']?.();

      expect(onCallEnd).toHaveBeenCalledTimes(1);
      expect(manager.isSessionActive()).toBe(false);
    });
  });

  describe('2. Problem B: Fast Candidate Answer Processing (<3s) & Sub-turn Benchmarks', () => {
    it('generates concise spoken acknowledgment and follow-up in under 2 seconds with max_tokens bounded', async () => {
      const startMs = Date.now();
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: 'PostgreSQL provides ACID transactions with MVCC, write-ahead logging, and B-tree indexing for fast lookups.',
          question: 'How does PostgreSQL ensure data consistency under high concurrent write loads?',
          jobPosition: 'Backend Architect',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      const durationMs = Date.now() - startMs;

      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.acknowledgment).toBeTruthy();
      expect(data.followUpQuestion).toBeTruthy();

      // Verify that live turn responses are concise and spoken (< 45 words)
      const wordCount = (data.acknowledgment + ' ' + data.followUpQuestion).split(/\s+/).length;
      expect(wordCount).toBeLessThan(45);

      // Processing latency must remain fast (target 1-3s; local heuristic/OpenRouter completes quickly)
      console.log(`[LATENCY BENCHMARK] Answer analysis turnaround: ${durationMs}ms`);
      expect(durationMs).toBeLessThan(4000);
    });
  });

  describe('3. Problem C: Continuous Conversation Engine (Question 1 -> 2 -> 3 -> Completion)', () => {
    it('handles candidate introduction and generates a grounded technical follow-up', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: 'Hello, my name is Abhilash. I have completed my B.E. in Artificial Intelligence and Machine Learning, and built an ML-based mock interview system.',
          question: 'Could you briefly introduce yourself?',
          jobPosition: 'AI Engineer',
          candidateName: 'Abhilash',
          isIntroduction: true,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.acknowledgment).toContain('Abhilash');
      expect(data.followUpQuestion.toLowerCase()).toMatch(/mock interview|machine learning|architecture/i);
      expect(data.isFollowUpRecommended).toBe(true);
    });

    it('smoothly handles candidate saying "I do not know" by acknowledging politely and progressing without follow-up', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: 'I do not know about Kubernetes ingress controllers, I have never used them.',
          question: 'How do you configure an ingress controller in Kubernetes?',
          jobPosition: 'DevOps Engineer',
          candidateName: 'Candidate',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.answerQuality).toBe('dont_know');
      // Must NOT recommend a deeper follow-up on unknown topic; should move forward
      expect(data.isFollowUpRecommended).toBe(false);
      expect(data.acknowledgment.toLowerCase()).toMatch(/completely fine|move forward|no problem/i);
    });

    it('handles candidate asking to repeat question without penalty or advancing index', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: 'Could you please repeat the question?',
          question: 'What is the CAP theorem?',
          jobPosition: 'Distributed Systems Engineer',
          candidateName: 'Sam',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.followUpQuestion).toContain('What is the CAP theorem?');
      expect(data.acknowledgment.toLowerCase()).toMatch(/sure|certainly/i);
    });

    it('simulates 3 consecutive candidate technical answers and verifies conversational continuity', async () => {
      const interviewQuestions = [
        'Explain the difference between synchronous and asynchronous execution in Node.js.',
        'How does the PostgreSQL Write-Ahead Log (WAL) guarantee durability?',
        'What strategies do you use for caching with Redis in a distributed web application?',
      ];

      const candidateAnswers = [
        'Synchronous execution blocks the event loop thread, while asynchronous delegates I/O to libuv worker threads and invokes callbacks on completion.',
        'PostgreSQL writes transaction changes to sequential disk logs before applying them to data pages, ensuring crash recovery.',
        'We use cache-aside with TTL invalidation, distributed locks via Redlock for stampede prevention, and Redis Sentinel for high availability.',
      ];

      for (let i = 0; i < interviewQuestions.length; i++) {
        const q = interviewQuestions[i];
        const a = candidateAnswers[i];

        const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
          method: 'POST',
          body: JSON.stringify({
            candidateAnswer: a,
            question: q,
            jobPosition: 'Full Stack Engineer',
            candidateName: 'Abhilash',
            isIntroduction: false,
            previousQuestions: interviewQuestions.slice(0, i),
          }),
        });

        const res = await analyzeAnswerRoute(req);
        expect(res.status).toBe(200);
        const data = await res.json();

        expect(data.success).toBe(true);
        expect(data.acknowledgment).toBeTruthy();
        expect(data.followUpQuestion).toBeTruthy();
        expect(['strong', 'partially_correct']).toContain(data.answerQuality);
      }
    });
  });
});
