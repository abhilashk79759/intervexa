import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import { SAMPLE_CANDIDATE_PROFILE } from '../config/candidateProfile';
import { VapiVoiceManager } from '../services/vapiService';
import { dbService } from '../services/dbService';
import { signInterviewSessionToken } from '../services/interviewSessionTokenService';

describe('Candidate Introduction and Voice Interview Follow-Up Tests', () => {
  describe('1. Sample Candidate Profile Integrity', () => {
    it('contains Abhilash sample profile information matching specified candidate introduction', () => {
      expect(SAMPLE_CANDIDATE_PROFILE.fullname).toBe('Abhilash');
      expect(SAMPLE_CANDIDATE_PROFILE.email).toBe('abhilash@example.com');
      expect(SAMPLE_CANDIDATE_PROFILE.sampleIntroduction).toContain('Hello, my name is Abhilash');
      expect(SAMPLE_CANDIDATE_PROFILE.sampleIntroduction).toContain('Diploma in Electronics and Communication Engineering');
      expect(SAMPLE_CANDIDATE_PROFILE.sampleIntroduction).toContain('B.E. in Artificial Intelligence and Machine Learning');
      expect(SAMPLE_CANDIDATE_PROFILE.sampleIntroduction).toContain('ML-based mock interview and skill evaluation system');
    });
  });

  describe('2. Vapi startCall Human Interviewer Greeting and Turn-Taking', () => {
    let mockVapiInstance: any;
    let manager: VapiVoiceManager;

    beforeEach(() => {
      mockVapiInstance = {
        removeAllListeners: vi.fn(),
        on: vi.fn(),
        start: vi.fn().mockResolvedValue({ id: 'call-vapi-test' }),
        stop: vi.fn(),
        say: vi.fn(),
        setMuted: vi.fn(),
      };

      manager = new VapiVoiceManager();
      (manager as any).vapi = mockVapiInstance;
      (manager as any).isCallActive = false;
      (manager as any).isStarting = false;
    });

    it('starts by greeting the candidate and asking them to briefly introduce themselves', async () => {
      await manager.startCall({
        jobPosition: 'Machine Learning Engineer',
        candidateName: 'Abhilash',
        questions: ['What is the difference between supervised and unsupervised learning?'],
      });

      expect(mockVapiInstance.start).toHaveBeenCalledTimes(1);
      const startArg = mockVapiInstance.start.mock.calls[0];
      const config = startArg.length > 1 ? startArg[1] : startArg[0];

      // Verifies firstMessage greeting and intro question
      expect(config.firstMessage).toBeDefined();
      expect(config.firstMessage).toContain('Abhilash');
      expect(config.firstMessage).toContain('Machine Learning Engineer');
      expect(config.firstMessage).toContain('could you briefly introduce yourself?');

      // Verifies turn-taking configuration (patient listening plan)
      expect(config.startSpeakingPlan.waitSeconds).toBe(1.2);
      expect(config.startSpeakingPlan.smartEndpointingEnabled).toBe(true);
      expect(config.stopSpeakingPlan.voiceSeconds).toBe(0.35);
    });
  });

  describe('3. POST /api/interview/analyze-answer LLM & Heuristic Analysis', () => {
    let interviewId: string;
    let ivToken: string;

    beforeEach(async () => {
      interviewId = uuidv4();
      await dbService.createInterview({
        interview_id: interviewId,
        userEmail: 'recruiter@example.com',
        jobPosition: 'AI and ML Engineer',
        jobDescription: 'Build ML evaluation systems.',
        duration: '15 mins',
        type: 'Technical',
        questionList: ['Could you briefly introduce yourself?'],
        created_at: new Date().toISOString(),
        link_expiry: new Date(Date.now() + 86400000).toISOString(),
      });
      ivToken = signInterviewSessionToken({
        interviewId,
        candidateEmail: 'abhilash@example.com',
      });
    });

    it('analyzes Abhilash sample introduction and generates a grounded follow-up on the ML mock interview project', async () => {
      const sampleText = SAMPLE_CANDIDATE_PROFILE.sampleIntroduction;

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': ivToken,
        },
        body: JSON.stringify({
          interview_id: interviewId,
          candidateEmail: 'abhilash@example.com',
          candidateAnswer: sampleText,
          question: 'Could you briefly introduce yourself?',
          jobPosition: 'AI and ML Engineer',
          candidateName: 'Abhilash',
          isIntroduction: true,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.acknowledgment).toBeTruthy();
      expect(data.acknowledgment.toLowerCase()).toMatch(/good|see|thank|impressive|meet you/);

      // Follow-up question must be grounded in Abhilash's actual text (ML mock interview system or AI/ML)
      expect(data.followUpQuestion).toBeTruthy();
      const followUpLower = data.followUpQuestion.toLowerCase();
      const referencesAnswerContent =
        followUpLower.includes('mock interview') ||
        followUpLower.includes('machine learning') ||
        followUpLower.includes('architecture') ||
        followUpLower.includes('project') ||
        followUpLower.includes('evaluation') ||
        followUpLower.includes('system');

      expect(referencesAnswerContent).toBe(true);
      expect(data.detectedTopics.length).toBeGreaterThan(0);
    });

    it('does NOT hardcode Abhilash information: generates custom follow-up for a different candidate', async () => {
      const otherCandidateIntro =
        'Hi, I am Sarah. I have been building distributed microservices using Go and PostgreSQL for 4 years, and led backend data migrations.';
      const sarahToken = signInterviewSessionToken({
        interviewId,
        candidateEmail: 'sarah@example.com',
      });

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': sarahToken,
        },
        body: JSON.stringify({
          interview_id: interviewId,
          candidateEmail: 'sarah@example.com',
          candidateAnswer: otherCandidateIntro,
          question: 'Could you briefly introduce yourself?',
          jobPosition: 'Backend Engineer',
          candidateName: 'Sarah',
          isIntroduction: true,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);

      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.acknowledgment).toBeTruthy();
      // Must NOT claim Sarah built an ML mock interview system or has a Diploma in ECE!
      expect(data.followUpQuestion).not.toContain('Diploma in Electronics');
      expect(data.followUpQuestion).not.toContain('ECE');
      expect(data.acknowledgment).not.toContain('Abhilash');
    });

    it('handles empty or whitespace input with HTTP 400 validation error', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': ivToken,
        },
        body: JSON.stringify({
          interview_id: interviewId,
          candidateAnswer: '   ',
          question: 'Could you briefly introduce yourself?',
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toBeTruthy();
    });
  });
});
