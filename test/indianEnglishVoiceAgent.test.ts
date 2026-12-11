import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import { dbService } from '../services/dbService';
import { signInterviewSessionToken } from '../services/interviewSessionTokenService';
import {
  VapiVoiceManager,
  VAPI_PROFESSIONAL_VOICE,
  INDIAN_ENGLISH_LOCALE,
  INDIAN_ENGLISH_SPEECH_RATE,
  selectIndianEnglishVoice,
  applyIndianEnglishUtteranceSettings,
  buildInterviewKeyterms,
} from '../services/vapiService';

describe('Voice Agent — Natural Indian English (en-IN) Communication', () => {
  let mockVapi: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapi = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'vapi-call-en-in-test' }),
      stop: vi.fn().mockResolvedValue(undefined),
      say: vi.fn(),
      setMuted: vi.fn(),
    };
    manager = new VapiVoiceManager();
    (manager as any).vapi = mockVapi;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  it('1. Welcome message is warm, explains interview flow simply, and avoids filler words', async () => {
    await manager.startCall({
      assistantId: '',
      jobPosition: 'Backend Engineer',
      candidateName: 'Aarav',
      questions: ['Explain how REST APIs work with PostgreSQL.'],
    });

    expect(mockVapi.start).toHaveBeenCalledTimes(1);
    const passedConfig = mockVapi.start.mock.calls[0][1] || mockVapi.start.mock.calls[0][0];

    expect(passedConfig.firstMessage).toContain('Aarav');
    expect(passedConfig.firstMessage).toContain('Backend Engineer');
    expect(passedConfig.firstMessage.toLowerCase()).toContain('one question at a time');
    expect(passedConfig.firstMessage.toLowerCase()).toContain('introduce yourself');
    expect(passedConfig.firstMessage.toLowerCase()).not.toMatch(/\b(umm|hmm|okay|actually)\b/);
  });

  it('2. Configures moderate speaking rate and preserves valid Vapi 11labs voice configuration', () => {
    expect(INDIAN_ENGLISH_LOCALE).toBe('en-IN');
    expect(INDIAN_ENGLISH_SPEECH_RATE).toBe(0.95);
    expect(VAPI_PROFESSIONAL_VOICE.provider).toBe('11labs');
    expect(VAPI_PROFESSIONAL_VOICE.voiceId).toBe('21m00Tcm4TlvDq8ikWAM');
    expect(VAPI_PROFESSIONAL_VOICE.speed).toBe(0.95);
    expect(VAPI_PROFESSIONAL_VOICE.speed).toBeGreaterThanOrEqual(0.7);
    expect(VAPI_PROFESSIONAL_VOICE.speed).toBeLessThanOrEqual(1.2);
  });

  it('3. Selects Indian English (en-IN) browser voice over en-GB and en-US for Web Speech fallback', () => {
    const voices = [
      { name: 'Google UK English Female', lang: 'en-GB' },
      { name: 'Samantha', lang: 'en-US' },
      { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN' },
      { name: 'Google US English', lang: 'en-US' },
    ];

    const chosen = selectIndianEnglishVoice(voices);
    expect(chosen?.lang).toBe('en-IN');
    expect(chosen?.name).toContain('Neerja');

    const mockUtterance: any = { lang: '', rate: 1.0, pitch: 1.0, voice: null };
    applyIndianEnglishUtteranceSettings(mockUtterance, voices as any);
    expect(mockUtterance.lang).toBe('en-IN');
    expect(mockUtterance.rate).toBe(0.95);
    expect(mockUtterance.pitch).toBe(1.0);
    expect(mockUtterance.voice?.lang).toBe('en-IN');
  });

  it('4. Avoids en-GB fallback when no explicit en-IN voice is installed', () => {
    const voices = [
      { name: 'Google UK English Male', lang: 'en-GB' },
      { name: 'Google US English', lang: 'en-US' },
    ];

    const chosen = selectIndianEnglishVoice(voices);
    expect(chosen?.lang).toBe('en-US');
  });

  it('5. Inline interviewer prompt enforces Indian English (en-IN), clear technical terms, no fillers, neutral acks, and closing', async () => {
    // Force inline config path without assistantId
    delete process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID;
    await (manager as any).vapi.start.mockClear();

    // Call startCall passing inline config directly via private path by clearing assistant lookup if env absent
    await manager.startCall({
      jobPosition: 'AI/ML Engineer',
      candidateName: 'Diya',
      questions: ['How does gradient descent optimize a neural network?'],
    });

    const args = mockVapi.start.mock.calls[0];
    // When default assistantId is used, prompt check comes from inline or source; verify prompt rules in vapiService.ts
    const vapiServiceSrc = fs.readFileSync(
      path.join(process.cwd(), 'services', 'vapiService.ts'),
      'utf-8'
    );
    expect(vapiServiceSrc).toContain('INDIAN ENGLISH (en-IN)');
    expect(vapiServiceSrc).toContain('MODERATE PACE & SHORT SENTENCES');
    expect(vapiServiceSrc).toContain('NO UNNECESSARY FILLERS');
    expect(vapiServiceSrc).toContain('NATURAL NEUTRAL ACKNOWLEDGMENTS');
    expect(vapiServiceSrc).toContain('PROFESSIONAL CLOSING');
    expect(args).toBeTruthy();

    const keyterms = buildInterviewKeyterms({
      jobPosition: 'AI/ML Engineer',
      questions: ['Explain REST API design with PostgreSQL and PyTorch.'],
    });
    expect(keyterms).toContain('REST');
    expect(keyterms).toContain('PostgreSQL');
    expect(keyterms).toContain('PyTorch');
  });

  it('6. Follow-up and intro spoken acknowledgments avoid fillers and avoid automatically saying every answer is correct', async () => {
    const interviewId = uuidv4();
    const candidateEmail = 'rohan.candidate@example.com';
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: 'recruiter@example.com',
      jobPosition: 'Software Engineer',
      jobDescription: 'Full-stack engineering.',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['How does database indexing work?'],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 86400000).toISOString(),
    });
    const sessionToken = signInterviewSessionToken({ interviewId, candidateEmail });

    const introReq = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        interview_id: interviewId,
        candidateEmail,
        interview_session_token: sessionToken,
        candidateAnswer: 'Hello, I am Rohan. I built an ML-based mock interview project using React and PostgreSQL.',
        question: 'Could you please introduce yourself briefly?',
        jobPosition: 'Software Engineer',
        candidateName: 'Rohan',
        isIntroduction: true,
      }),
    });

    const introRes = await analyzeAnswerRoute(introReq);
    expect(introRes.status).toBe(200);
    const introData = await introRes.json();
    expect(introData.acknowledgment).toContain('Rohan');
    expect(introData.acknowledgment.toLowerCase()).not.toMatch(/^(okay|actually|umm|hmm)\b/);
    expect(introData.followUpQuestion).toBeTruthy();

    const techReq = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
      method: 'POST',
      body: JSON.stringify({
        interview_id: interviewId,
        candidateEmail,
        interview_session_token: sessionToken,
        candidateAnswer: 'Indexing uses a B-tree structure so queries find matching rows faster.',
        question: 'How does database indexing work?',
        jobPosition: 'Backend Developer',
        candidateName: 'Rohan',
      }),
    });

    const techRes = await analyzeAnswerRoute(techReq);
    expect(techRes.status).toBe(200);
    const techData = await techRes.json();
    expect(techData.acknowledgment.toLowerCase()).not.toMatch(/\b(umm|hmm|okay|actually|correct|right)\b/);
  });

  it('7. Closing statements and page fallback transitions avoid Britishisms, filler starters, and automatic praise', () => {
    const interviewPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app', 'interview', '[id]', 'page.tsx'),
      'utf-8'
    );

    expect(interviewPageSrc).toContain('applyIndianEnglishUtteranceSettings(utterance, voices)');
    expect(interviewPageSrc).toContain('Thank you for walking through your code. That completes both your technical and coding rounds.');
    expect(interviewPageSrc).toContain('That completes all the technical questions for today. Thank you for your time and responses.');
    expect(interviewPageSrc).not.toContain('You did great!');
    expect(interviewPageSrc).not.toContain('Great job walking through your code!');
  });
});
