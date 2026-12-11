import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  validateCandidateAnswer,
  evaluateWithHeuristic,
  isGreetingResponse,
  isEmptyResponse,
  isUncertainResponse,
} from '../services/answerValidationService';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import { POST as candidateSubmitRoute } from '../app/api/candidate/submit/route';
import { dbService } from '../services/dbService';
import { signInterviewSessionToken } from '../services/interviewSessionTokenService';
import { v4 as uuidv4 } from 'uuid';
import { NextRequest } from 'next/server';

describe('Intelligent AI Answer Validation and Accuracy-Based Evaluation', () => {
  describe('Deterministic Classification Helpers', () => {
    it('accurately identifies greeting patterns', () => {
      expect(isGreetingResponse('Hello')).toBe(true);
      expect(isGreetingResponse('Hello?')).toBe(true);
      expect(isGreetingResponse('Hi')).toBe(true);
      expect(isGreetingResponse('Good morning')).toBe(true);
      expect(isGreetingResponse('Can you hear me')).toBe(true);
      expect(isGreetingResponse('Am I audible?')).toBe(true);
      expect(isGreetingResponse('Binary search divides the search space in half.')).toBe(false);
    });

    it('accurately identifies empty responses', () => {
      expect(isEmptyResponse('')).toBe(true);
      expect(isEmptyResponse('   ')).toBe(true);
      expect(isEmptyResponse('...')).toBe(true);
      expect(isEmptyResponse('[inaudible]')).toBe(true);
      expect(isEmptyResponse('A valid answer')).toBe(false);
    });

    it('accurately identifies uncertain/skip responses', () => {
      expect(isUncertainResponse("I don't know")).toBe(true);
      expect(isUncertainResponse('I do not know')).toBe(true);
      expect(isUncertainResponse('Not sure, can we skip this?')).toBe(true);
      expect(isUncertainResponse('I have never used that library')).toBe(true);
      expect(isUncertainResponse('I know this topic well')).toBe(false);
    });
  });

  describe('The 8 Mandated Benchmark Test Cases', () => {
    // TEST 1: Question: "Why do you want to become a software engineer?", Answer: "Hello."
    it('TEST 1: rejects "Hello." for career motivation question as GREETING with 0/10 and retry', async () => {
      const res = await validateCandidateAnswer({
        question: 'Why do you want to become a software engineer?',
        candidateAnswer: 'Hello.',
        retryCount: 0,
      });

      expect(res.classification).toBe('GREETING');
      expect(res.relevance_score).toBe(0);
      expect(res.correctness_score).toBe(0);
      expect(res.completeness_score).toBe(0);
      expect(res.reasoning_score).toBe(0);
      expect(res.final_score).toBe(0);
      expect(res.is_valid_answer).toBe(false);
      expect(res.should_advance).toBe(false);
      expect(res.retry_required).toBe(true);
      expect(res.next_action).toBe('REPEAT_QUESTION');
    });

    // TEST 2: Question: "Explain database normalization.", Answer: "Hi."
    it('TEST 2: rejects "Hi." for technical normalization question as GREETING with 0/10 and retry', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain database normalization.',
        candidateAnswer: 'Hi.',
        retryCount: 0,
      });

      expect(res.classification).toBe('GREETING');
      expect(res.final_score).toBe(0);
      expect(res.is_valid_answer).toBe(false);
      expect(res.should_advance).toBe(false);
      expect(res.retry_required).toBe(true);
    });

    // TEST 3: Question: "What is machine learning?", Answer: "It is a method where computers learn patterns from data."
    it('TEST 3: accepts correct definition of machine learning as RELEVANT with high accuracy scores', async () => {
      const res = await validateCandidateAnswer({
        question: 'What is machine learning?',
        candidateAnswer: 'It is a method where computers learn patterns from data.',
        retryCount: 0,
      });

      expect(res.classification).toBe('RELEVANT');
      expect(res.relevance_score).toBeGreaterThanOrEqual(2);
      expect(res.correctness_score).toBeGreaterThanOrEqual(2);
      expect(res.final_score).toBeGreaterThanOrEqual(6);
      expect(res.is_valid_answer).toBe(true);
      expect(res.should_advance).toBe(true);
      expect(res.retry_required).toBe(false);
    });

    // TEST 4: Question: "Explain binary search.", Answer: "Binary search is a sorting algorithm."
    it('TEST 4: catches misconception for binary search as INCORRECT with 0 correctness and capped score <= 4', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain binary search.',
        candidateAnswer: 'Binary search is a sorting algorithm.',
        retryCount: 0,
      });

      expect(res.classification).toBe('INCORRECT');
      expect(res.correctness_score).toBe(0);
      expect(res.final_score).toBeLessThanOrEqual(4);
      expect(res.feedback.toLowerCase()).toContain('sorting');
    });

    // TEST 5: Question: "Explain operating systems.", Answer: "An operating system manages computer hardware and software resources."
    it('TEST 5: accepts valid explanation of operating systems as RELEVANT with high accuracy', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain operating systems.',
        candidateAnswer: 'An operating system manages computer hardware and software resources.',
        retryCount: 0,
      });

      expect(res.classification).toBe('RELEVANT');
      expect(res.relevance_score).toBeGreaterThanOrEqual(2);
      expect(res.correctness_score).toBeGreaterThanOrEqual(2);
      expect(res.final_score).toBeGreaterThanOrEqual(6);
      expect(res.is_valid_answer).toBe(true);
      expect(res.should_advance).toBe(true);
    });

    // TEST 6: Question: "Explain DBMS normalization.", Answer: "I like cricket."
    it('TEST 6: rejects off-topic answer "I like cricket." as IRRELEVANT with 0/10 and retry', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain DBMS normalization.',
        candidateAnswer: 'I like cricket.',
        retryCount: 0,
      });

      expect(res.classification).toBe('IRRELEVANT');
      expect(res.relevance_score).toBe(0);
      expect(res.correctness_score).toBe(0);
      expect(res.completeness_score).toBe(0);
      expect(res.reasoning_score).toBe(0);
      expect(res.final_score).toBe(0);
      expect(res.is_valid_answer).toBe(false);
      expect(res.should_advance).toBe(false);
      expect(res.retry_required).toBe(true);
    });

    // TEST 7: Question: "Explain polymorphism.", Answer: "It allows objects to take different forms."
    it('TEST 7: accepts accurate explanation of polymorphism as RELEVANT with high marks', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain polymorphism.',
        candidateAnswer: 'It allows objects to take different forms.',
        retryCount: 0,
      });

      expect(res.classification).toBe('RELEVANT');
      expect(res.correctness_score).toBeGreaterThanOrEqual(2);
      expect(res.final_score).toBeGreaterThanOrEqual(6);
      expect(res.is_valid_answer).toBe(true);
      expect(res.should_advance).toBe(true);
    });

    // TEST 8: Question: "Explain recursion.", Answer: "I don't know."
    it('TEST 8: classifies "I don\'t know." as UNCERTAIN with 0/10 but advances without trapping candidate', async () => {
      const res = await validateCandidateAnswer({
        question: 'Explain recursion.',
        candidateAnswer: "I don't know.",
        retryCount: 0,
      });

      expect(res.classification).toBe('UNCERTAIN');
      expect(res.final_score).toBe(0);
      expect(res.is_valid_answer).toBe(true);
      expect(res.should_advance).toBe(true);
      expect(res.retry_required).toBe(false);
      expect(res.next_action).toBe('ADVANCE');
    });
  });

  describe('Retry Mechanism and Infinite Loop Prevention', () => {
    it('prompts candidate on attempt 1, warns/clarifies on attempt 2, and skips on attempt 3 without infinite loop', async () => {
      const question = 'Describe your experience with distributed caching.';

      // Attempt 1 (retryCount = 0): invalid answer
      const attempt1 = await validateCandidateAnswer({
        question,
        candidateAnswer: 'Hello?',
        retryCount: 0,
      });
      expect(attempt1.classification).toBe('GREETING');
      expect(attempt1.should_advance).toBe(false);
      expect(attempt1.retry_required).toBe(true);
      expect(attempt1.next_action).toBe('REPEAT_QUESTION');

      // Attempt 2 (retryCount = 1): second invalid answer
      const attempt2 = await validateCandidateAnswer({
        question,
        candidateAnswer: 'Can you hear me?',
        retryCount: 1,
      });
      expect(attempt2.classification).toBe('GREETING');
      expect(attempt2.should_advance).toBe(false);
      expect(attempt2.retry_required).toBe(true);

      // Attempt 3 (retryCount = 2): third consecutive invalid answer -> SKIP_QUESTION, should_advance: true
      const attempt3 = await validateCandidateAnswer({
        question,
        candidateAnswer: 'Hi there',
        retryCount: 2,
      });
      expect(attempt3.classification).toBe('GREETING');
      expect(attempt3.should_advance).toBe(true);
      expect(attempt3.retry_required).toBe(false);
      expect(attempt3.next_action).toBe('SKIP_QUESTION');
      expect(attempt3.final_score).toBe(0);
    });
  });

  describe('POST /api/interview/analyze-answer API Endpoint Validation', () => {
    let validInterviewId: string;
    let validSessionToken: string;

    beforeEach(async () => {
      validInterviewId = uuidv4();
      await dbService.createInterview({
        interview_id: validInterviewId,
        userEmail: 'recruiter@company.com',
        jobPosition: 'Project Manager',
        jobDescription: 'Lead agile projects.',
        duration: '15 mins',
        type: 'Technical',
        questionList: ['Explain database normalization.'],
        created_at: new Date().toISOString(),
        link_expiry: new Date(Date.now() + 86400000).toISOString(),
      });
      validSessionToken = signInterviewSessionToken({
        interviewId: validInterviewId,
        candidateEmail: 'candidate@example.com',
      });
    });

    it('returns is_valid_answer: false and should_advance: false when candidate says "Hello"', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': validSessionToken,
        },
        body: JSON.stringify({
          interview_id: validInterviewId,
          candidateEmail: 'candidate@example.com',
          question: 'Can you describe your motivation for pursuing a career in project management?',
          candidateAnswer: 'Hello?',
          jobPosition: 'Project Manager',
          candidateName: 'Candidate',
          retryCount: 0,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.classification).toBe('GREETING');
      expect(json.is_valid_answer).toBe(false);
      expect(json.should_advance).toBe(false);
      expect(json.retry_required).toBe(true);
      expect(json.final_score).toBe(0);
      // Spoken response must guide the candidate back to the question instead of blindly acknowledging
      expect(json.spoken_response.toLowerCase()).not.toContain('thanks, that makes sense');
    });

    it('advances normally when candidate provides a relevant answer', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': validSessionToken,
        },
        body: JSON.stringify({
          interview_id: validInterviewId,
          candidateEmail: 'candidate@example.com',
          question: 'Explain database normalization.',
          candidateAnswer: 'Normalization is the process of organizing data in a database to reduce redundancy and improve data integrity.',
          jobPosition: 'Backend Engineer',
          candidateName: 'Candidate',
          retryCount: 0,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.classification).toBe('RELEVANT');
      expect(json.is_valid_answer).toBe(true);
      expect(json.should_advance).toBe(true);
      expect(json.final_score).toBeGreaterThanOrEqual(6);
    });
  });

  describe('POST /api/candidate/submit Evaluation Deflation & Recruiter Notes', () => {
    it('rejects greeting-only transcripts and records missing answers', async () => {
      const interviewId = uuidv4();
      await dbService.createInterview({
        interview_id: interviewId,
        userEmail: 'recruiter@company.com',
        jobPosition: 'Senior Backend Engineer',
        jobDescription: 'Build high-throughput distributed APIs.',
        duration: '15 mins',
        type: 'Technical',
        questionList: ['Explain database normalization.'],
        created_at: new Date().toISOString(),
        link_expiry: new Date(Date.now() + 86400000).toISOString(),
      });
      const ivToken = signInterviewSessionToken({
        interviewId,
        candidateEmail: 'greeting.candidate@example.com',
      });

      // Candidate submitted with only greeting responses (0/10)
      const submitReq = new NextRequest('http://localhost:3000/api/candidate/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-interview-session-token': ivToken,
        },
        body: JSON.stringify({
          interview_id: interviewId,
          fullname: 'Greeting Only Candidate',
          email: 'greeting.candidate@example.com',
          conversation_transcript: 'AI: Explain database normalization.\nCandidate: Hello? Hi.\nAI: Could you answer?\nCandidate: Hey.',
          question_evaluations: [
            {
              question: 'Explain database normalization.',
              answer: 'Hello?',
              classification: 'GREETING',
              relevance_score: 0,
              correctness_score: 0,
              completeness_score: 0,
              reasoning_score: 0,
              final_score: 0,
              feedback: 'Candidate responded with a greeting instead of an answer.',
              is_valid_answer: false,
              retries: 2,
            },
          ],
        }),
      });

      const res = await candidateSubmitRoute(submitReq);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.result).toBeDefined();

      // Overall score must be deflated by the 0/10 rubric
      expect(json.result.scores.technical).toBeLessThanOrEqual(4);
      expect(json.result.scores.overall).toBeLessThanOrEqual(5);
      expect(json.result.decision).toBe('rejected');

      expect(json.result.scores.voice_evaluation.percent).toBe(0);
      expect(json.result.scores.voice_evaluation.strengths).toEqual([]);
      expect(json.result.scores.voice_evaluation.missingAnswers).toContain('Explain database normalization.');
      expect(json.result.scores.completion_evaluation.reason).toBe('no_answers');
    });
  });
});
