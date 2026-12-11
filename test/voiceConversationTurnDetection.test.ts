import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ENDPOINTING_CONFIG,
  isFillerOrNoiseOnlyTranscript,
  looksLikeIncompleteUtterance,
  computeAdaptiveSilenceTimeoutMs,
  mergeCandidateTranscriptChunk,
  evaluateCandidateTurnReadiness,
  estimateAiSpeechPlaybackMs,
} from '../services/voiceTurnController';
import {
  VapiVoiceManager,
  VAPI_PROFESSIONAL_TURN_TAKING,
  VAPI_PROFESSIONAL_VOICE,
} from '../services/vapiService';

describe('Critical Fix: Two-Way Voice Conversation, Endpointing & Turn-Taking', () => {
  let mockVapi: any;
  let manager: VapiVoiceManager;

  beforeEach(() => {
    mockVapi = {
      removeAllListeners: vi.fn(),
      on: vi.fn(),
      start: vi.fn().mockResolvedValue({ id: 'vapi-turn-test' }),
      stop: vi.fn().mockResolvedValue(undefined),
      say: vi.fn(),
      setMuted: vi.fn(),
    };
    manager = new VapiVoiceManager();
    (manager as any).vapi = mockVapi;
    (manager as any).isCallActive = false;
    (manager as any).isStarting = false;
  });

  it('1. Candidate pauses for 0.5 seconds and continues speaking without premature cutoff or lost speech', () => {
    const part1 = 'In my final year project I built an API gateway';
    const part2 = 'that handles rate limiting with Redis.';

    // At 500ms silence, turn MUST NOT be finalized
    const checkAt500ms = evaluateCandidateTurnReadiness({
      transcript: part1,
      silenceDurationMs: 500,
      speechDurationMs: 2400,
      msSinceLastTranscriptEvent: 800,
    });
    expect(checkAt500ms.ready).toBe(false);
    expect(checkAt500ms.reason).toBe('silence_below_threshold');

    // Candidate continues after 0.5s pause: chunks concatenate seamlessly
    const combined = mergeCandidateTranscriptChunk(part1, part2, 'delta');
    expect(combined).toBe(
      'In my final year project I built an API gateway that handles rate limiting with Redis.'
    );
  });

  it('2. Candidate pauses for 1 second and continues speaking without losing buffer or advancing turn', () => {
    const part1 = 'We evaluated PostgreSQL indexing performance';
    const part2 = 'and added composite B-tree indexes for faster lookups.';

    const checkAt1000ms = evaluateCandidateTurnReadiness({
      transcript: part1,
      silenceDurationMs: 1000,
      speechDurationMs: 2200,
      msSinceLastTranscriptEvent: 1000,
    });
    expect(checkAt1000ms.ready).toBe(false);
    expect(checkAt1000ms.reason).toBe('silence_below_threshold');

    const combined = mergeCandidateTranscriptChunk(part1, part2, 'delta');
    expect(combined).toContain('PostgreSQL indexing performance');
    expect(combined).toContain('composite B-tree indexes');
  });

  it('3. Candidate pauses for 2 seconds mid-thought and continues speaking without truncation', () => {
    // Mid-thought trailing connector ("and" / "because") extends endpointing grace window beyond 2.0s
    const midThought = 'For caching we chose Redis instead of in-memory maps because';
    expect(looksLikeIncompleteUtterance(midThought)).toBe(true);

    const adaptiveMs = computeAdaptiveSilenceTimeoutMs({ transcript: midThought });
    expect(adaptiveMs).toBeGreaterThan(2000);
    expect(adaptiveMs).toBe(ENDPOINTING_CONFIG.incompleteThoughtSilenceMs);

    const checkAt2000ms = evaluateCandidateTurnReadiness({
      transcript: midThought,
      silenceDurationMs: 2000,
      speechDurationMs: 3100,
      msSinceLastTranscriptEvent: 2000,
    });
    expect(checkAt2000ms.ready).toBe(false);
    expect(checkAt2000ms.reason).toBe('silence_below_threshold');

    const continuation = 'Redis persists state across multiple backend replicas.';
    const combined = mergeCandidateTranscriptChunk(midThought, continuation, 'delta');
    expect(combined).toBe(
      'For caching we chose Redis instead of in-memory maps because Redis persists state across multiple backend replicas.'
    );
  });

  it('4. Candidate gives a long multi-pause answer with overlapping chunks and preserves full response', () => {
    const chunks = [
      'During my internship I worked on an ML pipeline',
      'worked on an ML pipeline that classified customer tickets and',
      'reduced triage latency by forty percent using batch embeddings.',
    ];

    let buffer = '';
    for (const chunk of chunks) {
      buffer = mergeCandidateTranscriptChunk(buffer, chunk, 'delta');
    }

    // Overlap words ("worked on an ML pipeline") must be deduplicated cleanly while preserving start and end
    expect(buffer).toBe(
      'During my internship I worked on an ML pipeline that classified customer tickets and reduced triage latency by forty percent using batch embeddings.'
    );

    const readiness = evaluateCandidateTurnReadiness({
      transcript: buffer,
      silenceDurationMs: 1950,
      speechDurationMs: 9500,
      msSinceLastTranscriptEvent: 1950,
    });
    expect(readiness.ready).toBe(true);
    expect(readiness.reason).toBe('ready');
  });

  it('5. Candidate says only "hmm" or "okay" or noise - ignored as incomplete non-answer without advancing', () => {
    const fillerSamples = ['hmm', 'umm', 'okay', 'um okay', 'uh', '[inaudible]', '[noise]', 'mhm'];

    for (const sample of fillerSamples) {
      expect(isFillerOrNoiseOnlyTranscript(sample)).toBe(true);
      const evaluation = evaluateCandidateTurnReadiness({
        transcript: sample,
        silenceDurationMs: 3000,
        speechDurationMs: 800,
        msSinceLastTranscriptEvent: 3000,
      });
      expect(evaluation.ready).toBe(false);
      expect(evaluation.isFillerOnly).toBe(true);
      expect(evaluation.reason).toBe('filler_or_noise_only');
    }

    // Meaningful technical answer must NOT be treated as filler
    expect(isFillerOrNoiseOnlyTranscript('PostgreSQL uses MVCC for isolation.')).toBe(false);
  });

  it('6. Candidate finishes a complete substantive answer and commits cleanly after adaptive silence', () => {
    const completeAnswer =
      'I implemented JWT authentication with refresh tokens and role-based authorization middleware.';

    const tooEarly = evaluateCandidateTurnReadiness({
      transcript: completeAnswer,
      silenceDurationMs: 500,
      speechDurationMs: 4200,
      msSinceLastTranscriptEvent: 900,
    });
    expect(tooEarly.ready).toBe(false);

    const completed = evaluateCandidateTurnReadiness({
      transcript: completeAnswer,
      silenceDurationMs: 1900,
      speechDurationMs: 4200,
      msSinceLastTranscriptEvent: 1900,
    });
    expect(completed.ready).toBe(true);
    expect(completed.isFillerOnly).toBe(false);
    expect(completed.reason).toBe('ready');
  });

  it('7. AI delivers a long complete question in one turn without fragmenting into separate chat messages', async () => {
    // Voice chunkPlan prevents fragmenting short clauses, and transcriptionEndpointingPlan adds patient wait
    expect(VAPI_PROFESSIONAL_VOICE.chunkPlan).toEqual({
      enabled: true,
      minCharacters: 80,
    });
    expect(VAPI_PROFESSIONAL_TURN_TAKING.startSpeakingPlan.transcriptionEndpointingPlan).toEqual({
      onPunctuationSeconds: 1.5,
      onNoPunctuationSeconds: 2.2,
      onNumberSeconds: 1.6,
    });

    const deliveredAssistantTurns: string[] = [];
    await manager.startCall({
      jobPosition: 'Electronics & Embedded Engineer',
      candidateName: 'Kavya',
      questions: [
        'Can you tell me about a project or assignment you completed during your studies? What was your role, what challenges did you face, and what did you learn from the experience?',
      ],
      onTranscript: (text, isUser) => {
        if (!isUser) deliveredAssistantTurns.push(text);
      },
    });

    const messageHandler = mockVapi.on.mock.calls.find((c: any[]) => c[0] === 'message')[1];

    // Simulate assistant speaking and Vapi emitting split sentence fragments before assistant speech stops
    messageHandler({ type: 'speech-update', role: 'assistant', status: 'started' });
    messageHandler({
      type: 'transcript',
      role: 'assistant',
      transcriptType: 'final',
      transcript: 'Can you tell me about a project or assignment you completed during your studies?',
    });
    messageHandler({
      type: 'transcript',
      role: 'assistant',
      transcriptType: 'final',
      transcript: 'What was your role, what challenges did you face, and what did you learn from the experience?',
    });

    // Must NOT emit fragmented partial question turns while assistant is still speaking
    expect(deliveredAssistantTurns.length).toBe(0);

    messageHandler({ type: 'speech-update', role: 'assistant', status: 'stopped' });

    // Once assistant completes the question turn, a single unified question is delivered
    expect(deliveredAssistantTurns.length).toBe(1);
    expect(deliveredAssistantTurns[0]).toContain('project or assignment you completed during your studies');
    expect(deliveredAssistantTurns[0]).toContain('what did you learn from the experience?');

    // Playback ceiling estimation gives generous window so long questions are never cut off mid-speech
    const estimatedMs = estimateAiSpeechPlaybackMs(deliveredAssistantTurns[0], 0.95);
    expect(estimatedMs).toBeGreaterThan(15000);
  });

  it('8. Candidate speaks or mic picks up ambient noise while AI is responding - no overlap or false turn', async () => {
    const onUserSpeechStart = vi.fn();
    await manager.startCall({
      jobPosition: 'Backend Engineer',
      candidateName: 'Arjun',
      questions: ['Explain event loops in Node.js.'],
      onUserSpeechStart,
    });

    // Low ambient noise (0.02 < 0.06 vadSpeechThreshold) must NOT trigger speech start
    const localVolHandler = mockVapi.on.mock.calls.find((c: any[]) => c[0] === 'local-volume-level')[1];
    localVolHandler(0.02);
    expect(onUserSpeechStart).not.toHaveBeenCalled();

    // Real voice onset above threshold (0.12 > 0.06) triggers speech callback
    localVolHandler(0.12);
    expect(onUserSpeechStart).toHaveBeenCalledTimes(1);

    // Verify interview page guards against AI playback overlap and echoes during AI_SPEAKING
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app', 'interview', '[id]', 'page.tsx'),
      'utf-8'
    );
    expect(pageSrc).toContain('aiPlaybackGenerationRef');
    expect(pageSrc).toContain("isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING'");
    expect(pageSrc).toContain('ENDPOINTING_CONFIG.gentleSilencePrompt');
  });

  it('9. Delayed network/streaming transcript chunks extend waiting instead of truncating the answer', () => {
    // Even if silence clock crossed 1850ms, if a streaming transcript arrived 300ms ago or interim is pending,
    // readiness checks hold the turn open so late audio/transcript chunks are not discarded
    const delayedStreamCheck = evaluateCandidateTurnReadiness({
      transcript: 'We used Kubernetes with horizontal pod autoscaling',
      silenceDurationMs: 1900,
      speechDurationMs: 3500,
      msSinceLastTranscriptEvent: 300,
      hasPendingInterim: true,
    });

    expect(delayedStreamCheck.ready).toBe(false);
    expect(delayedStreamCheck.requiredSilenceMs).toBe(ENDPOINTING_CONFIG.incompleteThoughtSilenceMs);
  });
});
