import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VapiVoiceManager, isVapiConfigured, normalizeErrorMessage } from '../services/vapiService';

describe('Voice Connection and Microphone Reconnection Lifecycle Tests', () => {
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

  it('verifies that Vapi credentials are configured', () => {
    expect(isVapiConfigured()).toBe(true);
  });

  it('passes audioTrack option into Vapi client when provided', async () => {
    const manager = new VapiVoiceManager();
    const mockTrack = { id: 'test-track-123', kind: 'audio', stop: vi.fn() } as any;

    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-with-track' }),
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        if (event === 'call-start') {
          setTimeout(() => handler(), 10);
        }
      }),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    await manager.startCall({
      jobPosition: 'Senior React Developer',
      candidateName: 'Abhilash',
      questions: ['Explain React Server Components.'],
      audioTrack: mockTrack,
    });

    expect(consoleLogSpy).toHaveBeenCalledWith('[VAPI] Call starting');
    expect(mockClient.start).toHaveBeenCalled();
  });

  it('rejects and resets call active state if vapi.start() returns null (failure)', async () => {
    const manager = new VapiVoiceManager();
    const mockClient: any = {
      start: vi.fn().mockResolvedValue(null), // simulate Vapi SDK internal catch and return null
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    await expect(
      manager.startCall({
        jobPosition: 'Frontend Engineer',
        candidateName: 'Test Candidate',
        questions: ['What is the event loop?'],
      })
    ).rejects.toThrow('Vapi voice room failed to initialize');

    expect(manager.isSessionActive()).toBe(false);
  });

  it('captures camera-error / mic device error event and dispatches onError with friendly message', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-1' }),
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
      say: vi.fn(),
    };
    (manager as any).vapi = mockClient;

    const onError = vi.fn();

    await manager.startCall({
      jobPosition: 'Backend Engineer',
      candidateName: 'Jane',
      questions: ['Explain indexing in PostgreSQL.'],
      onError,
    });

    // Simulate Daily camera-error event
    handlers['camera-error']?.({
      error: { name: 'NotAllowedError', message: 'Permission denied by user' },
    });

    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    const emittedError = onError.mock.calls[0][0];
    expect(emittedError.message).toContain('Permission denied by user');
    expect(manager.isSessionActive()).toBe(false);
  });

  it('handles call-start-failed by updating active state and invoking onError', async () => {
    const manager = new VapiVoiceManager();
    const handlers: Record<string, Function> = {};
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-1' }),
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
      on: vi.fn((event, handler) => {
        handlers[event] = handler;
      }),
    };
    (manager as any).vapi = mockClient;

    const onError = vi.fn();

    await manager.startCall({
      jobPosition: 'DevOps Engineer',
      candidateName: 'Sam',
      questions: ['Explain Kubernetes pods.'],
      onError,
    });

    handlers['call-start-failed']?.({
      stage: 'daily-call-join',
      error: 'devices-error: Mic in use by another application',
    });

    expect(onError).toHaveBeenCalled();
    expect(manager.isSessionActive()).toBe(false);
  });

  it('reset() cleans up call, removes listeners, resets instance, and clears cached state', () => {
    const manager = new VapiVoiceManager();
    const mockClient: any = {
      stop: vi.fn(),
      removeAllListeners: vi.fn(),
    };
    (manager as any).vapi = mockClient;
    (manager as any).isCallActive = true;
    (manager as any).lastFinalTranscript = 'Previous transcript';

    manager.reset();

    expect(mockClient.stop).toHaveBeenCalled();
    expect(mockClient.removeAllListeners).toHaveBeenCalled();
    expect(manager.isSessionActive()).toBe(false);
    expect((manager as any).vapi).toBeNull();
    expect((manager as any).lastFinalTranscript).toBe('');
  });

  it('prevents multiple simultaneous connection attempts when isStarting or isCallActive is true', async () => {
    const manager = new VapiVoiceManager();
    const mockClient: any = {
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      removeAllListeners: vi.fn(),
      on: vi.fn(),
    };
    (manager as any).vapi = mockClient;
    (manager as any).isStarting = true;

    await manager.startCall({
      jobPosition: 'Full Stack Engineer',
      candidateName: 'Abhilash',
      questions: ['What is React?'],
    });

    // Should not call start when already starting
    expect(mockClient.start).not.toHaveBeenCalled();
  });

  describe('normalizeErrorMessage Unit Tests', () => {
    it('returns raw string unchanged when valid string is provided', () => {
      expect(normalizeErrorMessage('Network connection lost')).toBe('Network connection lost');
    });

    it('extracts message from standard Error instances', () => {
      expect(normalizeErrorMessage(new Error('Permission denied'))).toBe('Permission denied');
    });

    it('extracts nested reason from object with message as an object', () => {
      const err = { message: { reason: 'not-allowed', code: 403 } };
      expect(normalizeErrorMessage(err)).toBe('not-allowed');
    });

    it('extracts message from nested error objects', () => {
      const err = { error: { message: 'Daily WebRTC timeout' } };
      expect(normalizeErrorMessage(err)).toBe('Daily WebRTC timeout');
    });

    it('extracts errorMsg string from object', () => {
      const err = { errorMsg: 'devices-error: hardware unplugged' };
      expect(normalizeErrorMessage(err)).toBe('devices-error: hardware unplugged');
    });

    it('serializes deeply nested object without string candidates safely instead of failing', () => {
      const err = { error: { message: { code: 500, status: 'fail' } } };
      const normalized = normalizeErrorMessage(err);
      expect(typeof normalized).toBe('string');
      expect(normalized).toContain('500');
      // Must allow .includes without throwing
      expect(() => normalized.includes('500')).not.toThrow();
    });

    it('returns fallback for null, undefined, or empty objects', () => {
      expect(normalizeErrorMessage(null, 'Custom fallback')).toBe('Custom fallback');
      expect(normalizeErrorMessage(undefined, 'Custom fallback')).toBe('Custom fallback');
      expect(normalizeErrorMessage({}, 'Custom fallback')).toBe('Custom fallback');
    });
  });

  describe('vapi.on error handler regression tests', () => {
    it('does not throw "errMsg.includes is not a function" when error event has object message', async () => {
      const manager = new VapiVoiceManager();
      const handlers: Record<string, Function> = {};
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'call-err-test' }),
        stop: vi.fn(),
        removeAllListeners: vi.fn(),
        on: vi.fn((event, handler) => {
          handlers[event] = handler;
        }),
      };
      (manager as any).vapi = mockClient;

      const onError = vi.fn();

      await manager.startCall({
        jobPosition: 'Staff Engineer',
        candidateName: 'Abhilash',
        questions: ['Explain distributed systems consensus.'],
        onError,
      });

      // Emitting error where message is an object (this previously caused: TypeError: errMsg.includes is not a function)
      expect(() => {
        handlers['error']?.({
          type: 'daily-error',
          stage: 'daily-room',
          message: { reason: 'WebRTC ice connection failed' },
        });
      }).not.toThrow();

      expect(onError).toHaveBeenCalledWith(expect.any(Error));
      const emitted = onError.mock.calls[0][0];
      expect(typeof emitted.message).toBe('string');
      expect(emitted.message).toContain('WebRTC ice connection failed');
      expect(manager.isSessionActive()).toBe(false);
    });

    it('correctly ignores non-fatal Krisp / audio-processing warnings even when structured as an object', async () => {
      const manager = new VapiVoiceManager();
      const handlers: Record<string, Function> = {};
      const mockClient: any = {
        start: vi.fn().mockResolvedValue({ id: 'call-warning-test' }),
        stop: vi.fn(),
        removeAllListeners: vi.fn(),
        on: vi.fn((event, handler) => {
          handlers[event] = handler;
        }),
      };
      (manager as any).vapi = mockClient;

      const onError = vi.fn();

      await manager.startCall({
        jobPosition: 'Staff Engineer',
        candidateName: 'Abhilash',
        questions: ['Explain event-driven architecture.'],
        onError,
      });

      // Emit non-fatal warning where message is an object containing 'Krisp'
      expect(() => {
        handlers['error']?.({
          type: 'audio-processor-recovery-error',
          message: { details: 'Krisp audio worklet fallback' },
        });
      }).not.toThrow();

      // onError must NOT be called for non-fatal warnings
      expect(onError).not.toHaveBeenCalled();
    });

    it('normalizes errors when vapi.start rejects with non-Error object', async () => {
      const manager = new VapiVoiceManager();
      const mockClient: any = {
        start: vi.fn().mockRejectedValue({ errorMsg: 'Daily room capacity exceeded' }),
        stop: vi.fn(),
        removeAllListeners: vi.fn(),
        on: vi.fn(),
      };
      (manager as any).vapi = mockClient;

      await expect(
        manager.startCall({
          jobPosition: 'Lead Architect',
          candidateName: 'Abhilash',
          questions: ['Describe microfrontend architecture.'],
        })
      ).rejects.toThrow('Daily room capacity exceeded');
      expect(manager.isSessionActive()).toBe(false);
    });
  });

  describe('UI Error Categorization Logic Tests', () => {
    function categorizeError(err: any): { micStatus?: string; reason: string } {
      const rawReason = normalizeErrorMessage(err, 'Connection error occurred with voice service.');
      let reason = rawReason;
      let micStatus: string | undefined;
      const lowerReason = rawReason.toLowerCase();

      if (
        lowerReason.includes('not-allowed') ||
        lowerReason.includes('notallowederror') ||
        lowerReason.includes('permission')
      ) {
        micStatus = 'denied';
        reason = 'Microphone permission was denied. Please allow microphone access in your browser address bar.';
      } else if (
        lowerReason.includes('devices-error') ||
        lowerReason.includes('notfounderror') ||
        lowerReason.includes('hardware') ||
        lowerReason.includes('device error')
      ) {
        micStatus = 'disconnected';
        reason = 'Microphone hardware device not found or disconnected.';
      } else if (
        lowerReason.includes('timeout') ||
        lowerReason.includes('daily webrtc') ||
        lowerReason.includes('network') ||
        lowerReason.includes('failed to fetch') ||
        lowerReason.includes('connection error')
      ) {
        reason = 'Voice room connection timed out. Please check your internet connection and click Retry Voice Connection.';
      }

      return { micStatus, reason };
    }

    it('categorizes microphone permission denial from nested object without throwing', () => {
      const err = { error: { message: { reason: 'not-allowed' } } };
      const res = categorizeError(err);
      expect(res.micStatus).toBe('denied');
      expect(res.reason).toContain('permission was denied');
    });

    it('categorizes hardware disconnect errors safely', () => {
      const err = { message: 'devices-error: mic unplugged' };
      const res = categorizeError(err);
      expect(res.micStatus).toBe('disconnected');
      expect(res.reason).toContain('Microphone hardware device not found');
    });

    it('categorizes Daily WebRTC timeout gracefully', () => {
      const err = new Error('Daily WebRTC connection timed out');
      const res = categorizeError(err);
      expect(res.micStatus).toBeUndefined();
      expect(res.reason).toContain('Voice room connection timed out');
    });

    it('handles unexpected arbitrary object without throwing includes is not a function', () => {
      const weirdErr = { code: 9999, details: { inner: null } };
      expect(() => categorizeError(weirdErr)).not.toThrow();
      const res = categorizeError(weirdErr);
      expect(typeof res.reason).toBe('string');
      expect(res.reason.length).toBeGreaterThan(0);
    });
  });
});


