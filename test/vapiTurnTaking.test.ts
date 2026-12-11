import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VapiVoiceManager, formatEnglishTranscript } from '../services/vapiService';

describe('Vapi Turn-Taking and Call Guard Verification', () => {
  let mockVapiInstance: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapiInstance = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'call-123' }),
      stop: vi.fn(),
      say: vi.fn(),
      setMuted: vi.fn(),
    };

    manager = new VapiVoiceManager();
    // Inject mock vapi instance
    (manager as any).vapi = mockVapiInstance;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  it('starts in inactive state', () => {
    expect(manager.isSessionActive()).toBe(false);
  });

  it('removes prior event listeners before starting a new call to prevent duplicate listeners', async () => {
    await manager.startCall({
      jobPosition: 'Machine Learning Engineer',
      candidateName: 'Test Candidate',
      questions: ['What is overfitting?'],
    });

    expect(mockVapiInstance.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(mockVapiInstance.on).toHaveBeenCalledWith('call-start', expect.any(Function));
    expect(mockVapiInstance.on).toHaveBeenCalledWith('call-end', expect.any(Function));
    expect(mockVapiInstance.on).not.toHaveBeenCalledWith('speech-start', expect.any(Function));
    expect(mockVapiInstance.on).not.toHaveBeenCalledWith('speech-end', expect.any(Function));
    expect(mockVapiInstance.on).toHaveBeenCalledWith('message', expect.any(Function));
  });

  it('passes patient turn-taking (startSpeakingPlan) and instant interruption (stopSpeakingPlan) overrides', async () => {
    await manager.startCall({
      jobPosition: 'Frontend Engineer',
      candidateName: 'Alex',
      questions: ['Explain Virtual DOM.'],
    });

    expect(mockVapiInstance.start).toHaveBeenCalledTimes(1);
    const startArgs = mockVapiInstance.start.mock.calls[0];

    // Whether assistant ID or inline config is used, turn-taking plans must be supplied
    const passedConfig = startArgs.length > 1 ? startArgs[1] : startArgs[0];
    expect(passedConfig.startSpeakingPlan).toBeDefined();
    expect(passedConfig.startSpeakingPlan.waitSeconds).toBe(1.2);
    expect(passedConfig.startSpeakingPlan.smartEndpointingEnabled).toBe(true);

    expect(passedConfig.stopSpeakingPlan).toBeDefined();
    expect(passedConfig.stopSpeakingPlan.numWords).toBe(1);
    expect(passedConfig.stopSpeakingPlan.voiceSeconds).toBe(0.35);
    expect(passedConfig.stopSpeakingPlan.acknowledgementPhrases).toContain('um');
    expect(passedConfig.stopSpeakingPlan.interruptionPhrases).toContain('actually');
    expect(passedConfig.backgroundSpeechDenoisingPlan.smartDenoisingPlan.enabled).toBe(true);
    expect(passedConfig.transcriber.model).toBe('nova-3');
    expect(passedConfig.silenceTimeoutSeconds).toBe(600);
    expect(passedConfig.maxDurationSeconds).toBe(3600);
    expect(passedConfig.endCallFunctionEnabled).toBe(false);
    expect(passedConfig.endCallPhrases).toEqual([]);
  });

  it('blocks duplicate call attempts when a call is active or starting', async () => {
    (manager as any).isCallActive = true;

    await manager.startCall({
      jobPosition: 'DevOps Engineer',
      candidateName: 'Sam',
      questions: ['Explain Docker.'],
    });

    // Should NOT have called start on Vapi because call was already active
    expect(mockVapiInstance.start).not.toHaveBeenCalled();
  });

  it('routes mute and say controls to Vapi when active, and ignores when inactive', () => {
    // Inactive: should not call vapi
    manager.say('Hello candidate');
    manager.setMuted(true);
    expect(mockVapiInstance.say).not.toHaveBeenCalled();
    expect(mockVapiInstance.setMuted).not.toHaveBeenCalled();

    // Active: should call vapi
    (manager as any).isCallActive = true;
    manager.say('Question 2: What is gradient descent?');
    manager.setMuted(true);
    expect(mockVapiInstance.say).toHaveBeenCalledWith(
      'Question 2: What is gradient descent?',
      false,
      true,
      true
    );
    expect(mockVapiInstance.setMuted).toHaveBeenCalledWith(true);
  });

  it('cleans up listeners and sets active state to false on stopCall()', () => {
    (manager as any).isCallActive = true;
    manager.stopCall();

    expect(mockVapiInstance.stop).toHaveBeenCalledTimes(1);
    expect(mockVapiInstance.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(manager.isSessionActive()).toBe(false);
  });

  it('deduplicates consecutive identical final transcript messages', async () => {
    const transcriptsReceived: { text: string; isUser: boolean }[] = [];

    await manager.startCall({
      jobPosition: 'QA Engineer',
      candidateName: 'Taylor',
      questions: ['Explain regression testing.'],
      onTranscript: (text, isUser) => {
        transcriptsReceived.push({ text, isUser });
      },
    });

    // Retrieve the registered message handler
    const messageCall = mockVapiInstance.on.mock.calls.find((call: any[]) => call[0] === 'message');
    expect(messageCall).toBeDefined();
    const messageHandler = messageCall[1];

    // Emit partial transcript
    messageHandler({
      type: 'transcript',
      role: 'user',
      transcriptType: 'partial',
      transcript: 'I have experience with',
    });
    expect(transcriptsReceived.length).toBe(0);

    // Emit final transcript
    messageHandler({
      type: 'transcript',
      role: 'user',
      transcriptType: 'final',
      transcript: 'I have experience with Jest and Cypress.',
    });
    expect(transcriptsReceived.length).toBe(1);
    expect(transcriptsReceived[0].text).toBe('I have experience with Jest and Cypress.');

    // Emit duplicate final transcript with same text and role
    messageHandler({
      type: 'transcript',
      role: 'user',
      transcriptType: 'final',
      transcript: 'I have experience with Jest and Cypress.',
    });
    // Should NOT add a duplicate!
    expect(transcriptsReceived.length).toBe(1);

    // Emit a different final transcript from assistant
    messageHandler({
      type: 'transcript',
      role: 'assistant',
      transcriptType: 'final',
      transcript: 'That is great to know. Let us move to the next question.',
    });
    expect(transcriptsReceived.length).toBe(2);
    expect(transcriptsReceived[1].isUser).toBe(false);
  });
});
