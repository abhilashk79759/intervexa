import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import {
  VapiVoiceManager,
  buildInterviewKeyterms,
  createInterviewTranscriber,
  formatEnglishTranscript,
  VAPI_PROFESSIONAL_TURN_TAKING,
  VAPI_PROFESSIONAL_VOICE,
  VAPI_ENGLISH_TRANSCRIBER
} from '../services/vapiService';

describe('Professional Voice Interview Pipeline Quality & Robustness Verification (Tests A - O)', () => {
  let mockVapi: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapi = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'vapi-test-call' }),
      stop: vi.fn(),
      say: vi.fn(),
      setMuted: vi.fn(),
    };
    manager = new VapiVoiceManager();
    (manager as any).vapi = mockVapi;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  // TEST A: Normal Indian English speaker
  it('TEST A: Normal Indian English speaker - accurately extracts technical terms and generates grounded response', async () => {
    const candidateSpeech = 'I have worked with React, Next.js, and PostgreSQL for about 3 years, building REST APIs and microservices.';
    const cleaned = formatEnglishTranscript(candidateSpeech);
    expect(cleaned).toBe(candidateSpeech);

    const keyterms = buildInterviewKeyterms({
      jobPosition: 'Full Stack Engineer',
      jobDescription: 'Build scalable React and Next.js applications with PostgreSQL backends',
      questions: ['Explain how you structure REST APIs in Next.js.'],
    });

    expect(keyterms).toContain('React');
    expect(keyterms).toContain('Next.js');
    expect(keyterms).toContain('PostgreSQL');
    expect(keyterms).toContain('REST API');

    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: candidateSpeech,
        question: 'Explain how you structure REST APIs in Next.js.',
        jobPosition: 'Full Stack Engineer',
        candidateName: 'Abhilash',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.acknowledgment).toBeTruthy();
    expect(data.followUpQuestion).toBeTruthy();
    // Verify concise response (< 45 words)
    expect(data.followUpQuestion.split(/\s+/).length).toBeLessThan(45);
  });

  // TEST B: Fast speaker
  it('TEST B: Fast speaker - captures numbers and technical tokens with numerals formatting enabled', async () => {
    const candidateSpeech = 'We used Docker containers deployed on AWS ECS with Redis for caching to keep latency under 50 milliseconds.';
    const transcriber = createInterviewTranscriber({ keyterms: ['Docker', 'AWS', 'Redis', '50ms'] });

    expect(transcriber.numerals).toBe(true);
    expect(transcriber.smartFormat).toBe(true);
    expect(transcriber.model).toBe('nova-3');

    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: candidateSpeech,
        question: 'How do you optimize system latency?',
        jobPosition: 'Backend Architect',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.answerQuality).toBe('strong');
  });

  // TEST C: Slow speaker
  it('TEST C: Slow speaker - 300ms endpointing and patient waitSeconds prevent cutting off', () => {
    expect(VAPI_PROFESSIONAL_TURN_TAKING.startSpeakingPlan.waitSeconds).toBe(1.2);
    expect(VAPI_PROFESSIONAL_TURN_TAKING.startSpeakingPlan.smartEndpointingEnabled).toBe(true);
    expect(VAPI_ENGLISH_TRANSCRIBER.endpointing).toBe(300);
  });

  // TEST D: Candidate pauses while thinking
  it('TEST D: Candidate pauses while thinking - AI waits 1.2s without cutting in prematurely', async () => {
    await manager.startCall({
      jobPosition: 'Software Engineer',
      candidateName: 'Priya',
      questions: ['What is the difference between SQL and NoSQL?'],
    });

    expect(mockVapi.start).toHaveBeenCalled();
    const passedConfig = mockVapi.start.mock.calls[0][1] || mockVapi.start.mock.calls[0][0];
    expect(passedConfig.startSpeakingPlan.waitSeconds).toBe(1.2);
    // 1.2s wait exceeds normal 0.8s thinking pauses
    expect(passedConfig.startSpeakingPlan.waitSeconds).toBeGreaterThanOrEqual(1.0);
  });

  // TEST E: Candidate says "um", "uh", etc.
  it('TEST E: Candidate hesitations - acknowledgementPhrases and 0.35s voice gate prevent interruption', () => {
    const stopPlan = VAPI_PROFESSIONAL_TURN_TAKING.stopSpeakingPlan;
    expect(stopPlan.numWords).toBe(1);
    expect(stopPlan.voiceSeconds).toBe(0.35);
    expect(stopPlan.acknowledgementPhrases).toContain('um');
    expect(stopPlan.acknowledgementPhrases).toContain('uh');
    expect(stopPlan.acknowledgementPhrases).toContain('hmm');
    expect(stopPlan.acknowledgementPhrases).toContain('throat clearing');
  });

  // TEST F: Candidate gives a long technical answer
  it('TEST F: Candidate gives a long technical answer - evaluates deep understanding and generates concise follow-up', async () => {
    const longTechnicalAnswer =
      'In our distributed system, we implemented CQRS with event sourcing using Kafka. For the read database, we projected state into Elasticsearch to achieve sub-second search times, while PostgreSQL was our system of record. To handle network partitions and consistency, we utilized idempotency keys and outbox pattern.';

    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: longTechnicalAnswer,
        question: 'Describe your distributed data architecture.',
        jobPosition: 'Staff Distributed Systems Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.answerQuality).toBe('strong');
    expect(data.difficulty).toBe('Hard');
    // Ensure interviewer follow-up is not an overwhelming monologue
    expect(data.followUpQuestion.split(/\s+/).length).toBeLessThan(45);
  });

  // TEST G: Candidate uses many technical terms
  it('TEST G: Candidate uses many technical terms - keyterm extraction and boosting includes all specialized terms', () => {
    const questions = [
      'How do you train PyTorch models with TensorFlow serving and Docker?',
      'Can you explain RAG architecture with vector databases and LLMs?',
    ];
    const keyterms = buildInterviewKeyterms({
      jobPosition: 'AI/ML Engineer',
      jobDescription: 'Build deep learning and RAG systems using PyTorch, HuggingFace, Supabase vector embeddings, and LangChain.',
      questions,
    });

    expect(keyterms).toContain('PyTorch');
    expect(keyterms).toContain('TensorFlow');
    expect(keyterms).toContain('Docker');
    expect(keyterms).toContain('RAG');
    expect(keyterms).toContain('LLM');
  });

  // TEST H: Candidate gives an incorrect answer
  it('TEST H: Candidate gives an incorrect answer - diagnoses misconception without revealing correct answer', async () => {
    const incorrectAnswer = 'Normalization creates more duplicate tables and intentionally makes queries slower by duplicating records across every table.';

    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: incorrectAnswer,
        question: 'What is the goal of database normalization?',
        jobPosition: 'Database Administrator',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    // Must NOT reveal the correct answer directly in the question
    expect(data.followUpQuestion.toLowerCase()).not.toContain('the correct answer is');
    expect(data.followUpQuestion.toLowerCase()).not.toContain('actually it reduces');
  });

  // TEST I: Candidate says "I don't know"
  it('TEST I: Candidate says "I don\'t know" - gracefully transitions without pressuring', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: "I don't know much about GraphQL, I haven't worked with it.",
        question: 'How do you optimize GraphQL query depth?',
        jobPosition: 'Backend Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.answerQuality).toBe('dont_know');
    expect(data.isFollowUpRecommended).toBe(false);
    expect(data.acknowledgment.toLowerCase()).toMatch(/fine|move forward|problem/);
  });

  // TEST J: Candidate interrupts the AI
  it('TEST J: Candidate interrupts the AI - interruptionPhrases and stopSpeakingPlan stop speech instantly', () => {
    const stopPlan = VAPI_PROFESSIONAL_TURN_TAKING.stopSpeakingPlan;
    expect(stopPlan.interruptionPhrases).toContain('stop');
    expect(stopPlan.interruptionPhrases).toContain('wait');
    expect(stopPlan.interruptionPhrases).toContain('actually');
    expect(stopPlan.interruptionPhrases).toContain('hold on');
    expect(stopPlan.backoffSeconds).toBe(1.0);
  });

  // TEST K: Background noise
  it('TEST K: Background noise - Krisp smart denoising is enabled in backgroundSpeechDenoisingPlan', () => {
    expect(VAPI_PROFESSIONAL_TURN_TAKING.backgroundSpeechDenoisingPlan.smartDenoisingPlan.enabled).toBe(true);
  });

  // TEST L: Candidate gives an irrelevant answer
  it('TEST L: Candidate gives an irrelevant answer - gently redirects candidate back to technical evaluation', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: 'The weather today is very nice and I like going to the park on weekends.',
        question: 'Explain how indexing improves database query execution times.',
        jobPosition: 'Software Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.followUpQuestion).toBeTruthy();
  });

  // TEST M: Candidate changes topic
  it('TEST M: Candidate changes topic or asks about compensation - maintains professional interviewer demeanor', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: 'Before answering that, what is the salary band for this position?',
        question: 'What is the purpose of Docker multi-stage builds?',
        jobPosition: 'DevOps Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.followUpQuestion).toBeTruthy();
  });

  // TEST N: Candidate uses an Indian accent / Indian English phrasing
  it('TEST N: Candidate uses Indian English phrasing - evaluates semantic correctness without dialect penalty', async () => {
    // "Actually only, we have implemented the full pipeline using Node.js and Supabase itself."
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: 'Actually only, we have implemented the full pipeline using Node.js and Supabase itself.',
        question: 'What technologies did you use for the backend?',
        jobPosition: 'Backend Developer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.answerQuality).toMatch(/strong|partially_correct/);
  });

  // TEST O: Candidate says a technical acronym
  it('TEST O: Candidate says technical acronyms - keyterm extractor captures acronyms and STT preserves them', () => {
    const questions = ['Explain how JWT tokens work with OAuth and REST APIs.'];
    const keyterms = buildInterviewKeyterms({
      jobPosition: 'Security Engineer',
      questions,
      customKeyterms: ['2NF', '3NF', 'DBMS', 'ACID'],
    });

    expect(keyterms).toContain('JWT');
    expect(keyterms).toContain('REST');
    expect(keyterms).toContain('OAuth');
    expect(keyterms).toContain('2NF');
    expect(keyterms).toContain('3NF');
    expect(keyterms).toContain('DBMS');
    expect(keyterms).toContain('ACID');
  });

  // Requirement 11 Verification: Understanding meaning, not exact words (Overfitting example)
  it('Requirement 11: Recognizes correct explanation of overfitting without requiring rigid wording', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: 'Overfitting happens when a model performs very well on training data but does not generalize well to unseen data.',
        question: 'What is overfitting?',
        jobPosition: 'Machine Learning Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.answerQuality).toBe('strong');
  });

  // Requirement 13 Verification: Low-confidence speech handling
  it('Requirement 13: Detects inaudible audio and asks candidate to repeat politely', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        candidateAnswer: '[inaudible] muffled audio snippet',
        question: 'Can you explain the Virtual DOM in React?',
        jobPosition: 'Frontend Engineer',
      }),
    });

    const res = await analyzeAnswerRoute(req);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.followUpQuestion.toLowerCase()).toContain('repeat');
  });

  // Requirement 19 Verification: No duplicate response processing
  it('Requirement 19: Deduplicates identical message events on VapiVoiceManager', async () => {
    const receivedTranscripts: string[] = [];

    await manager.startCall({
      jobPosition: 'Data Engineer',
      candidateName: 'Rohan',
      questions: ['Explain MapReduce.'],
      onTranscript: (text, isUser) => {
        if (isUser) receivedTranscripts.push(text);
      },
    });

    const messageHandler = mockVapi.on.mock.calls.find((c: any[]) => c[0] === 'message')[1];

    // Emit first final transcript
    messageHandler({
      type: 'transcript',
      role: 'user',
      transcriptType: 'final',
      transcript: 'MapReduce divides computation into map and reduce phases.',
    });

    // Emit identical final transcript event
    messageHandler({
      type: 'transcript',
      role: 'user',
      transcriptType: 'final',
      transcript: 'MapReduce divides computation into map and reduce phases.',
    });

    expect(receivedTranscripts.length).toBe(1);
  });
});
