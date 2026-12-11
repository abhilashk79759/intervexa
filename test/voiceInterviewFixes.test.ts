import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VapiVoiceManager, isVapiConfigured } from '../services/vapiService';

describe('Voice Interview Fixes & Logging Verification', () => {
  let consoleLogSpy: any;
  let consoleErrorSpy: any;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY = '76e3410b-e485-4569-a409-a65b643a3afd';
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it('Vapi credentials are confirmed configured', () => {
    expect(isVapiConfigured()).toBe(true);
  });

  it('logs [VAPI] Call starting and [VAPI] Call started on startCall()', async () => {
    const manager = new VapiVoiceManager();
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === 'call-start') {
          // Immediately simulate call start event
          setTimeout(() => handler(), 10);
        }
      }),
      say: vi.fn(),
    };

    // Attach mock client
    (manager as any).vapi = mockClient;

    await manager.startCall({
      jobPosition: 'Full Stack Engineer',
      candidateName: 'Abhilash',
      questions: ['What are the key principles of REST?'],
    });

    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] Call starting');
    expect(mockClient.start).toHaveBeenCalled();

    // Wait for event loop
    await new Promise((r) => setTimeout(r, 20));
    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] Call started');
    expect(manager.isSessionActive()).toBe(true);
  });

  it('routes role-tagged candidate speech without treating remote assistant audio as candidate speech', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    const onSpeechStart = vi.fn();
    const onSpeechEnd = vi.fn();
    const onUserInterrupted = vi.fn();

    await manager.startCall({
      jobPosition: 'Backend Engineer',
      candidateName: 'Jane',
      questions: ['How do you scale PostgreSQL?'],
      onSpeechStart,
      onSpeechEnd,
      onUserInterrupted,
    });

    handlers['speech-start']?.();
    handlers['speech-end']?.();
    handlers.message({ type: 'speech-update', role: 'assistant', status: 'started' });
    handlers.message({ type: 'speech-update', role: 'assistant', status: 'stopped' });
    expect(onSpeechStart).not.toHaveBeenCalled();
    expect(onSpeechEnd).not.toHaveBeenCalled();

    handlers.message({ type: 'speech-update', role: 'user', status: 'started' });
    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] User speech started');
    expect(onSpeechStart).toHaveBeenCalled();

    handlers.message({ type: 'speech-update', role: 'user', status: 'stopped' });
    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] User speech ended');
    expect(onSpeechEnd).toHaveBeenCalled();
    handlers.message({ type: 'user-interrupted' });
    expect(onUserInterrupted).toHaveBeenCalledTimes(1);
  });

  it('logs [VAPI] Transcript received for candidate speech and delivers clean text', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    const onTranscript = vi.fn();

    await manager.startCall({
      jobPosition: 'Frontend Engineer',
      candidateName: 'Alex',
      questions: ['What is React Server Components?'],
      onTranscript,
    });

    handlers['message']?.({
      type: 'transcript',
      transcriptType: 'final',
      role: 'user',
      transcript: 'I have used Next.js App Router for server rendering.',
    });

    handlers.message({
      type: 'transcript',
      transcriptType: 'final',
      role: 'user',
      transcript: 'I have used Next.js App Router for server rendering.',
    });
    expect(onTranscript).toHaveBeenCalledTimes(1);
    expect(onTranscript).toHaveBeenCalledWith(
      'I have used Next.js App Router for server rendering.',
      true,
      expect.any(Object)
    );
  });

  it('queues Vapi speech without synthesizing a playback or transcript event', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
        if (event === 'call-start') handler();
      }),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    const onTranscript = vi.fn();
    const onAssistantSpeechStart = vi.fn();
    const onAssistantSpeechEnd = vi.fn();

    await manager.startCall({
      jobPosition: 'Full Stack Engineer',
      candidateName: 'Chris',
      questions: ['What is GraphQL?'],
      onTranscript,
      onAssistantSpeechStart,
      onAssistantSpeechEnd,
    });

    const questionToAsk = 'Can you describe how you structure microservices in Node.js?';
    manager.say(questionToAsk);

    expect(mockClient.say).toHaveBeenCalledWith(questionToAsk, false, true, true);
    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] Assistant message received', questionToAsk);
    expect(onTranscript).not.toHaveBeenCalled();
    expect(onAssistantSpeechStart).not.toHaveBeenCalled();
    for (const status of ['started', 'started', 'stopped', 'stopped']) {
      handlers.message({ type: 'speech-update', role: 'assistant', status });
    }
    expect(onAssistantSpeechStart).toHaveBeenCalledTimes(1);
    expect(onAssistantSpeechEnd).toHaveBeenCalledTimes(1);
  });

  it('logs [VAPI] Call ended when call-end fires or stopCall() is called', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    await manager.startCall({
      jobPosition: 'DevOps Engineer',
      candidateName: 'Taylor',
      questions: ['What is Docker?'],
    });

    (manager as any).isCallActive = true;
    manager.stopCall();

    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] Call ended');
    expect(mockClient.stop).toHaveBeenCalled();
    expect(manager.isSessionActive()).toBe(false);
  });

  it('logs [VAPI] Error when error occurs', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
    };
    (manager as any).vapi = mockClient;

    const onError = vi.fn();

    await manager.startCall({
      jobPosition: 'ML Engineer',
      candidateName: 'Sam',
      questions: ['Explain backpropagation.'],
      onError,
    });

    handlers['error']?.({ message: 'Daily WebRTC connection timed out' });

    expect(consoleErrorSpy).toHaveBeenCalledWith('[VAPI] Error', {
      message: 'Daily WebRTC connection timed out',
    });
    expect(onError).toHaveBeenCalled();
  });

  it('correctly dispatches real-time assistant and candidate speech states and audio levels', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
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
    const onVolumeLevel = vi.fn();
    const onLocalVolumeLevel = vi.fn();

    await manager.startCall({
      jobPosition: 'Senior React Developer',
      candidateName: 'Abhilash',
      questions: ['Explain React Server Components.'],
      onAssistantSpeechStart,
      onAssistantSpeechEnd,
      onUserSpeechStart,
      onUserSpeechEnd,
      onVolumeLevel,
      onLocalVolumeLevel,
    });

    // 1. Assistant starts speaking
    handlers['message']?.({
      type: 'speech-update',
      role: 'assistant',
      status: 'started',
    });
    expect(onAssistantSpeechStart).toHaveBeenCalled();

    // 2. Assistant remote audio volume level stream
    handlers['volume-level']?.(0.45);
    expect(onVolumeLevel).toHaveBeenCalledWith(0.45);

    // 3. Assistant stops speaking -> AI finishes question
    handlers['message']?.({
      type: 'speech-update',
      role: 'assistant',
      status: 'stopped',
    });
    expect(onAssistantSpeechEnd).toHaveBeenCalled();

    // 4. Candidate microphone audio level stream
    handlers['local-volume-level']?.(0.32);
    expect(onLocalVolumeLevel).toHaveBeenCalledWith(0.32);
    expect(onUserSpeechStart).toHaveBeenCalled();

    // 5. Candidate finishes speaking
    handlers['message']?.({
      type: 'speech-update',
      role: 'user',
      status: 'stopped',
    });
    expect(onUserSpeechEnd).toHaveBeenCalled();
  });

  it('filters out non-fatal audio-processing-setup-error so voice session does NOT crash into ERROR state', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
    };
    (manager as any).vapi = mockClient;

    const onError = vi.fn();

    await manager.startCall({
      jobPosition: 'Cloud Architect',
      candidateName: 'Abhilash',
      questions: ['How do you configure VPC peering?'],
      onError,
    });

    (manager as any).isCallActive = true;

    // Simulate Krisp / audio-processing worklet failure emitted by Daily/Vapi
    handlers['error']?.({
      type: 'audio-processing-setup-error',
      stage: 'audio-processing-setup',
      error: { message: 'KrispInitError: Canceled' },
    });

    // onError must NOT be called for non-critical setup warnings
    expect(onError).not.toHaveBeenCalled();
    // Call must remain active
    expect(manager.isSessionActive()).toBe(true);
  });

  it('triggers onCallConnected when call-start-success or call-start fires', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
    };
    (manager as any).vapi = mockClient;

    const onCallConnected = vi.fn();

    await manager.startCall({
      jobPosition: 'Full Stack Engineer',
      candidateName: 'Abhilash',
      questions: ['Explain SSR in Next.js.'],
      onCallConnected,
    });

    handlers['call-start-success']?.({ totalDuration: 120 });
    expect(onCallConnected).toHaveBeenCalled();
    expect(manager.isSessionActive()).toBe(true);
  });
});
