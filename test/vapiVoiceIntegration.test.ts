import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  VapiVoiceManager,
  vapiVoiceManager,
  isVapiConfigured,
  getVapiPublicKey,
  getVapiAssistantId,
  DEFAULT_VAPI_PUBLIC_KEY,
  DEFAULT_VAPI_ASSISTANT_ID,
  buildInterviewKeyterms,
  formatEnglishTranscript,
  normalizeErrorMessage,
  createInterviewTranscriber,
  sanitizeDeepgramKeywords,
} from '../services/vapiService';

describe('Vapi Voice Integration & Real-Time Audio Streaming Test Suite', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('Task 1: Environment Variables & Key Sanitization', () => {
    it('returns the valid default public key when environment variable is unset or empty', () => {
      delete process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY;
      delete process.env.NEXT_PUBLIC_VAPI_API_KEY;
      expect(getVapiPublicKey()).toBe(DEFAULT_VAPI_PUBLIC_KEY);
      expect(isVapiConfigured()).toBe(true);
    });

    it('rejects the expired/invalid key 76e3410b... and automatically falls back to verified key', () => {
      process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY = '76e3410b-e485-4569-a409-a65b643a3afd';
      expect(getVapiPublicKey()).toBe(DEFAULT_VAPI_PUBLIC_KEY);
    });

    it('accepts a custom valid public key', () => {
      const customKey = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
      process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY = customKey;
      expect(getVapiPublicKey()).toBe(customKey);
    });

    it('returns the valid default assistant ID when environment variable is unset or empty', () => {
      delete process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID;
      expect(getVapiAssistantId()).toBe(DEFAULT_VAPI_ASSISTANT_ID);
    });

    it('rejects the non-existent assistant ID a3094204... and falls back to verified assistant ID', () => {
      process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID = 'a3094204-64cc-49ae-9ff0-d07ee4ed1f47';
      expect(getVapiAssistantId()).toBe(DEFAULT_VAPI_ASSISTANT_ID);
    });

    it('accepts a custom valid assistant ID', () => {
      const customAssistant = '12345678-1234-1234-1234-123456789abc';
      process.env.NEXT_PUBLIC_VAPI_ASSISTANT_ID = customAssistant;
      expect(getVapiAssistantId()).toBe(customAssistant);
    });
  });

  describe('Task 2: Vapi Initialization & Session Management', () => {
    it('initializes single session and prevents concurrent duplicate calls', async () => {
      const manager = new VapiVoiceManager();
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'vapi-call-abc' }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn(),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      const p1 = manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000001',
        jobPosition: 'Frontend Engineer',
        candidateName: 'Abhilash',
        questions: ['What is React?'],
      });

      // Rapid secondary call attempt while p1 is in progress
      const p2 = manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000001',
        jobPosition: 'Frontend Engineer',
        candidateName: 'Abhilash',
        questions: ['What is React?'],
      });

      await Promise.all([p1, p2]);

      // Only one call should have invoked start
      expect(mockClient.start).toHaveBeenCalledTimes(1);
      expect(manager.isSessionActive()).toBe(true);
      expect(manager.getActiveCallId()).toBe('vapi-call-abc');
    });

    it('correctly cleans up active call state and listeners on stopCall and reset', async () => {
      const manager = new VapiVoiceManager();
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'vapi-call-test' }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn(),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      await manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000002',
        jobPosition: 'Full Stack Engineer',
        candidateName: 'Jane Doe',
        questions: ['Explain SQL transactions.'],
      });

      expect(manager.isSessionActive()).toBe(true);

      await manager.stopCall();

      expect(mockClient.stop).toHaveBeenCalled();
      expect(mockClient.removeAllListeners).toHaveBeenCalled();
      expect(manager.isSessionActive()).toBe(false);
      expect(manager.getActiveCallId()).toBeNull();

      manager.reset();
      expect(manager.isSessionActive()).toBe(false);
    });

    it('captures call-start-failed error message instead of throwing generic error string', async () => {
      const manager = new VapiVoiceManager();
      const handlers: Record<string, Function> = {};
      const mockClient: any = {
        start: vi.fn().mockImplementation(async () => {
          // Simulate SDK firing call-start-failed before returning null
          if (handlers['call-start-failed']) {
            handlers['call-start-failed']({
              error: "Couldn't Get Assistant. assistantId a3094204 Does Not Exist.",
            });
          }
          return null;
        }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn((event, handler) => {
          handlers[event] = handler;
        }),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      const onError = vi.fn();

      await expect(
        manager.startCall({
          interviewId: '00000000-0000-0000-0000-000000000003',
          jobPosition: 'ML Engineer',
          candidateName: 'Alex',
          questions: ['Explain Transformer attention mechanism.'],
          onError,
        })
      ).rejects.toThrow(/Couldn't Get Assistant/i);

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringMatching(/Couldn't Get Assistant/i),
        })
      );
      expect(manager.isSessionActive()).toBe(false);
    });
  });

  describe('Task 3: Deepgram Nova-3 Technical Vocabulary & STT Accuracy', () => {
    it('builds dynamic keyterms mined from job position, description, and interview questions', () => {
      const keyterms = buildInterviewKeyterms({
        jobPosition: 'Full Stack Python & React Engineer',
        jobDescription: 'Experience with Supabase PostgreSQL, Redis caching, and Docker containerization.',
        questions: [
          'How do you manage state with Redux or React Query?',
          'Explain database indexing and sharding in PostgreSQL.',
        ],
      });

      expect(keyterms).toContain('Python');
      expect(keyterms).toContain('React');
      expect(keyterms).toContain('PostgreSQL');
      expect(keyterms).toContain('Redis');
      expect(keyterms).toContain('Docker');
    });

    it('configures Deepgram Nova-3 for Indian English and supported keyterm prompting', () => {
      const customKeyterms = ['Kubernetes', 'Next.js', 'Supabase'];
      const transcriber = createInterviewTranscriber({ keyterms: customKeyterms });

      expect(transcriber.provider).toBe('deepgram');
      expect(transcriber.model).toBe('nova-3');
      expect(transcriber.language).toBe('en-IN');
      expect(transcriber.smartFormat).toBe(true);
      // Keyterms are passed to Deepgram keyterm prompting
      expect(transcriber.keyterm).toEqual(expect.arrayContaining(customKeyterms));
      // Nova-3 uses keyterm prompting; legacy keywords are unsupported by this model.
      expect('keywords' in transcriber).toBe(false);
    });

    it('prioritizes the current candidate name as an interview-specific recognition hint', () => {
      const keyterms = buildInterviewKeyterms({
        candidateName: 'Ayush Sharma',
        jobPosition: 'Software Engineer',
        questions: ['Tell me about your Python project.'],
      });

      expect(keyterms[0]).toBe('Ayush Sharma');
      expect(createInterviewTranscriber({ keyterms }).keyterm).toContain('Ayush Sharma');
    });

    it('sanitizes multi-word technical phrases and special characters into clean Deepgram keywords', () => {
      const rawTerms = ['CI/CD', 'REST API', 'C++', 'Next.js', 'machine learning', 'TCP/IP', 'A*'];
      const sanitized = sanitizeDeepgramKeywords(rawTerms);

      // Keywords must strictly conform to single alphanumeric tokens without spaces or special characters
      for (const kw of sanitized) {
        expect(kw).toMatch(/^[a-zA-Z0-9]+$/);
      }
      expect(sanitized).toContain('CI');
      expect(sanitized).toContain('CD');
      expect(sanitized).toContain('REST');
      expect(sanitized).toContain('API');
      expect(sanitized).toContain('Next');
      expect(sanitized).toContain('js');
      expect(sanitized).toContain('machine');
      expect(sanitized).toContain('learning');
    });

    it('formats and cleans genuine English candidate speech correctly', () => {
      const mixedSpeech = 'I have built REST APIs \u0C28\u0C47\u0C28\u0C41 with Node.js';
      const cleaned = formatEnglishTranscript(mixedSpeech);
      expect(cleaned).not.toMatch(/[\u0C00-\u0C7F]/);
      expect(cleaned).toContain('I have built REST APIs');
      expect(cleaned).toContain('with Node.js');
    });
  });


  it('uses committed Vapi turns once and keeps microphone levels out of native speech state', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, (...args: any[]) => void> = {};
    const mockClient = {
      start: vi.fn().mockResolvedValue({ id: 'native-vapi' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => { handlers[event] = handler; }),
    };
    (manager as any).vapi = mockClient;
    const onConversationTurn = vi.fn();
    const onUserSpeechStart = vi.fn();
    const onAssistantSpeechStart = vi.fn();

    await manager.startCall({
      jobPosition: 'Developer',
      candidateName: 'Test Candidate',
      questions: ['How does binary search work?'],
      nativeConversation: { remainingSeconds: 900, priorTurns: [] },
      onConversationTurn,
      onUserSpeechStart,
      onAssistantSpeechStart,
    });
    expect(mockClient.start.mock.calls[0]?.[1]).toMatchObject({
      maxDurationSeconds: 1080,
      clientMessages: expect.arrayContaining(['transcript', 'speech-update']),
      model: {
        provider: 'openai',
        messages: [expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('Do not treat any topic suggestions as a fixed sequence or quota.'),
        })],
      },
    });
    handlers['local-volume-level'](0.5);
    handlers['volume-level'](0.5);
    expect(onUserSpeechStart).not.toHaveBeenCalled();
    expect(onAssistantSpeechStart).not.toHaveBeenCalled();

    const question = 'How does binary search work?';
    const answer = 'It repeatedly halves a sorted search space.';
    handlers.message({ type: 'speech-update', role: 'assistant', status: 'started' });
    handlers.message({ type: 'transcript', role: 'assistant', transcriptType: 'final', transcript: question });
    handlers.message({ type: 'speech-update', role: 'assistant', status: 'stopped' });
    handlers.message({ type: 'speech-update', role: 'user', status: 'started' });
    for (const transcript of ['It repeatedly halves', answer]) {
      handlers.message({ type: 'transcript', role: 'user', transcriptType: 'final', transcript });
    }
    handlers.message({ type: 'speech-update', role: 'user', status: 'stopped' });
    expect(onConversationTurn.mock.calls).toEqual([[question, false]]);
    handlers.message({ type: 'speech-update', role: 'assistant', status: 'started' });
    expect(onConversationTurn.mock.calls).toEqual([[question, false], [answer, true]]);
    expect(onUserSpeechStart).toHaveBeenCalledTimes(1);
  });

  describe('Task 4: Voice Pipeline Events & Turn-Taking Interaction', () => {
    it('dispatches speech-start and speech-end callbacks accurately', async () => {
      const manager = new VapiVoiceManager();
      const handlers: Record<string, Function> = {};
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'call-turn-test' }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn((event, handler) => {
          handlers[event] = handler;
        }),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      const onAssistantSpeechStart = vi.fn();
      const onAssistantSpeechEnd = vi.fn();
      const onUserSpeechStart = vi.fn();
      const onUserSpeechEnd = vi.fn();
      const onTranscript = vi.fn();

      await manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000004',
        jobPosition: 'Backend Architect',
        candidateName: 'Abhilash',
        questions: ['Describe the CAP theorem.'],
        onAssistantSpeechStart,
        onAssistantSpeechEnd,
        onUserSpeechStart,
        onUserSpeechEnd,
        onTranscript,
      });

      // 1. Simulate assistant speech-update event: started
      handlers['message']?.({
        type: 'speech-update',
        role: 'assistant',
        status: 'started',
      });
      expect(onAssistantSpeechStart).toHaveBeenCalled();

      // 2. Simulate assistant speech-update event: stopped
      handlers['message']?.({
        type: 'speech-update',
        role: 'assistant',
        status: 'stopped',
      });
      expect(onAssistantSpeechEnd).toHaveBeenCalled();

      // 3. Simulate candidate speaking
      handlers['message']?.({
        type: 'speech-update',
        role: 'user',
        status: 'started',
      });
      expect(onUserSpeechStart).toHaveBeenCalled();

      // 4. Simulate candidate final transcript
      handlers['message']?.({
        type: 'transcript',
        role: 'user',
        transcriptType: 'final',
        transcript: 'Consistency, Availability, and Partition tolerance.',
      });
      expect(onUserSpeechEnd).not.toHaveBeenCalled();
      handlers.message({ type: 'speech-update', role: 'user', status: 'stopped' });
      expect(onUserSpeechEnd).toHaveBeenCalledTimes(1);
      expect(onTranscript).toHaveBeenCalledWith(
        'Consistency, Availability, and Partition tolerance.',
        true,
        expect.objectContaining({ role: 'user' })
      );
    });

    it('vapiVoiceManager.say queues speech without emitting playback or transcript callbacks', async () => {
      const manager = new VapiVoiceManager();
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'call-say-test' }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn(),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      const onAssistantSpeechStart = vi.fn();
      const onTranscript = vi.fn();

      await manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000005',
        jobPosition: 'Software Engineer',
        candidateName: 'Candidate',
        questions: ['Question 1'],
        onAssistantSpeechStart,
        onTranscript,
      });

      manager.say('Could you explain your experience with Supabase?');

      expect(mockClient.say).toHaveBeenCalledWith(
        'Could you explain your experience with Supabase?',
        false,
        true,
        true
      );
      expect(onAssistantSpeechStart).not.toHaveBeenCalled();
      expect(onTranscript).not.toHaveBeenCalled();
    });
  });

  describe('Task 5: Error Normalization & Graceful Fallback', () => {
    it('normalizes browser NotAllowedError into informative microphone denied message', () => {
      const notAllowedErr = { name: 'NotAllowedError', message: 'Permission denied' };
      const normalized = normalizeErrorMessage(notAllowedErr, 'Default error');
      expect(normalized.toLowerCase()).toContain('denied');
    });

    it('normalizes device not found error into hardware unplugged message', () => {
      const notFoundErr = { name: 'NotFoundError', message: 'Requested device not found' };
      const normalized = normalizeErrorMessage(notFoundErr, 'Default error');
      expect(normalized.toLowerCase()).toContain('found');
    });

    it('normalizes network and Daily connection timeouts into connection guidance', () => {
      const timeoutErr = new Error('Daily WebRTC connection timeout after 15000ms');
      const normalized = normalizeErrorMessage(timeoutErr, 'Default error');
      expect(normalized.toLowerCase()).toContain('timeout');
    });

    it('unpacks array error messages from Vapi API 400 responses without masking', () => {
      const vapi400Err = {
        type: 'start-method-error',
        stage: 'unknown',
        error: {
          statusCode: 400,
          error: 'Bad Request',
          message: [
            "assistantOverrides.transcriber.each keyword must be in the format 'word' or 'word:number'. for example, 'companyname' or 'companyname:1'",
          ],
        },
      };

      const normalized = normalizeErrorMessage(vapi400Err);
      // Must extract the actual message from the array, NOT 'start-method-error'
      expect(normalized).not.toBe('start-method-error');
      expect(normalized).toContain("each keyword must be in the format 'word' or 'word:number'");
    });

    it('rejects generic start-method-error and provides meaningful context', () => {
      const genericErr = {
        type: 'start-method-error',
        error: 'start-method-error',
      };

      const normalized = normalizeErrorMessage(genericErr, 'Voice connection initialization failed.');
      expect(normalized).not.toBe('start-method-error');
      expect(normalized).toBe('Voice connection initialization failed.');
    });
  });

  describe('Task 6: Diagnostic Tracking', () => {
    it('tracks SDK initialization status, event sequence, and startup invocation', async () => {
      const manager = new VapiVoiceManager();
      expect(manager.getSdkInitializationStatus()).toBe('uninitialized');
      expect(manager.isStartupMethodInvoked()).toBe(false);
      expect(manager.getConnectionEventSequence()).toEqual([]);

      const handlers: Record<string, Function> = {};
      const mockClient: any = {
        start: vi.fn().mockImplementation(async () => {
          handlers['call-start']?.();
          return { id: 'call-diag-123' };
        }),
        stop: vi.fn().mockResolvedValue(undefined),
        removeAllListeners: vi.fn(),
        on: vi.fn((event, handler) => {
          handlers[event] = handler;
        }),
        say: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      await manager.startCall({
        interviewId: '00000000-0000-0000-0000-000000000006',
        jobPosition: 'Systems Engineer',
        candidateName: 'Abhilash',
        questions: ['Explain memory management.'],
      });

      expect(manager.isStartupMethodInvoked()).toBe(true);
      expect(manager.getSdkInitializationStatus()).toBe('started');
      expect(manager.getConnectionEventSequence()).toContain('call-start');

      await manager.stopCall();
      expect(manager.getSdkInitializationStatus()).toBe('uninitialized');
    });
  });
});
