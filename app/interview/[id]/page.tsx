'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Bot,
  Mic,
  MicOff,
  RotateCcw,
  ArrowRight,
  CheckCircle2,
  Volume2,
  AlertCircle,
  FileText,
  User,
  Square,
  Send,
  Code2,
  ExternalLink,
} from 'lucide-react';
import { AmbientParticles } from '@/components/ui/Robot3D';
import { toast } from 'sonner';
import PreInterviewChecklist from '@/components/PreInterviewChecklist';
import type { MicStatus } from '@/components/VoiceWaveform';
import { VoiceActions, VoiceInterviewShell, VoiceStage, VoiceTimer } from '@/components/voice/VoiceInterviewView';
import CodingWorkspace from '@/components/coding/CodingWorkspace';
import {
  isVapiConfigured,
  vapiVoiceManager,
  formatEnglishTranscript,
  buildInterviewKeyterms,
  normalizeErrorMessage,
  applyIndianEnglishUtteranceSettings,
  unlockPersistentInterviewAudio,
  unlockPersistentInterviewAudioAsync,
  getPersistentAudioContext,
  INDIAN_ENGLISH_LOCALE,
  INDIAN_ENGLISH_SPEECH_RATE,
} from '@/services/vapiService';
import { confirmsInterviewReadiness, INTERVIEW_OPENING, INTERVIEW_READINESS_QUESTION, isInterviewReadinessPrompt, normalizeInterviewSpeech, type InterviewOpeningPhase } from '@/services/interviewOpening';
import {
  ENDPOINTING_CONFIG,
  evaluateCandidateTurnReadiness,
  mergeCandidateTranscriptChunk,
  isFillerOrNoiseOnlyTranscript,
  estimateAiSpeechPlaybackMs,
} from '@/services/voiceTurnController';
import { supabase, isSupabaseConfigured } from '@/services/supabaseClient';
import { isRepeatRequest, classifyConversationalRequest, stripCompletionPhrase } from '@/services/answerValidationService';
import { hasKannadaContent, hasNonLatinScript } from '@/services/translationService';
import { createCorrelationId, logOrchestrationEvent } from '@/services/interviewLogger';
import InterviewCompletion from '@/components/dashboard/InterviewCompletion';
import { getClientAuthHeaders } from '@/services/authClient';
import { getLiveAudioTrack, releaseMicrophoneStream, requestUsableMicrophoneStream } from '@/services/microphoneCapture';
import { INPUT_RECOVERY_SIGNAL_MS, measureInputMismatch, type InputMismatch } from '@/services/voiceInputRecovery';
import { QuestionItem } from '@/types/database';
import {
  DSA_ANNOUNCEMENT_TEXT,
  UnifiedInterviewStage,
  isDsaPausedInterviewStage,
  normalizeInterviewStage,
} from '@/types/coding';

/**
 * Strict 10-State Production Finite State Machine (Section 3)
 */
export type InterviewState =
  | 'INITIALIZING'
  | 'AI_SPEAKING'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'VALIDATING_ANSWER'
  | 'EVALUATING_ANSWER'
  | 'RETRYING_ANSWER'
  | 'PREPARING_NEXT_QUESTION'
  | 'CODING_ROUND_ACTIVE'
  | 'INTERVIEW_COMPLETED'
  | 'RECONNECTING'
  | 'ERROR';

export type ConversationState = InterviewState;

/**
 * Backward compatibility alias for components expecting legacy VoiceInterviewState
 */
export type VoiceInterviewState = InterviewState | 'IDLE' | 'CONNECTING' | 'RECONNECTING' | 'CONNECTED' | 'AI_LISTENING' | 'CANDIDATE_SPEAKING' | 'END_OF_SPEECH_DETECTED' | 'FINALIZING_TRANSCRIPT' | 'PROCESSING' | 'PROCESSING_RESPONSE' | 'AI_RESPONDING' | 'ENDED' | 'COMPLETED';

/**
 * Structured Observability Event Types (Section 12)
 */
export type InterviewEventType =
  | 'MICROPHONE_INITIALIZED'
  | 'AUDIO_CAPTURE_STARTED'
  | 'AUDIO_CHUNK_RECEIVED'
  | 'AUDIO_CHUNK_SENT'
  | 'PROVIDER_CONNECTED'
  | 'TRANSCRIPTION_PARTIAL'
  | 'TRANSCRIPTION_FINAL'
  | 'SPEECH_END_DETECTED'
  | 'CANDIDATE_TURN_COMPLETED'
  | 'ANSWER_VALIDATION_STARTED'
  | 'ANSWER_VALIDATION_COMPLETED'
  | 'ANSWER_REJECTED'
  | 'ANSWER_EVALUATION_STARTED'
  | 'ANSWER_EVALUATION_COMPLETED'
  | 'ANSWER_SAVED'
  | 'AI_RESPONSE_STARTED'
  | 'AI_RESPONSE_COMPLETED'
  | 'NEXT_QUESTION_TRIGGERED'
  | 'ERROR';

export interface ConversationMessage {
  id: string;
  interview_id?: string;
  speaker: 'ai' | 'candidate';
  role: 'assistant' | 'user';
  content: string;
  timestamp: string;
  turnNumber: number;
  questionIndex?: number;
  questionTitle?: string;
  status?: 'final' | 'interim' | 'thinking';
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Maximum controlled Vapi WebRTC reconnect attempts before surfacing a manual recovery prompt. */
const MAX_VAPI_RECONNECT_ATTEMPTS = 3;

export default function CandidateInterviewRoom() {
  const params = useParams();
  const router = useRouter();
  const rawId = (params?.id || params?.interview_id) as string;
  const interviewId = rawId ? rawId.trim() : '';

  // Interview state
  const [interview, setInterview] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Candidate session state
  const [candidate, setCandidate] = useState<{ fullname: string; email?: string; sampleIntroduction?: string } | null>(null);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submissionResult, setSubmissionResult] = useState<any | null>(null);

  // Real-Time Production Finite State Machine
  const [conversationState, setConversationState] = useState<ConversationState>('INITIALIZING');
  const conversationStateRef = useRef<ConversationState>('INITIALIZING');
  const [, setMicrophonePermission] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [micStatus, setMicStatus] = useState<MicStatus>('idle');
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [voiceInputWarning, setVoiceInputWarning] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [audioBlockedText, setAudioBlockedText] = useState<string | null>(null);
  const [isCandidateSpeaking, setIsCandidateSpeaking] = useState<boolean>(false);
  const [isVoiceConnected, setIsVoiceConnected] = useState<boolean>(false);

  // Synchronized state updater
  const updateConversationState = (newState: ConversationState) => {
    conversationStateRef.current = newState;
    setConversationState(newState);
  };

  const claimTranscriptProvider = (provider: 'vapi' | 'browser'): boolean => {
    if (transcriptProviderRef.current === 'none') {
      transcriptProviderRef.current = provider;
      console.info('[VOICE PIPELINE] Transcript provider selected for candidate turn.', {
        interviewId,
        questionIndex: currentQuestionIdxRef.current,
        provider,
      });
      return true;
    }
    return transcriptProviderRef.current === provider;
  };

  const clearVapiTranscriptFallback = () => {
    if (vapiTranscriptFallbackTimerRef.current) {
      clearTimeout(vapiTranscriptFallbackTimerRef.current);
      vapiTranscriptFallbackTimerRef.current = null;
    }
  };

  const scheduleVapiTranscriptFallback = () => {
    clearVapiTranscriptFallback();
    if (!vapiVoiceManager.isSessionActive() || transcriptProviderRef.current !== 'none') return;
    vapiTranscriptFallbackTimerRef.current = setTimeout(() => {
      vapiTranscriptFallbackTimerRef.current = null;
      if (
        isCompleted ||
        isMutedRef.current ||
        textInputModeRef.current ||
        isAiSpeakingRef.current ||
        conversationStateRef.current !== 'LISTENING' ||
        transcriptProviderRef.current !== 'none' ||
        !candidateHasSpokenThisTurnRef.current
      ) return;

      console.warn('[VOICE PIPELINE] Vapi detected candidate speech but has not emitted transcript events; starting browser fallback.', {
        interviewId,
        questionIndex: currentQuestionIdxRef.current,
      });
      const started = startSpeechRecognition(true);
      vapiSttFallbackStartedRef.current = started;
    }, 900);
  };

  // Production Observability Logger (Section 12)
  const logInterviewEvent = useCallback(
    (eventName: InterviewEventType, details?: Record<string, any>) => {
      const qIdx = currentQuestionIdxRef.current;
      const state = conversationStateRef.current;
      const prefix = `[${eventName}] [interview_id:${interviewId || 'unknown'}] [q_idx:${qIdx}] [state:${state}]`;
      if (details) {
        console.log(prefix, details);
      } else {
        console.log(prefix);
      }
    },
    [interviewId]
  );

  // Flow State
  const [candidateIntroCompleted, setCandidateIntroCompleted] = useState(false);
  const [hasFollowUpPending, setHasFollowUpPending] = useState(false);
  const [activeQuestionTitle, setActiveQuestionTitle] = useState<string>('Could you briefly introduce yourself?');
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [followUpCountForCurrentQuestion, setFollowUpCountForCurrentQuestion] = useState(0);

  // Unified Interview + Coding Stage State Machine
  const [unifiedStage, setUnifiedStage] = useState<UnifiedInterviewStage>('INTRODUCTION');
  const unifiedStageRef = useRef<UnifiedInterviewStage>('INTRODUCTION');
  const [showInlineCodingWorkspace, setShowInlineCodingWorkspace] = useState(false);
  const [activeCodingSession, setActiveCodingSession] = useState<{
    sessionId: string;
    codingUrl: string;
    questionCount: number;
    difficulty: string;
    durationMinutes: number;
    remainingSeconds: number;
    languages?: string[];
    topics?: string[];
  } | null>(null);
  const [activeCodingToken, setActiveCodingToken] = useState<string | null>(null);
  const activeCodingTokenRef = useRef<string | null>(null);
  const interviewSessionTokenRef = useRef<string | null>(null);

  const persistInterviewSessionToken = useCallback(
    (token: string | null | undefined) => {
      if (!token) return;
      interviewSessionTokenRef.current = token;
      if (typeof window !== 'undefined' && interviewId) {
        try {
          window.sessionStorage.setItem(`interview_session_token_${interviewId}`, token);
        } catch {}
      }
    },
    [interviewId]
  );

  const resolveInterviewSessionToken = useCallback((): string | null => {
    if (interviewSessionTokenRef.current) return interviewSessionTokenRef.current;
    if (typeof window !== 'undefined' && interviewId) {
      try {
        const stored = window.sessionStorage.getItem(`interview_session_token_${interviewId}`);
        if (stored) {
          interviewSessionTokenRef.current = stored;
          return stored;
        }
      } catch {}
    }
    return null;
  }, [interviewId]);

  const getInterviewAuthHeaders = useCallback(
    (extra?: Record<string, string>): Record<string, string> => {
      const headers: Record<string, string> = { ...(extra || {}) };
      const ivTok = resolveInterviewSessionToken();
      if (ivTok) {
        headers['x-interview-session-token'] = ivTok;
      }
      const codingTok = activeCodingTokenRef.current;
      if (codingTok) {
        headers['x-coding-session-token'] = codingTok;
      }
      return headers;
    },
    [resolveInterviewSessionToken]
  );

  const extractTokenFromUrl = useCallback((url?: string | null): string | null => {
    if (!url || !url.includes('?')) return null;
    try {
      const qs = url.slice(url.indexOf('?') + 1);
      return new URLSearchParams(qs).get('token');
    } catch {
      return null;
    }
  }, []);

  const persistCodingSessionToken = useCallback(
    (sessionId: string | undefined, token: string | null) => {
      if (!token) return;
      activeCodingTokenRef.current = token;
      setActiveCodingToken(token);
      if (typeof window !== 'undefined') {
        try {
          if (interviewId) {
            window.sessionStorage.setItem(`coding_token_${interviewId}`, token);
          }
          if (sessionId) {
            window.sessionStorage.setItem(`coding_session_token_${sessionId}`, token);
          }
        } catch {}
      }
    },
    [interviewId]
  );

  const resolveStoredCodingToken = useCallback(
    (sessionId?: string): string | null => {
      if (activeCodingTokenRef.current) return activeCodingTokenRef.current;
      if (typeof window !== 'undefined') {
        try {
          if (sessionId) {
            const bySession = window.sessionStorage.getItem(`coding_session_token_${sessionId}`);
            if (bySession) return bySession;
          }
          if (interviewId) {
            const byIv = window.sessionStorage.getItem(`coding_token_${interviewId}`);
            if (byIv) return byIv;
          }
        } catch {}
      }
      return null;
    },
    [interviewId]
  );

  const buildCodingWorkspaceHref = useCallback(
    (rawUrl: string) => {
      const token = extractTokenFromUrl(rawUrl) || resolveStoredCodingToken();
      let baseUrl = rawUrl;
      if (token && !extractTokenFromUrl(rawUrl)) {
        const sep = rawUrl.includes('?') ? '&' : '?';
        baseUrl = `${rawUrl}${sep}token=${encodeURIComponent(token)}`;
      }
      const sep = baseUrl.includes('?') ? '&' : '?';
      return `${baseUrl}${sep}email=${encodeURIComponent(candidate?.email || '')}&name=${encodeURIComponent(candidate?.fullname || '')}`;
    },
    [candidate?.email, candidate?.fullname, extractTokenFromUrl, resolveStoredCodingToken]
  );
  const isTriggeringDsaRef = useRef<boolean>(false);
  const [isTriggeringDsa, setIsTriggeringDsa] = useState(false);
  const [codingFollowUpSummary, setCodingFollowUpSummary] = useState<any | null>(null);
  const codingFollowUpSummaryRef = useRef<any | null>(null);
  const codingFollowUpQueueRef = useRef<string[]>([]);
  const codingFollowUpIndexRef = useRef<number>(0);
  const codingHandedOffRef = useRef<boolean>(false);
  const notifiedSessionIdsRef = useRef<Set<string>>(new Set());
  const activeCorrelationIdRef = useRef<string>('');
  const pendingCodingAnnouncementRef = useRef<boolean>(false);
  const lastLocalAiTextRef = useRef<string>('');
  const vapiUserSpeechSettleTimerRef = useRef<NodeJS.Timeout | null>(null);
  const vapiTranscriptFallbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const candidateAudioActivityRef = useRef<'unverified' | 'quiet' | 'active'>('unverified');
  const vapiInputMismatchRef = useRef<InputMismatch | null>(null);
  const vapiInputConnectedAtRef = useRef<number | null>(null);
  const vapiTrackRecoveryAttemptedRef = useRef(false);
  const candidateRef = useRef<{ fullname: string; email?: string; sampleIntroduction?: string } | null>(null);
  const interviewRef = useRef<any | null>(null);

  useEffect(() => {
    candidateRef.current = candidate;
  }, [candidate]);

  useEffect(() => {
    interviewRef.current = interview;
  }, [interview]);

  const isCodingPausedStage = (stage: UnifiedInterviewStage) =>
    isDsaPausedInterviewStage(stage);

  const updateUnifiedStage = useCallback(
    (nextStage: UnifiedInterviewStage, skipServerPatch = false) => {
      const normalized = normalizeInterviewStage(nextStage);
      unifiedStageRef.current = normalized;
      setUnifiedStage(normalized);
      if (!skipServerPatch && interviewId && UUID_REGEX.test(interviewId)) {
        fetch('/api/coding/round', {
          method: 'PATCH',
          headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ interview_id: interviewId, stage: normalized }),
        })
          .then(async (res) => {
            if (!res.ok) {
              const errBody = await res.json().catch(() => ({}));
              console.warn('[StageSync] Failed to persist stage update:', {
                stage: normalized,
                status: res.status,
                error: errBody?.error,
              });
            }
          })
          .catch((err) => {
            console.warn('[StageSync] Network error persisting stage update:', err?.message || err);
          });
      }
    },
    [interviewId]
  );

  // Real-Time Chat Conversation History & Interviewer Room UI states
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const messagesRef = useRef<ConversationMessage[]>([]);
  const pendingTurnWritesRef = useRef(new Set<Promise<void>>());
  const submitInterviewRef = useRef<() => void>(() => {});
  const submittingRef = useRef(false);
  const submitAfterProcessingRef = useRef(false);
  const [awaitingPlayback, setAwaitingPlayback] = useState(false);
  const candidateSpeechEndedAtRef = useRef<number | null>(null);
  const [liveCandidateSpeech, setLiveCandidateSpeech] = useState<string>('');
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);
  const [textInputMode, setTextInputMode] = useState(false);
  const textInputModeRef = useRef(false);
  const [textAnswerDraft, setTextAnswerDraft] = useState('');
  const [resumableSession, setResumableSession] = useState<{
    fullname: string;
    email?: string;
    sampleIntroduction?: string;
    inputMode?: 'voice' | 'text';
    questionTitle?: string;
    questionIdx?: number;
  } | null>(null);
  const lastMicToggleAtRef = useRef<number>(0);
  const recognitionRestartTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const nativeVapiRef = useRef(false);
  const nativeCandidateSpeakingRef = useRef(false);
  const nativeTurnClockRef = useRef<{ speechEnd?: number; transcriptFinal?: number }>({});
  const nativeCurrentQuestionAnsweredRef = useRef(false);
  const [spokenQuestion, setSpokenQuestion] = useState<string | null>(null);
  const nativeTimeUpdateRef = useRef(0);
  const elapsedSecondsRef = useRef(0);
  const interviewDurationSeconds = (Number.parseInt(String(interview?.duration || '20'), 10) || 20) * 60;
  const finishNativeInterviewRef = useRef<(closing: string) => void>(() => {});

  // Synchronized state refs to prevent stale closure reads in async speech events
  const currentQuestionIdxRef = useRef(0);
  const followUpCountRef = useRef(0);
  const candidateIntroCompletedRef = useRef(false);
  const activeQuestionTitleRef = useRef('Could you briefly introduce yourself?');
  const openingPhaseRef = useRef<InterviewOpeningPhase>('introduction');
  const hasFollowUpPendingRef = useRef(false);
  const turnCounterRef = useRef(0);
  const candidateSpeechBufferRef = useRef<string>('');
  const activeInterimSegmentRef = useRef<string>('');
  const liveCandidateSpeechRef = useRef<string>('');

  // Voice Activity Detection (VAD) & Continuous Silence Duration Tracking
  const candidateHasSpokenThisTurnRef = useRef<boolean>(false);
  const speechStartTimeRef = useRef<number | null>(null);
  const silenceStartTimeRef = useRef<number | null>(null);
  const lastSilenceLogTimeRef = useRef<number>(0);
  const lastTranscriptChunkAtRef = useRef<number>(0);
  const hasPendingInterimSpeechRef = useRef<boolean>(false);
  const turnActivityVersionRef = useRef<number>(0);
  const vadSpeechFramesRef = useRef<number>(0);
  const vadSilenceFramesRef = useRef<number>(0);
  const isFinalizingTurnRef = useRef<boolean>(false);
  const maxTurnDurationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const longPausePromptTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hasPromptedLongSilenceRef = useRef<boolean>(false);
  const aiPlaybackGenerationRef = useRef<number>(0);
  const isAiSpeakingRef = useRef<boolean>(false);
  const activePlaybackWordCountRef = useRef<number>(0);
  const playbackQueueRef = useRef<Array<{ text: string; options?: { skipResumeListening?: boolean } }>>([]);
  const lastVapiUserTranscriptAtRef = useRef<number>(0);
  const vapiSttFallbackStartedRef = useRef<boolean>(false);
  const transcriptProviderRef = useRef<'none' | 'vapi' | 'browser'>('none');
  const speechRecognitionTerminalErrorRef = useRef(false);
  const analyserSpeechActiveRef = useRef(false);
  const lastAnalyserDiagnosticAtRef = useRef(0);

  // Controlled Vapi reconnect + single-speaker turn ownership refs
  const vapiReconnectAttemptsRef = useRef<number>(0);
  const vapiReconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
  const vapiStableConnectionTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isReconnectingRef = useRef<boolean>(false);
  const vapiManualStopRef = useRef<boolean>(false);
  const attemptVapiReconnectRef = useRef<(reason: string) => void>(() => {});
  const expectingAssistantSpeechRef = useRef<boolean>(false);

  // Intelligent Answer Validation & Question Progression Refs
  const questionRetryCountsRef = useRef<Record<string, number>>({});
  const evaluatedAnswersRef = useRef<Array<{
    question: string;
    answer: string;
    classification: string;
    is_valid_answer?: boolean;
    relevance_score: number;
    correctness_score: number;
    completeness_score: number;
    reasoning_score: number;
    final_score: number;
    feedback: string;
    retry_count: number;
  }>>([]);

  // Voice Pipeline Concurrency, Watchdogs & Audio Refs
  const activeStreamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const isStartingInterviewRef = useRef<boolean>(false);
  const processingLockRef = useRef<boolean>(false);
  const processedTurnIdsRef = useRef<Set<string>>(new Set());
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speechFinalizeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const aiPlaybackFallbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const vapiAudioVerificationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speechSynthStartTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speechSynthWatchdogRef = useRef<NodeJS.Timeout | null>(null);
  const vapiRemoteAudioConfirmedRef = useRef<boolean>(false);
  const pendingPlaybackCompleteRef = useRef<(() => void) | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const speechWatchdogRef = useRef<NodeJS.Timeout | null>(null);

  // Auto-scroll chat to latest message smoothly

  // Unlock browser AudioContext, Vapi audio player, and Web SpeechSynthesis on user interaction
  const unlockBrowserAudio = useCallback(async () => {
    if (typeof window === 'undefined') return;
    try {
      unlockPersistentInterviewAudio();
      if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume().catch(() => {});
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      }
      if (vapiVoiceManager.isSessionActive()) {
        await vapiVoiceManager.retryAudioPlayback().catch(() => false);
      }
    } catch {}
  }, []);

  // Audio Analyser Setup for live volume level tracking & Hardware VAD (time-domain RMS)
  const setupAudioAnalyser = (stream: MediaStream) => {
    try {
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      if (mediaStreamSourceRef.current) {
        try {
          mediaStreamSourceRef.current.disconnect();
        } catch {}
        mediaStreamSourceRef.current = null;
      }
      if (analyserRef.current) {
        try {
          analyserRef.current.disconnect();
        } catch {}
        analyserRef.current = null;
      }

      const existingCtx =
        (audioContextRef.current && audioContextRef.current.state !== 'closed'
          ? audioContextRef.current
          : null) || getPersistentAudioContext();
      const ctx = existingCtx || new AudioCtx();
      console.info('[MIC DIAGNOSTICS] Interview analyser initialized.', {
        audioContextState: ctx.state,
        audioTrackCount: stream.getAudioTracks().length,
        audioTracks: stream.getAudioTracks().map((track) => ({
          readyState: track.readyState,
          enabled: track.enabled,
          muted: track.muted,
        })),
      });
      if (ctx.state === 'suspended') {
        ctx.resume().then(() => {
          console.info('[MIC DIAGNOSTICS] Interview AudioContext resumed.', { audioContextState: ctx.state });
        }).catch((err) => {
          console.warn('[MIC DIAGNOSTICS] Interview AudioContext resume failed.', {
            audioContextState: ctx.state,
            errorName: err?.name || 'AudioContextResumeError',
          });
        });
      }
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.35;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      audioContextRef.current = ctx;
      mediaStreamSourceRef.current = source;
      analyserRef.current = analyser;

      const timeDomainBuffer = new Uint8Array(analyser.fftSize);
      const updateLevel = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteTimeDomainData(timeDomainBuffer);
        let sumSquares = 0;
        for (let i = 0; i < timeDomainBuffer.length; i++) {
          const sample = (timeDomainBuffer[i] - 128) / 128;
          sumSquares += sample * sample;
        }
        const rms = Math.sqrt(sumSquares / timeDomainBuffer.length);
        const normalized = Math.min(1.0, rms * 3.5);

        if (process.env.NODE_ENV === 'development') {
          const signalActive = normalized > ENDPOINTING_CONFIG.vadSpeechThreshold;
          const now = Date.now();
          if (signalActive !== analyserSpeechActiveRef.current) {
            analyserSpeechActiveRef.current = signalActive;
            lastAnalyserDiagnosticAtRef.current = now;
            console.info('[MIC DIAGNOSTICS] Local analyser signal changed.', {
              interviewId,
              questionIndex: currentQuestionIdxRef.current,
              signal: signalActive ? 'speech-level' : 'quiet',
              normalizedRms: Number(normalized.toFixed(4)),
              audioContextState: ctx.state,
              audioTracks: stream.getAudioTracks().map((track) => ({
                readyState: track.readyState,
                enabled: track.enabled,
                muted: track.muted,
              })),
            });
          } else if (signalActive && now - lastAnalyserDiagnosticAtRef.current >= 2000) {
            lastAnalyserDiagnosticAtRef.current = now;
            console.info('[MIC DIAGNOSTICS] Local analyser continues receiving speech-level samples.', {
              interviewId,
              questionIndex: currentQuestionIdxRef.current,
              normalizedRms: Number(normalized.toFixed(4)),
              audioContextState: ctx.state,
            });
          }
        }

        const currentState = conversationStateRef.current;
        const canListen = currentState === 'LISTENING' && !isAiSpeakingRef.current && !isMutedRef.current;
        // Repair only the input path. Native Vapi still owns all speech and turn decisions.
        const now = performance.now();
        const providerActivity = candidateAudioActivityRef.current;
        const connectedAt = vapiInputConnectedAtRef.current;
        const { speechEnd, transcriptFinal } = nativeTurnClockRef.current;
        const heardCandidateRecently = now - Math.max(speechEnd ?? -Infinity, transcriptFinal ?? -Infinity) < 1500;
        const monitorInput = canListen && !isFinalizingTurnRef.current && !vapiManualStopRef.current &&
          !nativeCandidateSpeakingRef.current && !heardCandidateRecently && vapiVoiceManager.isSessionActive() &&
          connectedAt !== null && (providerActivity === 'quiet' || (providerActivity === 'unverified' && now - connectedAt >= 3000));
        if (!monitorInput) {
          vapiInputMismatchRef.current = null;
        } else {
          // Recovery uses a separate threshold so the normal turn detector is unchanged.
          const localSignal = normalized >= 0.035;
          const mismatch = measureInputMismatch(vapiInputMismatchRef.current, now, localSignal);
          vapiInputMismatchRef.current = mismatch;
          if (localSignal && mismatch && mismatch.audibleMs >= INPUT_RECOVERY_SIGNAL_MS) {
            vapiInputMismatchRef.current = null;
            const liveTrack = stream.getAudioTracks().find(track =>
              track.readyState === 'live' && track.enabled && !track.muted
            );
            if (vapiTrackRecoveryAttemptedRef.current) {
              setVoiceInputWarning(true);
            } else if (liveTrack) {
              vapiTrackRecoveryAttemptedRef.current = true;
              console.warn('[MIC DIAGNOSTICS] Local microphone has sustained audio while Vapi reports quiet; reattaching the existing input track.', {
                interviewId,
                questionIndex: currentQuestionIdxRef.current,
              });
              void vapiVoiceManager.reattachMicrophoneTrack(liveTrack).then(reattached => {
                if (!reattached && activeStreamRef.current === stream && !vapiManualStopRef.current) {
                  setVoiceInputWarning(true);
                }
              });
            }
          }
        }

        // Candidate Speech Detection via Hardware VAD
        if (canListen && !nativeVapiRef.current && !isFinalizingTurnRef.current) {
          if (normalized > ENDPOINTING_CONFIG.vadSpeechThreshold) {
            vadSpeechFramesRef.current++;
            vadSilenceFramesRef.current = 0;
            // Voice active: cancel pending endpointing / silence commit timers immediately
            if (silenceStartTimeRef.current !== null || silenceTimerRef.current || vapiUserSpeechSettleTimerRef.current) {
              turnActivityVersionRef.current += 1;
            }
            silenceStartTimeRef.current = null;
            if (silenceTimerRef.current) {
              clearTimeout(silenceTimerRef.current);
              silenceTimerRef.current = null;
            }
            if (vapiUserSpeechSettleTimerRef.current) {
              clearTimeout(vapiUserSpeechSettleTimerRef.current);
              vapiUserSpeechSettleTimerRef.current = null;
            }
            if (longPausePromptTimerRef.current) {
              clearTimeout(longPausePromptTimerRef.current);
              longPausePromptTimerRef.current = null;
            }

            if (vadSpeechFramesRef.current >= ENDPOINTING_CONFIG.minVadSpeechFrames) {
              if (!candidateHasSpokenThisTurnRef.current) {
                candidateHasSpokenThisTurnRef.current = true;
                setIsCandidateSpeaking(true);
                speechStartTimeRef.current = Date.now();
                logInterviewEvent('AUDIO_CAPTURE_STARTED', { level: normalized });

                // Start 75-second max response duration safeguard
                if (maxTurnDurationTimerRef.current) clearTimeout(maxTurnDurationTimerRef.current);
                maxTurnDurationTimerRef.current = setTimeout(() => {
                  console.warn('[VOICE PIPELINE] Maximum response duration safeguard elapsed (75s). Auto-finalizing answer.');
                  handleEndOfCandidateSpeechRef.current('max_duration_safeguard');
                }, 75000);
              } else {
                setIsCandidateSpeaking(true);
              }

              if (
                vapiVoiceManager.isSessionActive() &&
                !vapiSttFallbackStartedRef.current &&
                speechStartTimeRef.current &&
                Date.now() - speechStartTimeRef.current > 1800 &&
                lastVapiUserTranscriptAtRef.current < speechStartTimeRef.current
              ) {
                console.warn('[VOICE PIPELINE] Vapi has not emitted a transcript for this candidate turn; starting the coordinated browser fallback.', {
                  interviewId,
                  questionIndex: currentQuestionIdxRef.current,
                });
                startSpeechRecognition(true);
                vapiSttFallbackStartedRef.current = true;
              }
            }
          } else if (normalized <= ENDPOINTING_CONFIG.vadSilenceThreshold && candidateHasSpokenThisTurnRef.current) {
            // Candidate has previously spoken this turn, now audio is quiet
            vadSpeechFramesRef.current = 0;
            vadSilenceFramesRef.current++;

            if (silenceStartTimeRef.current === null) {
              silenceStartTimeRef.current = Date.now();
              console.log('[VOICE PIPELINE] Candidate paused speaking, adaptive silence tracking initiated');
            }

            const now = Date.now();
            const silenceDuration = now - silenceStartTimeRef.current;
            const totalSpeechTime = speechStartTimeRef.current ? now - speechStartTimeRef.current : 0;
            const combinedText = mergeCandidateTranscriptChunk(
              candidateSpeechBufferRef.current,
              activeInterimSegmentRef.current || liveCandidateSpeechRef.current,
              'delta'
            );

            const readiness = evaluateCandidateTurnReadiness({
              transcript: combinedText,
              silenceDurationMs: silenceDuration,
              speechDurationMs: totalSpeechTime,
              msSinceLastTranscriptEvent: lastTranscriptChunkAtRef.current
                ? now - lastTranscriptChunkAtRef.current
                : undefined,
              hasPendingInterim: hasPendingInterimSpeechRef.current,
            });

            if (now - lastSilenceLogTimeRef.current >= 500) {
              lastSilenceLogTimeRef.current = now;
              console.log(
                `[VOICE PIPELINE] Silence tracked: ${silenceDuration}ms (adaptive threshold: ${readiness.requiredSilenceMs}ms, status: ${readiness.reason})`
              );
            }

            // If audio settled cleanly after genuine non-filler speech, finalize turn
            if (readiness.ready && !isFinalizingTurnRef.current && !processingLockRef.current) {
              setIsCandidateSpeaking(false);
              logInterviewEvent('SPEECH_END_DETECTED', {
                silenceDuration,
                totalSpeechTime,
                requiredSilenceMs: readiness.requiredSilenceMs,
              });
              handleEndOfCandidateSpeechRef.current('vad_silence');
            } else if (
              readiness.isFillerOnly &&
              silenceDuration >= ENDPOINTING_CONFIG.baseSilenceThresholdMs
            ) {
              // Discard brief filler/noise-only utterance without advancing interview
              candidateHasSpokenThisTurnRef.current = false;
              setIsCandidateSpeaking(false);
              candidateSpeechBufferRef.current = '';
              activeInterimSegmentRef.current = '';
              liveCandidateSpeechRef.current = '';
              transcriptProviderRef.current = 'none';
              setLiveCandidateSpeech('');
              speechStartTimeRef.current = null;
              silenceStartTimeRef.current = null;
            }
          }
        }

        animFrameRef.current = requestAnimationFrame(updateLevel);
      };
      animFrameRef.current = requestAnimationFrame(updateLevel);
    } catch (err) {
      console.warn('[AUDIO] Analyser setup notice:', err);
    }
  };

  const cleanupAudioAnalyser = () => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (mediaStreamSourceRef.current) {
      try {
        mediaStreamSourceRef.current.disconnect();
      } catch {}
      mediaStreamSourceRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {}
      analyserRef.current = null;
    }
    // Preserve persistent unlocked AudioContext so playback remains unblocked across reconnects
    const persistent = getPersistentAudioContext();
    if (audioContextRef.current && audioContextRef.current !== persistent) {
      try {
        audioContextRef.current.close();
      } catch {}
    }
    audioContextRef.current = null;
  };

  const clearSilenceDetector = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (vapiUserSpeechSettleTimerRef.current) {
      clearTimeout(vapiUserSpeechSettleTimerRef.current);
      vapiUserSpeechSettleTimerRef.current = null;
    }
    if (speechFinalizeTimerRef.current) {
      clearTimeout(speechFinalizeTimerRef.current);
      speechFinalizeTimerRef.current = null;
    }
    if (longPausePromptTimerRef.current) {
      clearTimeout(longPausePromptTimerRef.current);
      longPausePromptTimerRef.current = null;
    }
    if (maxTurnDurationTimerRef.current) {
      clearTimeout(maxTurnDurationTimerRef.current);
      maxTurnDurationTimerRef.current = null;
    }
    silenceStartTimeRef.current = null;
  };

  const stopMicrophoneTracks = () => {
    cleanupAudioAnalyser();
    if (activeStreamRef.current) {
      activeStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      activeStreamRef.current = null;
    }
  };

  const mapMediaError = (err: any): Error => {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      setMicStatus('denied');
      return new Error('Microphone permission was denied. Please allow microphone access in your browser address bar.');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      setMicStatus('disconnected');
      return new Error('No microphone hardware detected. Please plug in a microphone or headset and retry.');
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      setMicStatus('disconnected');
      return new Error('Microphone is in use by another application. Please close other audio applications and retry.');
    }
    setMicStatus('disconnected');
    return new Error(err?.message || 'Unable to access microphone.');
  };

  const acquireMicrophoneStream = async (preAcquiredStream?: MediaStream): Promise<MediaStreamTrack> => {
    if (preAcquiredStream) activeStreamRef.current = preAcquiredStream;
    if (activeStreamRef.current) {
      try {
        const liveTrack = getLiveAudioTrack(activeStreamRef.current);
        if (!analyserRef.current) setupAudioAnalyser(activeStreamRef.current);
        setMicrophonePermission('granted');
        setMicStatus('connected');
        return liveTrack;
      } catch {
        releaseMicrophoneStream(activeStreamRef.current);
        activeStreamRef.current = null;
      }
    }

    if (typeof window !== 'undefined' && !window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      setMicStatus('denied');
      throw new Error('Microphone access requires a secure context (HTTPS or localhost).');
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicStatus('denied');
      throw new Error('Your browser does not support microphone capture via getUserMedia.');
    }

    setMicStatus('requesting');

    let stream: MediaStream;
    try {
      stream = await requestUsableMicrophoneStream();
    } catch (captureErr: any) {
      if (/permission was denied/i.test(String(captureErr?.message || '')) || captureErr?.name === 'NotAllowedError') {
        setMicrophonePermission('denied');
      }
      const message = captureErr?.message || mapMediaError(captureErr).message;
      setMicStatus('disconnected');
      throw new Error(message);
    }

    let audioTrack: MediaStreamTrack;
    try {
      audioTrack = getLiveAudioTrack(stream);
    } catch (error) {
      releaseMicrophoneStream(stream);
      setMicStatus('disconnected');
      throw error;
    }

    audioTrack.onmute = () => {
      console.warn('[MIC DIAGNOSTICS] Track mute event; retaining live-track availability while monitoring provider input.', {
        readyState: audioTrack.readyState,
        enabled: audioTrack.enabled,
        muted: audioTrack.muted,
      });
      setMicStatus(audioTrack.readyState === 'live' && audioTrack.enabled ? 'connected' : 'disconnected');
    };

    audioTrack.onunmute = () => {
      console.log('[MIC] Microphone track unmuted');
      if (!isMutedRef.current && audioTrack.readyState === 'live' && audioTrack.enabled) {
        setMicStatus('connected');
      }
    };

    audioTrack.onended = () => {
      console.warn('[MIC] Microphone hardware track ended');
      logInterviewEvent('ERROR', { reason: 'Microphone hardware track ended' });
      setMicStatus('disconnected');
      setIsCandidateSpeaking(false);
      setConnectionError('Microphone hardware disconnected. Please reconnect your microphone and click Retry Microphone.');
      updateConversationState('ERROR');
    };

    activeStreamRef.current = stream;
    setMicrophonePermission('granted');
    console.log('[VOICE PIPELINE] Step 1: Microphone hardware initialized and track active');
    console.log('[VOICE PIPELINE] Step 2: Audio stream received from getUserMedia / hardware track');
    logInterviewEvent('AUDIO_CAPTURE_STARTED', { trackId: audioTrack.id });
    setupAudioAnalyser(stream);
    setMicStatus('connected');
    return audioTrack;
  };

  // Tab visibility change listener: handles tab switching & background audio gracefully
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        console.log('[VOICE PIPELINE] Tab returned to foreground');
        if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
          audioContextRef.current.resume().catch((err) => console.warn('AudioContext resume notice:', err));
        }
        if (sessionStarted && !isCompleted && !isMuted && conversationStateRef.current === 'LISTENING') {
          if (!vapiVoiceManager.isSessionActive()) {
            startSpeechRecognition();
          }
        }
      } else {
        console.log('[VOICE PIPELINE] Tab hidden / backgrounded');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [sessionStarted, isCompleted, isMuted]);

  // Stop audio synthesis, speech recognition, and active Vapi session on unmount
  useEffect(() => {
    return () => {
      clearSilenceDetector();
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      if (speechFinalizeTimerRef.current) clearTimeout(speechFinalizeTimerRef.current);
      if (aiPlaybackFallbackTimerRef.current) clearTimeout(aiPlaybackFallbackTimerRef.current);
      if (vapiAudioVerificationTimerRef.current) clearTimeout(vapiAudioVerificationTimerRef.current);
      if (speechSynthStartTimerRef.current) clearTimeout(speechSynthStartTimerRef.current);
      if (speechSynthWatchdogRef.current) clearTimeout(speechSynthWatchdogRef.current);
      if (vapiUserSpeechSettleTimerRef.current) clearTimeout(vapiUserSpeechSettleTimerRef.current);
      if (recognitionRestartTimerRef.current) clearTimeout(recognitionRestartTimerRef.current);
      if (vapiReconnectTimerRef.current) {
        clearTimeout(vapiReconnectTimerRef.current);
        vapiReconnectTimerRef.current = null;
      }
      if (vapiStableConnectionTimerRef.current) {
        clearTimeout(vapiStableConnectionTimerRef.current);
        vapiStableConnectionTimerRef.current = null;
      }
      vapiManualStopRef.current = true;
      stopMicrophoneTracks();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {}
      }
      vapiVoiceManager.stopCall();
    };
  }, []);

  // Save conversation turn to Supabase
  const persistConversationTurn = async (turnData: {
    interview_id: string;
    speaker: 'assistant' | 'user';
    role: string;
    transcript: string;
    turn_order: number;
    confidence?: number;
  }) => {
    try {
      const headers = getInterviewAuthHeaders({ 'Content-Type': 'application/json' });
      if (!headers['x-interview-session-token'] && !headers['x-coding-session-token']) {
        return;
      }
      const response = await fetch('/api/interview/save-turn', {
        signal: AbortSignal.timeout(8000),
        method: 'POST',
        headers,
        body: JSON.stringify(turnData),
      });
      if (!response.ok) throw new Error(`Transcript save returned HTTP ${response.status}`);
    } catch (err) {
      console.warn('[DB] Failed to persist conversation turn to Supabase:', err);
    }
  };

  // Load prior saved turns if reconnecting or resuming an interview
  const loadExistingTurns = async (id: string) => {
    try {
      const headers = getInterviewAuthHeaders();
      if (!headers['x-interview-session-token'] && !headers['x-coding-session-token']) {
        return;
      }
      const res = await fetch(`/api/interview/save-turn?interview_id=${id}`, {
        headers,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.turns && Array.isArray(data.turns) && data.turns.length > 0) {
          const loaded: ConversationMessage[] = data.turns.map((t: any) => ({
            id: t.id || `turn-${t.turn_order}-${Date.now()}`,
            interview_id: t.interview_id,
            speaker: t.speaker === 'assistant' ? 'ai' : 'candidate',
            role: t.role || (t.speaker === 'assistant' ? 'assistant' : 'user'),
            content: t.transcript,
            timestamp: t.created_at
              ? new Date(t.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            turnNumber: t.turn_order || 1,
            status: 'final',
          }));
          messagesRef.current = loaded;
          setMessages(loaded);
          turnCounterRef.current = loaded.length;
        }
      }
    } catch (err) {
      console.warn('[DB] Could not load prior conversation turns:', err);
    }
  };

  // Load interview details
  useEffect(() => {
    const fetchInterview = async () => {
      if (interviewId === '11111111-2222-3333-4444-555555555555') {
        router.replace('/interview/practice');
        return;
      }

      if (!interviewId || !UUID_REGEX.test(interviewId)) {
        setError('Invalid interview ID format. Must be a valid UUID.');
        setIsLoading(false);
        return;
      }

      try {
        setIsLoading(true);
        setError(null);
        const res = await fetch(`/api/interview/${interviewId}`);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          if (res.status === 400) {
            setError(errData.error || 'Invalid interview ID format.');
          } else if (res.status === 404) {
            setError('Interview not found. The interview link may be invalid or expired.');
          } else if (res.status === 402 || errData.unavailableReason === 'zero_credits') {
            setError('This interview is not available right now. Please contact the recruiter.');
          } else if (res.status === 410) {
            setError('This interview link has expired.');
          } else {
            setError(errData.error || 'Failed to load interview details.');
          }
          setIsLoading(false);
          return;
        }

        const data = await res.json();
        if (!data || !data.interview) {
          setError('Interview details could not be retrieved.');
        } else {
          // The entry layout handles the Coding Round before mounting this voice page.
          setInterview({ ...data.interview, coding_enabled: false });
          setError(null);
          // Try loading any pre-existing turns
          loadExistingTurns(interviewId);

          // Restore mid-interview progress across page refresh when session token exists
          if (typeof window !== 'undefined') {
            try {
              const savedRaw = window.sessionStorage.getItem(`interview_progress_${interviewId}`);
              const existingToken = resolveInterviewSessionToken();
              if (savedRaw && existingToken) {
                const parsed = JSON.parse(savedRaw);
                if (parsed?.candidate?.fullname && !parsed?.isCompleted) {
                  setCandidateIntroCompleted(Boolean(parsed.candidateIntroCompleted));
                  candidateIntroCompletedRef.current = Boolean(parsed.candidateIntroCompleted);
                  openingPhaseRef.current = parsed.openingPhase ?? (parsed.activeQuestionTitle && !isInterviewReadinessPrompt(parsed.activeQuestionTitle) ? 'questions' : 'introduction');
                  setHasFollowUpPending(Boolean(parsed.hasFollowUpPending));
                  hasFollowUpPendingRef.current = Boolean(parsed.hasFollowUpPending);
                  if (typeof parsed.currentQuestionIdx === 'number') {
                    setCurrentQuestionIdx(parsed.currentQuestionIdx);
                    currentQuestionIdxRef.current = parsed.currentQuestionIdx;
                  }
                  if (typeof parsed.followUpCount === 'number') {
                    setFollowUpCountForCurrentQuestion(parsed.followUpCount);
                    followUpCountRef.current = parsed.followUpCount;
                  }
                  if (parsed.activeQuestionTitle) {
                    setActiveQuestionTitle(parsed.activeQuestionTitle);
                    activeQuestionTitleRef.current = parsed.activeQuestionTitle;
                  }
                  if (Array.isArray(parsed.evaluatedAnswers)) {
                    evaluatedAnswersRef.current = parsed.evaluatedAnswers;
                  }
                  if (typeof parsed.elapsedSeconds === 'number') {
                    setElapsedSeconds(parsed.elapsedSeconds);
                  }
                  // Keep Voice Mode primary on session restore (do not auto-enable text mode from stale state)
                  setResumableSession({
                    fullname: parsed.candidate.fullname,
                    email: parsed.candidate.email,
                    sampleIntroduction: parsed.candidate.sampleIntroduction,
                    inputMode: 'voice',
                    questionTitle: parsed.activeQuestionTitle,
                    questionIdx: parsed.currentQuestionIdx,
                  });
                }
              }
            } catch {}
          }

          // Hydrate orchestration state & active coding session on page load / reload when a session token exists
          try {
            const existingIvToken = resolveInterviewSessionToken();
            const existingCodingToken = resolveStoredCodingToken();
            if (existingIvToken || existingCodingToken) {
              const orchHeaders: Record<string, string> = {};
              if (existingIvToken) orchHeaders['x-interview-session-token'] = existingIvToken;
              if (existingCodingToken) orchHeaders['x-coding-session-token'] = existingCodingToken;

              const orchRes = await fetch(
                `/api/interview/orchestrate?interview_id=${encodeURIComponent(interviewId)}&_t=${Date.now()}`,
                { cache: 'no-store', headers: orchHeaders }
              );
              if (orchRes.ok) {
                const orchData = await orchRes.json();
                if (orchData.stage) {
                  const normalizedStage = normalizeInterviewStage(orchData.stage);
                  unifiedStageRef.current = normalizedStage;
                  setUnifiedStage(normalizedStage);
                }
                if (orchData.codingSession) {
                  let hydratedSession = orchData.codingSession;
                  let tok =
                    extractTokenFromUrl(hydratedSession.codingUrl) ||
                    resolveStoredCodingToken(hydratedSession.sessionId);

                  if (!tok && isDsaPausedInterviewStage(orchData.stage)) {
                    try {
                      const postRes = await fetch('/api/interview/orchestrate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...orchHeaders },
                        body: JSON.stringify({
                          interview_id: interviewId,
                          currentStage: orchData.stage,
                          forceTrigger: true,
                          triggerSource: 'page_reload_token_recovery',
                        }),
                      });
                      if (postRes.ok) {
                        const postData = await postRes.json();
                        if (postData?.codingSession?.codingUrl) {
                          hydratedSession = postData.codingSession;
                          tok = extractTokenFromUrl(hydratedSession.codingUrl);
                        }
                      }
                    } catch {}
                  }

                  if (tok) {
                    persistCodingSessionToken(hydratedSession.sessionId, tok);
                  }

                  setActiveCodingSession(hydratedSession);
                  notifiedSessionIdsRef.current.add(hydratedSession.sessionId);
                  if (isDsaPausedInterviewStage(orchData.stage)) {
                    codingHandedOffRef.current = true;
                    updateConversationState('CODING_ROUND_ACTIVE');
                  }
                }
                if (orchData.followUpSummary) {
                  codingFollowUpSummaryRef.current = orchData.followUpSummary;
                  setCodingFollowUpSummary(orchData.followUpSummary);
                }
              } else {
                console.warn('[Orchestrate Hydration] Non-OK response:', orchRes.status);
              }
            }
          } catch (orchErr: any) {
            console.warn('[Orchestrate Hydration] Failed to inspect orchestration state:', orchErr?.message || orchErr);
          }
        }
      } catch (err: any) {
        console.error('Network error loading interview:', err);
        setError('Error connecting to interview service. Please check your internet connection.');
      } finally {
        setIsLoading(false);
      }
    };

    if (interviewId) {
      fetchInterview();
    } else {
      setIsLoading(false);
      setError('Interview ID is required.');
    }
  }, [interviewId, router]);

  // Session timer & mid-interview refresh progress persistence
  useEffect(() => {
    if (sessionStarted && !isCompleted) {
      timerRef.current = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [sessionStarted, isCompleted]);

  useEffect(() => {
    elapsedSecondsRef.current = elapsedSeconds;
    if (!nativeVapiRef.current || !sessionStarted || !vapiVoiceManager.isSessionActive() ||
        vapiManualStopRef.current || unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
    if (elapsedSeconds > nativeTimeUpdateRef.current && elapsedSeconds % 60 === 0 && elapsedSeconds < interviewDurationSeconds) {
      nativeTimeUpdateRef.current = elapsedSeconds;
      vapiVoiceManager.addConversationContext(
        `Approximately ${interviewDurationSeconds - elapsedSeconds} seconds remain. Prioritise the most relevant remaining questions.`
      );
    }
    if (elapsedSeconds >= interviewDurationSeconds && conversationState === 'LISTENING' &&
        !nativeCandidateSpeakingRef.current) {
      finishNativeInterviewRef.current('We have reached the end of the allotted time. Thank you for your answers.');
    }
  }, [elapsedSeconds, interviewDurationSeconds, sessionStarted, conversationState, isCandidateSpeaking]);

  useEffect(() => {
    if (!nativeVapiRef.current || !isVoiceConnected ||
        (conversationState !== 'VALIDATING_ANSWER' && conversationState !== 'INITIALIZING')) return;
    const timeout = setTimeout(() => {
      if (vapiManualStopRef.current || conversationStateRef.current !== conversationState) return;
      attemptVapiReconnectRef.current('native_response_timeout');
    }, 12000);
    return () => clearTimeout(timeout);
  }, [conversationState, isVoiceConnected]);

  useEffect(() => {
    if (typeof window === 'undefined' || !interviewId || !sessionStarted || !candidate) return;
    try {
      window.sessionStorage.setItem(
        `interview_progress_${interviewId}`,
        JSON.stringify({
          candidate,
          candidateIntroCompleted,
          openingPhase: openingPhaseRef.current,
          hasFollowUpPending,
          currentQuestionIdx,
          followUpCount: followUpCountForCurrentQuestion,
          activeQuestionTitle,
          evaluatedAnswers: evaluatedAnswersRef.current,
          elapsedSeconds,
          textInputMode,
          isCompleted,
        })
      );
    } catch {}
  }, [
    interviewId,
    sessionStarted,
    candidate,
    candidateIntroCompleted,
    hasFollowUpPending,
    currentQuestionIdx,
    followUpCountForCurrentQuestion,
    activeQuestionTitle,
    messages.length,
    elapsedSeconds,
    textInputMode,
    isCompleted,
  ]);

  // Helper: Adds a message to conversation history
  const addConversationMessage = (msg: {
    speaker: 'ai' | 'candidate';
    content: string;
    questionTitle?: string;
  }) => {
    turnCounterRef.current += 1;
    const currentTurn = turnCounterRef.current;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const newMsg: ConversationMessage = {
      id: `${msg.speaker}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      interview_id: interviewId,
      speaker: msg.speaker,
      role: msg.speaker === 'ai' ? 'assistant' : 'user',
      content: msg.content.trim(),
      timestamp: nowTime,
      turnNumber: currentTurn,
      questionTitle: msg.questionTitle ?? activeQuestionTitleRef.current,
      status: 'final',
    };

    if (msg.speaker === 'ai') {
      lastLocalAiTextRef.current = msg.content.trim().toLowerCase();
    }

    messagesRef.current = [...messagesRef.current, newMsg];
    setMessages(messagesRef.current);
    const write = persistConversationTurn({
      interview_id: interviewId,
      speaker: msg.speaker === 'ai' ? 'assistant' : 'user',
      role: msg.speaker === 'ai' ? 'assistant' : 'user',
      transcript: msg.content.trim(),
      turn_order: currentTurn,
    });
    pendingTurnWritesRef.current.add(write);
    void write.finally(() => pendingTurnWritesRef.current.delete(write));

    return newMsg;
  };

  /**
   * Schedules an adaptive endpointing check instead of prematurely closing the candidate's turn
   * on short (0.5s - 1.2s) thinking pauses or filler sounds ("hmm", "okay").
   */
  const scheduleCandidateEndpointingCheck = (triggerSource: string) => {
    if (
      isCompleted ||
      isCodingPausedStage(unifiedStageRef.current) ||
      isAiSpeakingRef.current ||
      conversationStateRef.current === 'AI_SPEAKING' ||
      processingLockRef.current ||
      isFinalizingTurnRef.current
    ) {
      return;
    }

    if (vapiUserSpeechSettleTimerRef.current) {
      clearTimeout(vapiUserSpeechSettleTimerRef.current);
      vapiUserSpeechSettleTimerRef.current = null;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    const now = Date.now();
    if (silenceStartTimeRef.current === null) {
      silenceStartTimeRef.current = now;
    }

    const combinedSoFar = mergeCandidateTranscriptChunk(
      candidateSpeechBufferRef.current,
      activeInterimSegmentRef.current || liveCandidateSpeechRef.current,
      'delta'
    );

    const speechDurationMs = speechStartTimeRef.current
      ? Math.max(0, now - speechStartTimeRef.current)
      : 0;

    const preview = evaluateCandidateTurnReadiness({
      transcript: combinedSoFar,
      silenceDurationMs: 0,
      speechDurationMs,
      hasPendingInterim: hasPendingInterimSpeechRef.current,
    });

    const waitMs = Math.max(0, preview.requiredSilenceMs - (now - silenceStartTimeRef.current));

    vapiUserSpeechSettleTimerRef.current = setTimeout(() => {
      vapiUserSpeechSettleTimerRef.current = null;

      if (
        isCompleted ||
        isCodingPausedStage(unifiedStageRef.current) ||
        isAiSpeakingRef.current ||
        conversationStateRef.current === 'AI_SPEAKING' ||
        processingLockRef.current ||
        isFinalizingTurnRef.current
      ) {
        return;
      }

      const checkNow = Date.now();
      const silenceElapsed = silenceStartTimeRef.current
        ? checkNow - silenceStartTimeRef.current
        : waitMs;
      const totalSpeechMs = speechStartTimeRef.current
        ? checkNow - speechStartTimeRef.current
        : 0;
      const latestText = mergeCandidateTranscriptChunk(
        candidateSpeechBufferRef.current,
        activeInterimSegmentRef.current || liveCandidateSpeechRef.current,
        'delta'
      );

      const readiness = evaluateCandidateTurnReadiness({
        transcript: latestText,
        silenceDurationMs: silenceElapsed,
        speechDurationMs: totalSpeechMs,
        msSinceLastTranscriptEvent: lastTranscriptChunkAtRef.current
          ? checkNow - lastTranscriptChunkAtRef.current
          : undefined,
        hasPendingInterim: hasPendingInterimSpeechRef.current,
      });

      if (readiness.ready) {
        logInterviewEvent('SPEECH_END_DETECTED', {
          triggerSource,
          silenceElapsed,
          requiredSilenceMs: readiness.requiredSilenceMs,
        });
        handleEndOfCandidateSpeechRef.current(triggerSource);
      } else if (readiness.isFillerOnly) {
        setIsCandidateSpeaking(false);
        console.log('[VOICE PIPELINE] Ignoring brief filler/noise utterance; keeping turn open for real answer.');
        candidateHasSpokenThisTurnRef.current = false;
        candidateSpeechBufferRef.current = '';
        activeInterimSegmentRef.current = '';
        liveCandidateSpeechRef.current = '';
        transcriptProviderRef.current = 'none';
        setLiveCandidateSpeech('');
        speechStartTimeRef.current = null;
        silenceStartTimeRef.current = null;
      } else if (
        readiness.reason === 'stream_recently_active' ||
        readiness.reason === 'silence_below_threshold'
      ) {
        // Streaming or thinking pause still settling — extend wait cleanly
        const remainingWait = Math.max(100, readiness.requiredSilenceMs - silenceElapsed);
        silenceTimerRef.current = setTimeout(() => {
          scheduleCandidateEndpointingCheck(triggerSource);
        }, remainingWait);
      }
    }, waitMs);
  };

  /**
   * Resumes candidate listening turn:
   * - Resets turn-specific speech and silence trackers
   * - Sets conversationState to 'LISTENING'
   * - Starts speech recognition
   * - Logs Step 13
   */
  const resumeCandidateListening = () => {
    if (isCompleted || vapiManualStopRef.current || unifiedStageRef.current === 'INTERVIEW_COMPLETED' ||
        isCodingPausedStage(unifiedStageRef.current)) return;

    setAwaitingPlayback(false);
    clearVapiTranscriptFallback();
    clearSilenceDetector();
    isAiSpeakingRef.current = false;
    candidateHasSpokenThisTurnRef.current = false;
    setIsCandidateSpeaking(false);
    vapiSttFallbackStartedRef.current = false;
    transcriptProviderRef.current = 'none';
    lastVapiUserTranscriptAtRef.current = 0;
    setTranscriptionError(null);
    hasPendingInterimSpeechRef.current = false;
    speechStartTimeRef.current = null;
    silenceStartTimeRef.current = null;
    lastTranscriptChunkAtRef.current = 0;
    vadSpeechFramesRef.current = 0;
    vadSilenceFramesRef.current = 0;
    isFinalizingTurnRef.current = false;
    candidateSpeechBufferRef.current = '';
    activeInterimSegmentRef.current = '';
    liveCandidateSpeechRef.current = '';
    setLiveCandidateSpeech('');

    if (aiPlaybackFallbackTimerRef.current) {
      clearTimeout(aiPlaybackFallbackTimerRef.current);
      aiPlaybackFallbackTimerRef.current = null;
    }

    expectingAssistantSpeechRef.current = false;
    // Restore the candidate microphone for the next turn (respect an explicit user mute).
    if (vapiVoiceManager.isSessionActive()) {
      vapiVoiceManager.setMuted(isMutedRef.current);
    }

    updateConversationState('LISTENING');
    console.info('[VOICE PIPELINE] Candidate listening resumed.', {
      interviewId,
      turnOrder: turnCounterRef.current + 1,
      questionIndex: currentQuestionIdxRef.current,
    });

    // Gentle prompt once per question only after extended silence with no speech onset
    if (!hasPromptedLongSilenceRef.current && candidateRef.current) {
      longPausePromptTimerRef.current = setTimeout(() => {
        longPausePromptTimerRef.current = null;
        if (
          !hasPromptedLongSilenceRef.current &&
          conversationStateRef.current === 'LISTENING' &&
          !candidateHasSpokenThisTurnRef.current &&
          !isFinalizingTurnRef.current &&
          !processingLockRef.current &&
          !isAiSpeakingRef.current &&
          !isCodingPausedStage(unifiedStageRef.current)
        ) {
          hasPromptedLongSilenceRef.current = true;
          playAiResponse(ENDPOINTING_CONFIG.gentleSilencePrompt);
        }
      }, ENDPOINTING_CONFIG.longPausePromptMs);
    }

    if (!isMutedRef.current && !textInputModeRef.current && !isReconnectingRef.current) {
      if (!vapiVoiceManager.isSessionActive()) startSpeechRecognition();
    }
  };

  /**
   * Emergency programmatic interrupt used by recovery paths. The normal live UI is
   * fully automatic and no longer exposes an "Interrupt & Answer" control.
   */
  const interruptAiSpeech = () => {
    if (isCodingPausedStage(unifiedStageRef.current) || isCompleted) return;
    aiPlaybackGenerationRef.current += 1;
    playbackQueueRef.current = [];
    if (vapiAudioVerificationTimerRef.current) {
      clearTimeout(vapiAudioVerificationTimerRef.current);
      vapiAudioVerificationTimerRef.current = null;
    }
    if (speechSynthStartTimerRef.current) {
      clearTimeout(speechSynthStartTimerRef.current);
      speechSynthStartTimerRef.current = null;
    }
    if (speechSynthWatchdogRef.current) {
      clearTimeout(speechSynthWatchdogRef.current);
      speechSynthWatchdogRef.current = null;
    }
    if (aiPlaybackFallbackTimerRef.current) {
      clearTimeout(aiPlaybackFallbackTimerRef.current);
      aiPlaybackFallbackTimerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (vapiVoiceManager.isSessionActive()) {
      vapiVoiceManager.interruptAssistantSpeech();
    }
    isAiSpeakingRef.current = false;
    pendingPlaybackCompleteRef.current = null;
    expectingAssistantSpeechRef.current = false;
    setAudioBlockedText(null);
    resumeCandidateListening();
  };

  /**
   * Browser Speech Recognition Fallback
   * Active during candidate's turn (LISTENING) when Vapi is inactive or silent on STT
   */
  const startSpeechRecognition = (allowWhileVapiActive = false): boolean => {
    if (typeof window === 'undefined') return false;
    if (textInputModeRef.current || isMutedRef.current) return false;
    // Never start browser STT while a controlled Vapi reconnect is in progress.
    if (isReconnectingRef.current) return false;

    if (vapiVoiceManager.isSessionActive() && !allowWhileVapiActive) {
      console.log('[VOICE PIPELINE] VAPI session active, skipping browser SpeechRecognition to prevent dual-STT conflict.');
      return false;
    }

    // Exactly one browser recognizer may be active. Repeated VAD and Vapi
    // callbacks must not stop and recreate it during a candidate turn.
    if (recognitionRef.current) return true;

    if (recognitionRestartTimerRef.current) {
      clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      const message = vapiVoiceManager.isSessionActive()
        ? 'Browser speech recognition fallback is unavailable. Candidate speech depends on Vapi transcription; use a current Chrome or Edge browser if your transcript does not appear.'
        : 'Speech recognition is unavailable in this browser. Use a current Chrome or Edge browser to answer by voice.';
      console.warn('[VOICE PIPELINE] Browser SpeechRecognition is unavailable.', {
        interviewId,
        questionIndex: currentQuestionIdxRef.current,
      });
      setTranscriptionError(message);
      toast.error(message);
      return false;
    }

    try {
      speechRecognitionTerminalErrorRef.current = false;
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.lang = INDIAN_ENGLISH_LOCALE;
      let sessionFinalizedText = '';

      recognition.onstart = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition started.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
          fallbackWhileVapiActive: allowWhileVapiActive,
        });
        setTranscriptionError(null);
        const current = conversationStateRef.current;
        if (
          current !== 'AI_SPEAKING' &&
          current !== 'TRANSCRIBING' &&
          current !== 'VALIDATING_ANSWER' &&
          current !== 'EVALUATING_ANSWER' &&
          current !== 'RETRYING_ANSWER' &&
          current !== 'PREPARING_NEXT_QUESTION'
        ) {
          updateConversationState('LISTENING');
        }
      };

      recognition.onaudiostart = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition audio capture started.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
        });
      };
      recognition.onspeechstart = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition detected candidate speech.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
        });
      };
      recognition.onspeechend = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition detected candidate speech end.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
        });
      };
      recognition.onaudioend = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition audio capture ended.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
        });
      };
      recognition.onnomatch = () => {
        console.info('[VOICE PIPELINE] Browser SpeechRecognition returned no match.', {
          interviewId,
          questionIndex: currentQuestionIdxRef.current,
        });
      };

      recognition.onresult = (event: any) => {
        if (
          isAiSpeakingRef.current ||
          conversationStateRef.current === 'AI_SPEAKING' ||
          textInputModeRef.current ||
          processingLockRef.current ||
          transcriptProviderRef.current === 'vapi'
        ) {
          return;
        }
        const finalParts: string[] = [];
        const interimParts: string[] = [];

        for (let i = 0; i < event.results.length; ++i) {
          const seg = String(event.results[i]?.[0]?.transcript || '').trim();
          if (!seg) continue;
          if (event.results[i].isFinal) {
            finalParts.push(seg);
          } else {
            interimParts.push(seg);
          }
        }

        const finalizedText = finalParts.join(' ').trim();
        const interimText = interimParts.join(' ').trim();
        if ((finalizedText || interimText) && !claimTranscriptProvider('browser')) return;

        if (finalizedText || interimText) {
          clearVapiTranscriptFallback();
          console.info('[VOICE PIPELINE] Browser transcript received.', {
            interviewId,
            questionIndex: currentQuestionIdxRef.current,
            kind: finalizedText ? 'final' : 'interim',
            characterCount: (finalizedText || interimText).length,
          });
          setTranscriptionError(null);
        }

        if (finalizedText && finalizedText !== sessionFinalizedText) {
          sessionFinalizedText = finalizedText;
          candidateSpeechBufferRef.current = mergeCandidateTranscriptChunk(
            candidateSpeechBufferRef.current,
            finalizedText,
            'cumulative'
          );
        }
        if (interimText) {
          activeInterimSegmentRef.current = interimText;
          hasPendingInterimSpeechRef.current = true;
        } else if (finalizedText) {
          activeInterimSegmentRef.current = '';
          hasPendingInterimSpeechRef.current = false;
        }

        const combinedLive = mergeCandidateTranscriptChunk(
          candidateSpeechBufferRef.current,
          activeInterimSegmentRef.current,
          'delta'
        );

        if (combinedLive) {
          liveCandidateSpeechRef.current = combinedLive;
          setLiveCandidateSpeech(combinedLive);

          candidateHasSpokenThisTurnRef.current = true;
          setIsCandidateSpeaking(true);
          turnActivityVersionRef.current += 1;
          lastTranscriptChunkAtRef.current = Date.now();
          if (!speechStartTimeRef.current) {
            speechStartTimeRef.current = Date.now();
          }
          silenceStartTimeRef.current = null;
          if (longPausePromptTimerRef.current) {
            clearTimeout(longPausePromptTimerRef.current);
            longPausePromptTimerRef.current = null;
          }
          logInterviewEvent('TRANSCRIPTION_PARTIAL', { characterCount: combinedLive.length, provider: 'browser' });

          scheduleCandidateEndpointingCheck('stt_silence');
        }
      };

      recognition.onerror = (event: any) => {
        const errCode = String(event?.error || '');
        console.warn('[VOICE PIPELINE] [STT] Speech recognition warning:', errCode);
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          console.warn('[VOICE PIPELINE] Browser SpeechRecognition permission failed; microphone track state remains independently monitored.');
          speechRecognitionTerminalErrorRef.current = true;
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          setTranscriptionError('Browser speech recognition permission is blocked. Allow speech recognition for this site, then retry the voice connection.');
          toast.error('Browser speech recognition permission is blocked. Allow speech recognition for this site.');
        } else if (errCode === 'audio-capture') {
          console.warn('[VOICE PIPELINE] Browser SpeechRecognition could not open its audio source; Vapi and MediaStream track state remain independently monitored.');
          speechRecognitionTerminalErrorRef.current = true;
          if (recognitionRef.current === recognition) recognitionRef.current = null;
          setTranscriptionError('Browser speech recognition could not open the microphone input. Check the microphone connection and retry.');
          toast.error('Browser speech recognition could not open the microphone input.');
        } else if (errCode === 'network') {
          setTranscriptionError('Speech recognition temporarily lost its network connection. Retrying…');
          toast.warning('Speech recognition network hiccup; retrying automatically...');
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        // Fold any unfinalized interim segment into the persistent buffer so restarts never drop words
        if (activeInterimSegmentRef.current.trim()) {
          candidateSpeechBufferRef.current = mergeCandidateTranscriptChunk(
            candidateSpeechBufferRef.current,
            activeInterimSegmentRef.current.trim(),
            'delta'
          );
          activeInterimSegmentRef.current = '';
          hasPendingInterimSpeechRef.current = false;
        }

        // If candidate spoke and elapsed genuine adaptive silence threshold, finalize
        if (
          sessionStarted &&
          !isCompleted &&
          !isMutedRef.current &&
          !textInputModeRef.current &&
          !isAiSpeakingRef.current &&
          candidateHasSpokenThisTurnRef.current &&
          !isFinalizingTurnRef.current &&
          conversationStateRef.current === 'LISTENING'
        ) {
          const silenceDuration = silenceStartTimeRef.current
            ? Date.now() - silenceStartTimeRef.current
            : 0;
          const totalSpeechMs = speechStartTimeRef.current
            ? Date.now() - speechStartTimeRef.current
            : 0;
          const combinedOnEnd = mergeCandidateTranscriptChunk(
            candidateSpeechBufferRef.current,
            activeInterimSegmentRef.current,
            'delta'
          );
          const readiness = evaluateCandidateTurnReadiness({
            transcript: combinedOnEnd,
            silenceDurationMs: silenceDuration,
            speechDurationMs: totalSpeechMs,
          });
          if (readiness.ready) {
            console.log('[VOICE PIPELINE] Speech recognition onend after genuine silence. Finalizing turn...');
            handleEndOfCandidateSpeechRef.current('recognition_onend');
            return;
          }
        }

        // Auto-restart with brief backoff if candidate should still be listening
        if (
          sessionStarted &&
          !isCompleted &&
          !isMutedRef.current &&
          !textInputModeRef.current &&
          !isAiSpeakingRef.current &&
          !isFinalizingTurnRef.current &&
          !speechRecognitionTerminalErrorRef.current &&
          (!vapiVoiceManager.isSessionActive() || allowWhileVapiActive) &&
          conversationStateRef.current === 'LISTENING'
        ) {
          recognitionRestartTimerRef.current = setTimeout(() => {
            recognitionRestartTimerRef.current = null;
            if (
              !isCompleted &&
              !isMutedRef.current &&
              !textInputModeRef.current &&
              !isAiSpeakingRef.current &&
              !isFinalizingTurnRef.current &&
              !speechRecognitionTerminalErrorRef.current &&
              (!vapiVoiceManager.isSessionActive() || allowWhileVapiActive) &&
              conversationStateRef.current === 'LISTENING'
            ) {
              try {
                sessionFinalizedText = '';
                recognition.start();
              } catch {}
            }
          }, 200);
        }
      };

      recognition.start();
      recognitionRef.current = recognition;
      return true;
    } catch (err) {
      console.warn('[VOICE PIPELINE] [STT] Could not start speech recognition.', {
        errorName: (err as any)?.name || 'SpeechRecognitionStartError',
        interviewId,
        questionIndex: currentQuestionIdxRef.current,
      });
      setTranscriptionError('Could not start speech recognition. Retry the voice connection or use a supported Chrome or Edge browser.');
      return false;
    }
  };

  const stopSpeechRecognition = () => {
    clearSilenceDetector();
    if (recognitionRestartTimerRef.current) {
      clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
  };

  /**
   * Universal End-of-Speech Handler:
   * Triggered after adaptive silence & speech-activity verification:
   * 1. Hardware VAD adaptive silence (>= 1.85s / >= 2.65s mid-thought)
   * 2. Browser speech recognition adaptive silence
   * 3. VAPI user speech end settle
   * 4. Programmatic finalize (recovery/emergency paths)
   * 5. 75s maximum turn duration safeguard
   */
  const handleEndOfCandidateSpeech = async (triggerSource = 'vad_silence') => {
    if (isCodingPausedStage(unifiedStageRef.current)) {
      return;
    }
    if (isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING' || processingLockRef.current) {
      isFinalizingTurnRef.current = false;
      return;
    }
    if (vapiManualStopRef.current || isFinalizingTurnRef.current) {
      return;
    }

    if (transcriptProviderRef.current === 'vapi' && hasPendingInterimSpeechRef.current &&
        triggerSource !== 'user_done_button') {
      if (!vapiUserSpeechSettleTimerRef.current) {
        // A quiet microphone alone cannot promote an interim transcript to a final answer.
        const silenceMs = silenceStartTimeRef.current === null ? 0 : Date.now() - silenceStartTimeRef.current;
        vapiUserSpeechSettleTimerRef.current = setTimeout(() => {
          vapiUserSpeechSettleTimerRef.current = null;
          if (vapiManualStopRef.current || processingLockRef.current || isAiSpeakingRef.current ||
              conversationStateRef.current !== 'LISTENING' || !hasPendingInterimSpeechRef.current) return;
          setIsCandidateSpeaking(false);
          playAiResponse('I could not capture the full answer. Could you repeat it?');
        }, Math.max(0, 6000 - silenceMs));
      }
      return;
    }

    const combinedPreview = mergeCandidateTranscriptChunk(
      candidateSpeechBufferRef.current,
      activeInterimSegmentRef.current || liveCandidateSpeechRef.current,
      'delta'
    );
    if (
      triggerSource !== 'user_done_button' &&
      triggerSource !== 'max_duration_safeguard' &&
      isFillerOrNoiseOnlyTranscript(combinedPreview)
    ) {
      isFinalizingTurnRef.current = false;
      candidateHasSpokenThisTurnRef.current = false;
      candidateSpeechBufferRef.current = '';
      activeInterimSegmentRef.current = '';
      liveCandidateSpeechRef.current = '';
      transcriptProviderRef.current = 'none';
      setLiveCandidateSpeech('');
      silenceStartTimeRef.current = null;
      return;
    }

    isFinalizingTurnRef.current = true;
    clearVapiTranscriptFallback();
    const activityVersionAtStart = turnActivityVersionRef.current;
    candidateSpeechEndedAtRef.current = silenceStartTimeRef.current === null
      ? performance.now()
      : performance.now() - (Date.now() - silenceStartTimeRef.current);
    setIsCandidateSpeaking(false);
    clearSilenceDetector();

    logInterviewEvent('SPEECH_END_DETECTED', { triggerSource });
    updateConversationState('TRANSCRIBING');

    // Settle briefly so delayed final/trailing STT chunks arrive cleanly without clipping end of speech
    if (transcriptProviderRef.current !== 'vapi') {
      await new Promise((resolve) => setTimeout(resolve, ENDPOINTING_CONFIG.tailSettleMs));
    }
    if (vapiManualStopRef.current) return;

    // If candidate resumed speaking during settle window (unless manually submitted), abort commit & keep listening
    if (
      triggerSource !== 'user_done_button' &&
      triggerSource !== 'max_duration_safeguard' &&
      turnActivityVersionRef.current !== activityVersionAtStart
    ) {
      console.log('[VOICE PIPELINE] Candidate resumed speaking during settle window. Preserving turn buffer.');
      isFinalizingTurnRef.current = false;
      updateConversationState('LISTENING');
      return;
    }

    const rawSpeech = mergeCandidateTranscriptChunk(
      candidateSpeechBufferRef.current,
      activeInterimSegmentRef.current || liveCandidateSpeechRef.current || liveCandidateSpeech,
      'delta'
    ).trim();

    candidateSpeechBufferRef.current = '';
    activeInterimSegmentRef.current = '';
    liveCandidateSpeechRef.current = '';
    setLiveCandidateSpeech('');

    if (
      !rawSpeech ||
      (triggerSource !== 'user_done_button' && isFillerOrNoiseOnlyTranscript(rawSpeech))
    ) {
      console.warn('[VOICE PIPELINE] Candidate speech buffer empty or filler-only. Resetting turn to LISTENING.');
      resumeCandidateListening();
      return;
    }

    hasPromptedLongSilenceRef.current = false;
    const answerTurnOrder = turnCounterRef.current + 1;
    const answerTurnId = `${interviewId}:${currentQuestionIdxRef.current}:${answerTurnOrder}`;
    console.info('[VOICE PIPELINE] Candidate answer finalized.', {
      interviewId,
      turnId: answerTurnId,
      questionIndex: currentQuestionIdxRef.current,
      characterCount: rawSpeech.length,
      transcriptProvider: transcriptProviderRef.current,
    });
    logInterviewEvent('TRANSCRIPTION_FINAL', { characterCount: rawSpeech.length });
    logInterviewEvent('CANDIDATE_TURN_COMPLETED', { characterCount: rawSpeech.length, turnId: answerTurnId });

    // Stop candidate recognition while processing and formulating AI answer
    stopSpeechRecognition();

    await appendCandidateAnswer(rawSpeech, answerTurnId);
  };

  const finalizeCandidateSpeech = async () => {
    await handleEndOfCandidateSpeech('user_done_button');
  };

  /**
   * Appends candidate answer to chat and kicks off LLM response generation
   */
  const appendCandidateAnswer = async (rawText: string, answerTurnId = `${interviewId}:unknown`) => {
    if (isCodingPausedStage(unifiedStageRef.current)) {
      return;
    }
    const cleanSpeech = rawText?.trim();
    if (!cleanSpeech) {
      console.log('[VOICE PIPELINE] Empty candidate text. Resetting to LISTENING.');
      updateConversationState('LISTENING');
      return;
    }

    if (processingLockRef.current) {
      console.warn('[VOICE PIPELINE] Turn processing lock active. Skipping duplicate invoke.');
      return;
    }

    const currentTurnOrder = turnCounterRef.current + 1;
    const turnSig = `${currentTurnOrder}:${cleanSpeech.toLowerCase()}`;
    if (processedTurnIdsRef.current.has(turnSig)) {
      console.warn('[VOICE PIPELINE] Turn signature already processed. Skipping duplicate:', turnSig);
      updateConversationState('LISTENING');
      return;
    }
    processedTurnIdsRef.current.add(turnSig);

    // Keep this turn locked until translation, validation, and response selection finish.
    processingLockRef.current = true;
    updateConversationState('VALIDATING_ANSWER');

    try {
      let englishText = cleanSpeech;

      // Check for non-Latin script translation if needed
      if (hasKannadaContent(cleanSpeech) || hasNonLatinScript(cleanSpeech)) {
        try {
          const res = await fetch('/api/translate-transcript', {
            signal: AbortSignal.timeout(3000),
            method: 'POST',
            headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              text: cleanSpeech,
              jobPosition: interview?.jobPosition || '',
              interview_id: interviewId,
              candidateEmail: candidate?.email || undefined,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.englishText) {
              englishText = data.englishText;
            }
          }
        } catch (err) {
          englishText = formatEnglishTranscript(cleanSpeech);
        }
      } else {
        englishText = formatEnglishTranscript(cleanSpeech);
      }

      if (vapiManualStopRef.current) return;

      if (!englishText) {
        processingLockRef.current = false;
        isFinalizingTurnRef.current = false;
        updateConversationState('LISTENING');
        return;
      }

      // Handle spoken conversational commands without treating them as interview answers.
      const conversationalIntent = classifyConversationalRequest(englishText);
      if (conversationalIntent) {
        logInterviewEvent('ANSWER_REJECTED', {
          classification: `CONVERSATIONAL_${conversationalIntent.toUpperCase()}`,
          transcript: englishText,
        });

        if (conversationalIntent === 'thinking') {
          updateConversationState('LISTENING');
          playAiResponse("Take your time. I'm listening.");
          return;
        }

        if (conversationalIntent === 'repeat' || conversationalIntent === 'explain') {
          const reply =
            conversationalIntent === 'explain'
              ? `Of course. Let me explain the question. ${activeQuestionTitleRef.current}`
              : `Sure, let me repeat the question. ${activeQuestionTitleRef.current}`;
          updateConversationState('RETRYING_ANSWER');
          playAiResponse(reply);
          return;
        }

        // 'completed': remove the completion command and process the real answer if one remains.
        const stripped = stripCompletionPhrase(englishText);
        if (!stripped || stripped.split(/\s+/).filter(Boolean).length < 2) {
          updateConversationState('LISTENING');
          playAiResponse('Thank you. Please go ahead and share your answer whenever you are ready.');
          return;
        }
        englishText = stripped;
      }

      // Add candidate message to conversation interface (Right Side)
      addConversationMessage({
        speaker: 'candidate',
        content: englishText,
        questionTitle: activeQuestionTitleRef.current,
      });

      console.info('[VOICE PIPELINE] Submitting final answer to the existing answer-validation service.', {
        interviewId,
        turnId: answerTurnId,
        questionIndex: currentQuestionIdxRef.current,
        answerCharacterCount: englishText.length,
      });
      logInterviewEvent('ANSWER_VALIDATION_STARTED', {
        turnId: answerTurnId,
        questionIndex: currentQuestionIdxRef.current,
        answerCharacterCount: englishText.length,
      });

      await processCandidateResponse(englishText, answerTurnId);
      console.info('[VOICE PIPELINE] Answer validation and response orchestration completed.', {
        interviewId,
        turnId: answerTurnId,
      });
    } catch (procErr) {
      console.error('[VOICE PIPELINE] Error during candidate response processing:', procErr);
      updateConversationState('RETRYING_ANSWER');
      playAiResponse(
        `Sorry, I encountered a temporary issue evaluating that response. Could you please repeat your answer for: ${activeQuestionTitleRef.current}?`
      );
    } finally {
      processingLockRef.current = false;
      isFinalizingTurnRef.current = false;
      if (submitAfterProcessingRef.current) {
        submitAfterProcessingRef.current = false;
        submitInterviewRef.current();
      }
    }
  };

  /**
   * Generates next interview question or follow-up via LLM
   */
  const logAnswerValidationResponse = (answerTurnId: string, stage: string, response: Response) => {
    console.info('[VOICE PIPELINE] Answer-validation response received.', {
      interviewId,
      turnId: answerTurnId,
      stage,
      status: response.status,
      ok: response.ok,
    });
  };

  const logAnswerValidationSubmission = (answerTurnId: string, stage: string, answerCharacterCount: number) => {
    console.info('[VOICE PIPELINE] Sending candidate answer to the existing answer-validation service.', {
      interviewId,
      turnId: answerTurnId,
      stage,
      questionIndex: currentQuestionIdxRef.current,
      answerCharacterCount,
    });
  };

  const processCandidateResponse = async (candidateSpeech: string, answerTurnId = `${interviewId}:unknown`) => {
    const cleanSpeech = candidateSpeech.trim();
    const questionsList = interview?.questionList || [];
    const questionStrings = questionsList.map((q: any) =>
      typeof q === 'string' ? q : q?.question || 'Technical Question'
    );

    // 1. Detect candidate request to repeat the question
    if (isRepeatRequest(cleanSpeech)) {
      updateConversationState('RETRYING_ANSWER');
      const repeatReply = `Sure thing, let me repeat the question: ${activeQuestionTitleRef.current}`;
      playAiResponse(repeatReply);
      return;
    }

    // Phase 1: Candidate Introduction Analysis
    if (!candidateIntroCompletedRef.current) {
      updateUnifiedStage('INTRODUCTION');
      const introRetry = questionRetryCountsRef.current['intro'] || 0;
      try {
        logAnswerValidationSubmission(answerTurnId, 'introduction', cleanSpeech.length);
        const res = await fetch('/api/interview/analyze-answer', {
          signal: AbortSignal.timeout(10000),
          method: 'POST',
          headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            interview_id: interviewId,
            candidateEmail: candidate?.email || undefined,
            candidateAnswer: cleanSpeech,
            question: 'Could you briefly introduce yourself?',
            jobPosition: interview?.jobPosition || 'Software Engineer',
            jobDescription: interview?.jobDescription || '',
            candidateName: candidate?.fullname || 'Candidate',
            isIntroduction: true,
            retryCount: introRetry,
          }),
        });
        logAnswerValidationResponse(answerTurnId, 'introduction', res);

        if (res.ok) {
          const data = await res.json();

          // Reject invalid answers (e.g. candidate said "MMM", "Hello", "Hi") and prompt to introduce
          if (!data.should_advance && !data.is_valid_answer) {
            questionRetryCountsRef.current['intro'] = introRetry + 1;
            logInterviewEvent('ANSWER_REJECTED', {
              classification: data.classification,
              attempt: questionRetryCountsRef.current['intro'],
              reason: data.feedback,
            });

            updateConversationState('RETRYING_ANSWER');
            const promptReply = data.spoken_response || `Take your time. Could you please briefly introduce yourself?`;
            playAiResponse(promptReply);
            return;
          }

          logInterviewEvent('ANSWER_VALIDATION_COMPLETED', { classification: data.classification });
          updateConversationState('EVALUATING_ANSWER');
          logInterviewEvent('ANSWER_EVALUATION_STARTED');

          if (data.followUpQuestion) {
            const acknowledgment = data.acknowledgment || 'Okay, good to meet you.';
            const followUp = data.followUpQuestion;
            const fullReply = `${acknowledgment} ${followUp}`;

            setCandidateIntroCompleted(true);
            candidateIntroCompletedRef.current = true;
            setHasFollowUpPending(true);
            hasFollowUpPendingRef.current = true;
            setActiveQuestionTitle(followUp);
            activeQuestionTitleRef.current = followUp;

            updateConversationState('PREPARING_NEXT_QUESTION');
            logInterviewEvent('NEXT_QUESTION_TRIGGERED', { stage: 'intro_follow_up', question: followUp });
            playAiResponse(fullReply);
            return;
          }
        }
        if (!res.ok) throw new Error(`Validation returned HTTP ${res.status}`);
      } catch (err) {
        console.warn('Error analyzing candidate introduction with LLM:', err);
        playAiResponse('I had trouble evaluating your introduction. Could you briefly introduce yourself again?');
        return;
      }

      // Fallback: move directly to Question 1 (or trigger DSA if configured after_general)
      setCandidateIntroCompleted(true);
      candidateIntroCompletedRef.current = true;
      setHasFollowUpPending(false);
      hasFollowUpPendingRef.current = false;
      if (interview?.coding_enabled && !codingHandedOffRef.current) {
        const triggered = await checkAndTriggerDsaRound({
          currentStage: 'GENERAL_INTERVIEW',
          askedTechnicalCount: 0,
          totalTechnicalQuestions: questionStrings.length,
        });
        if (triggered) return;
      }
      if (questionStrings.length > 0) {
        setCurrentQuestionIdx(0);
        currentQuestionIdxRef.current = 0;
        followUpCountRef.current = 0;
        setFollowUpCountForCurrentQuestion(0);
        const firstQ = questionStrings[0];
        const introReply = `Thank you, ${candidate?.fullname || 'Candidate'}. Let's begin with our first technical question: ${firstQ}`;
        updateUnifiedStage('TECHNICAL_INTERVIEW');
        setActiveQuestionTitle(firstQ);
        activeQuestionTitleRef.current = firstQ;
        updateConversationState('PREPARING_NEXT_QUESTION');
        logInterviewEvent('NEXT_QUESTION_TRIGGERED', { stage: 'first_question', question: firstQ });
        playAiResponse(introReply);
        return;
      }
    }

    // Phase 2: Follow-up question completed — validate response before advancing to Question 1
    if (hasFollowUpPendingRef.current) {
      const followUpQ = activeQuestionTitleRef.current;
      const fuRetry = questionRetryCountsRef.current['intro_followup'] || 0;
      try {
        logAnswerValidationSubmission(answerTurnId, 'introduction_follow_up', cleanSpeech.length);
        const fuRes = await fetch('/api/interview/analyze-answer', {
          signal: AbortSignal.timeout(10000),
          method: 'POST',
          headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            interview_id: interviewId,
            candidateEmail: candidate?.email || undefined,
            candidateAnswer: cleanSpeech,
            question: followUpQ,
            jobPosition: interview?.jobPosition || 'Software Engineer',
            jobDescription: interview?.jobDescription || '',
            candidateName: candidate?.fullname || 'Candidate',
            isIntroduction: false,
            previousQuestions: ['Could you briefly introduce yourself?', followUpQ],
            retryCount: fuRetry,
          }),
        });
        logAnswerValidationResponse(answerTurnId, 'introduction_follow_up', fuRes);
        if (fuRes.ok) {
          const fuData = await fuRes.json();
          if ((!fuData.should_advance && !fuData.is_valid_answer) || fuData.retry_required) {
            questionRetryCountsRef.current['intro_followup'] = fuRetry + 1;
            updateConversationState('RETRYING_ANSWER');
            playAiResponse(fuData.spoken_response || `Could you please clarify your answer to: ${followUpQ}`);
            return;
          }
          evaluatedAnswersRef.current.push({
            question: followUpQ,
            answer: cleanSpeech,
            classification: fuData.classification || 'RELEVANT',
            is_valid_answer: Boolean(fuData.is_valid_answer),
            relevance_score: fuData.relevance_score ?? 3,
            correctness_score: fuData.correctness_score ?? 3,
            completeness_score: fuData.completeness_score ?? 2,
            reasoning_score: fuData.reasoning_score ?? 2,
            final_score: fuData.final_score ?? 8,
            feedback: fuData.feedback || '',
            retry_count: fuRetry,
          });
        }
        if (!fuRes.ok) throw new Error(`Validation returned HTTP ${fuRes.status}`);
      } catch (fuErr) {
        console.warn('Error validating intro follow-up response:', fuErr);
        playAiResponse(`I had trouble evaluating that response. Could you answer once more? ${followUpQ}`);
        return;
      }

      setHasFollowUpPending(false);
      hasFollowUpPendingRef.current = false;
      if (interview?.coding_enabled && !codingHandedOffRef.current) {
        const triggered = await checkAndTriggerDsaRound({
          currentStage: 'GENERAL_INTERVIEW',
          askedTechnicalCount: 0,
          totalTechnicalQuestions: questionStrings.length,
        });
        if (triggered) return;
      }
      if (questionStrings.length > 0) {
        setCurrentQuestionIdx(0);
        currentQuestionIdxRef.current = 0;
        followUpCountRef.current = 0;
        setFollowUpCountForCurrentQuestion(0);
        const firstMainQ = questionStrings[0];
        const transitionText = `Thank you for explaining that. Let's move to our first technical question: ${firstMainQ}`;
        updateUnifiedStage('TECHNICAL_INTERVIEW');
        setActiveQuestionTitle(firstMainQ);
        activeQuestionTitleRef.current = firstMainQ;
        updateConversationState('PREPARING_NEXT_QUESTION');
        logInterviewEvent('NEXT_QUESTION_TRIGGERED', { stage: 'main_question_1', question: firstMainQ });
        playAiResponse(transitionText);
        return;
      }
    }

    // Phase 4: Coding Round Voice Follow-Up Questions
    if (unifiedStageRef.current === 'DSA_FOLLOW_UP' || unifiedStageRef.current === 'CODING_FOLLOW_UP') {
      const currentFollowUpQ = activeQuestionTitleRef.current;
      const qKey = `coding_${codingFollowUpIndexRef.current}`;
      const retryCount = questionRetryCountsRef.current[qKey] || 0;
      try {
        logAnswerValidationSubmission(answerTurnId, 'coding_follow_up', cleanSpeech.length);
        const res = await fetch('/api/interview/analyze-answer', {
          signal: AbortSignal.timeout(10000),
          method: 'POST',
          headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            interview_id: interviewId,
            candidateEmail: candidate?.email || undefined,
            candidateAnswer: cleanSpeech,
            question: currentFollowUpQ,
            jobPosition: interview?.jobPosition || 'Software Engineer',
            jobDescription: interview?.jobDescription || '',
            candidateName: candidate?.fullname || 'Candidate',
            isIntroduction: false,
            retryCount,
            interviewStage: 'DSA_FOLLOW_UP',
            codingContext: codingFollowUpSummaryRef.current || undefined,
          }),
        });
        logAnswerValidationResponse(answerTurnId, 'coding_follow_up', res);
        if (res.ok) {
          const data = await res.json();
          if ((!data.should_advance && !data.is_valid_answer) || data.retry_required) {
            questionRetryCountsRef.current[qKey] = retryCount + 1;
            updateConversationState('RETRYING_ANSWER');
            playAiResponse(data.spoken_response || `Could you explain your reasoning for: ${currentFollowUpQ}`);
            return;
          }
          evaluatedAnswersRef.current.push({
            question: currentFollowUpQ,
            answer: cleanSpeech,
            classification: data.classification || 'RELEVANT',
            relevance_score: data.relevance_score ?? 3,
            correctness_score: data.correctness_score ?? 3,
            completeness_score: data.completeness_score ?? 2,
            reasoning_score: data.reasoning_score ?? 2,
            final_score: data.final_score ?? 8,
            feedback: data.feedback || '',
            retry_count: retryCount,
          });
        }
        if (!res.ok) throw new Error(`Validation returned HTTP ${res.status}`);
      } catch (err) {
        console.warn('Error evaluating coding follow-up answer:', err);
        playAiResponse(`I had trouble evaluating that response. Could you answer once more? ${currentFollowUpQ}`);
        return;
      }

      const nextFuIdx = codingFollowUpIndexRef.current + 1;
      const queue = codingFollowUpQueueRef.current;
      if (nextFuIdx < queue.length) {
        codingFollowUpIndexRef.current = nextFuIdx;
        const nextFuQ = queue[nextFuIdx];
        setActiveQuestionTitle(nextFuQ);
        activeQuestionTitleRef.current = nextFuQ;
        updateConversationState('PREPARING_NEXT_QUESTION');
        playAiResponse(`Thank you for explaining that. ${nextFuQ}`);
        return;
      }

      updateUnifiedStage('INTERVIEW_COMPLETED', true);
      playAiResponse('Thank you for walking through your code. That completes your interview.', {
        skipResumeListening: true,
      });
      return;
    }

    // Phase 3: Core Technical Questions Flow
    updateUnifiedStage('TECHNICAL_INTERVIEW');
    const currentIdx = currentQuestionIdxRef.current;
    const currentQText = activeQuestionTitleRef.current;
    const qKey = `q_${currentIdx}_${followUpCountRef.current}`;
    const currentRetries = questionRetryCountsRef.current[qKey] || 0;

    try {
      logAnswerValidationSubmission(answerTurnId, 'technical_question', cleanSpeech.length);
      const res = await fetch('/api/interview/analyze-answer', {
        signal: AbortSignal.timeout(10000),
        method: 'POST',
        headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          interview_id: interviewId,
          candidateEmail: candidate?.email || undefined,
          candidateAnswer: cleanSpeech,
          question: currentQText,
          jobPosition: interview?.jobPosition || 'Software Engineer',
          jobDescription: interview?.jobDescription || '',
          candidateName: candidate?.fullname || 'Candidate',
          isIntroduction: false,
          previousQuestions: questionStrings.slice(0, currentIdx + 1),
          retryCount: currentRetries,
        }),
      });
      logAnswerValidationResponse(answerTurnId, 'technical_question', res);

      if (res.ok) {
        const data = await res.json();

        // 1. REJECT INVALID RESPONSES (FILLER, GREETING, EMPTY, UNCLEAR_AUDIO, IRRELEVANT) AND RETRY
        if ((!data.should_advance && !data.is_valid_answer) || data.retry_required) {
          questionRetryCountsRef.current[qKey] = currentRetries + 1;
          logInterviewEvent('ANSWER_REJECTED', {
            classification: data.classification,
            attempt: questionRetryCountsRef.current[qKey],
            reason: data.feedback,
          });

          // Store each attempt separately
          evaluatedAnswersRef.current.push({
            question: currentQText,
            answer: cleanSpeech,
            classification: data.classification || 'IRRELEVANT',
            is_valid_answer: false,
            relevance_score: data.relevance_score ?? 0,
            correctness_score: data.correctness_score ?? 0,
            completeness_score: data.completeness_score ?? 0,
            reasoning_score: data.reasoning_score ?? 0,
            final_score: data.final_score ?? 0,
            feedback: data.feedback || '',
            retry_count: currentRetries,
          });

          updateConversationState('RETRYING_ANSWER');
          const promptReply = data.spoken_response || `Take your time. Could you please answer: ${currentQText}`;
          playAiResponse(promptReply);
          return;
        }

        // 2. CONSTRUCTIVE CORRECTION & RETRY FOR MISCONCEPTIONS (first attempt on INCORRECT)
        if (
          data.classification === 'INCORRECT' &&
          currentRetries < 1 &&
          (data.spoken_response || data.followUpQuestion)
        ) {
          questionRetryCountsRef.current[qKey] = currentRetries + 1;
          evaluatedAnswersRef.current.push({
            question: currentQText,
            answer: cleanSpeech,
            classification: 'INCORRECT',
            is_valid_answer: Boolean(data.is_valid_answer),
            relevance_score: data.relevance_score ?? 1,
            correctness_score: 0,
            completeness_score: data.completeness_score ?? 0,
            reasoning_score: data.reasoning_score ?? 0,
            final_score: data.final_score ?? 2,
            feedback: data.feedback || '',
            retry_count: currentRetries,
          });
          logInterviewEvent('ANSWER_VALIDATION_COMPLETED', {
            classification: 'INCORRECT',
            score: data.final_score,
            retry_attempt: currentRetries + 1,
          });
          updateConversationState('RETRYING_ANSWER');
          const correctionPrompt = data.spoken_response || data.followUpQuestion;
          playAiResponse(correctionPrompt);
          return;
        }

        // 3. RECORD VALID EVALUATION
        logInterviewEvent('ANSWER_VALIDATION_COMPLETED', {
          classification: data.classification,
          score: data.final_score,
        });

        updateConversationState('EVALUATING_ANSWER');
        logInterviewEvent('ANSWER_EVALUATION_STARTED', { question: currentQText });

        const evaluatedRecord = {
          question: currentQText,
          answer: cleanSpeech,
          classification: data.classification || 'RELEVANT',
          is_valid_answer: Boolean(data.is_valid_answer),
          relevance_score: data.relevance_score ?? 3,
          correctness_score: data.correctness_score ?? 3,
          completeness_score: data.completeness_score ?? 2,
          reasoning_score: data.reasoning_score ?? 2,
          final_score: data.final_score ?? 10,
          feedback: data.feedback || '',
          retry_count: currentRetries,
          evaluation: data.evaluation,
        };

        evaluatedAnswersRef.current.push(evaluatedRecord);
        logInterviewEvent('ANSWER_SAVED', { question: currentQText, score: evaluatedRecord.final_score });
        logInterviewEvent('ANSWER_EVALUATION_COMPLETED', { question: currentQText });

        const acknowledgment = data.acknowledgment || 'Thank you for sharing your answer.';

        // 4. ALLOW AT MOST ONE FOLLOW-UP IF RECOMMENDED (Only for meaningful technical answers)
        if (
          followUpCountRef.current === 0 &&
          data.isFollowUpRecommended &&
          data.followUpQuestion &&
          data.answerQuality !== 'dont_know' &&
          data.classification !== 'IRRELEVANT' &&
          data.classification !== 'GREETING' &&
          data.classification !== 'FILLER' &&
          data.classification !== 'UNCERTAIN' &&
          data.classification !== 'INCORRECT'
        ) {
          followUpCountRef.current = 1;
          setFollowUpCountForCurrentQuestion(1);
          const followUp = data.followUpQuestion;
          const fullReply = `${acknowledgment} ${followUp}`;
          setActiveQuestionTitle(followUp);
          activeQuestionTitleRef.current = followUp;
          updateConversationState('PREPARING_NEXT_QUESTION');
          logInterviewEvent('NEXT_QUESTION_TRIGGERED', { followUp: true, question: followUp });
          playAiResponse(fullReply);
          return;
        }

        // 5. CHECK BACKEND ORCHESTRATOR FOR AUTOMATIC DSA ROUND TRIGGER
        if (interview?.coding_enabled && !codingHandedOffRef.current) {
          const triggered = await checkAndTriggerDsaRound({
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: currentIdx + 1,
            totalTechnicalQuestions: questionStrings.length,
            ackPrefix: acknowledgment,
          });
          if (triggered) return;
        }

        // 6. ADVANCE TO NEXT QUESTION
        updateConversationState('PREPARING_NEXT_QUESTION');
        const nextIdx = currentIdx + 1;
        if (nextIdx < questionStrings.length) {
          setCurrentQuestionIdx(nextIdx);
          currentQuestionIdxRef.current = nextIdx;
          followUpCountRef.current = 0;
          setFollowUpCountForCurrentQuestion(0);
          const nextQ = questionStrings[nextIdx];
          const transitionPrefix = data.next_action === 'SKIP_QUESTION'
            ? "Thank you. Let us move on to the next question."
            : acknowledgment;
          const fullReply = `${transitionPrefix} Let us move to question ${nextIdx + 1}: ${nextQ}`;
          setActiveQuestionTitle(nextQ);
          activeQuestionTitleRef.current = nextQ;
          logInterviewEvent('NEXT_QUESTION_TRIGGERED', { nextIdx, question: nextQ });
          playAiResponse(fullReply);
          return;
        } else if (interview?.coding_enabled && !codingHandedOffRef.current) {
          await checkAndTriggerDsaRound({
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: questionStrings.length,
            totalTechnicalQuestions: questionStrings.length,
            ackPrefix: acknowledgment,
            forceTrigger: true,
          });
          return;
        } else {
          // Completed all planned questions!
          updateUnifiedStage('INTERVIEW_COMPLETED', true);
          updateConversationState('INTERVIEW_COMPLETED');
          const wrapUp = `${acknowledgment} That completes all the technical questions for today. Thank you for your time and responses.`;
          playAiResponse(wrapUp, { skipResumeListening: true });
          return;
        }
      }
    } catch (err) {
      console.warn('Error analyzing technical response:', err);
    }

    // Do NOT advance before answer validation succeeds unless repeated validation outages occur
    const netRetryKey = `net_${qKey}`;
    const netRetries = questionRetryCountsRef.current[netRetryKey] || 0;
    if (netRetries < 2) {
      questionRetryCountsRef.current[netRetryKey] = netRetries + 1;
      updateConversationState('RETRYING_ANSWER');
      playAiResponse(
        `I had a brief connection delay evaluating that answer. Could you please repeat your response for: ${currentQText}?`
      );
      return;
    }

    // Escape hatch after repeated consecutive API failures so interview does not deadlock
    if (interview?.coding_enabled && !codingHandedOffRef.current) {
      const triggered = await checkAndTriggerDsaRound({
        currentStage: 'TECHNICAL_INTERVIEW',
        askedTechnicalCount: currentIdx + 1,
        totalTechnicalQuestions: questionStrings.length,
        ackPrefix: 'Thank you for your response.',
      });
      if (triggered) return;
    }

    updateConversationState('PREPARING_NEXT_QUESTION');
    const nextIdx = currentIdx + 1;
    if (nextIdx < questionStrings.length) {
      setCurrentQuestionIdx(nextIdx);
      currentQuestionIdxRef.current = nextIdx;
      followUpCountRef.current = 0;
      setFollowUpCountForCurrentQuestion(0);
      const nextQ = questionStrings[nextIdx];
      const fullReply = `Thank you for your response. Let us move to the next question: ${nextQ}`;
      setActiveQuestionTitle(nextQ);
      activeQuestionTitleRef.current = nextQ;
      logInterviewEvent('NEXT_QUESTION_TRIGGERED', { nextIdx, question: nextQ });
      playAiResponse(fullReply);
    } else if (interview?.coding_enabled && !codingHandedOffRef.current) {
      await checkAndTriggerDsaRound({
        currentStage: 'TECHNICAL_INTERVIEW',
        askedTechnicalCount: questionStrings.length,
        totalTechnicalQuestions: questionStrings.length,
        ackPrefix: 'Thank you for your response.',
        forceTrigger: true,
      });
    } else {
      updateUnifiedStage('INTERVIEW_COMPLETED', true);
      updateConversationState('INTERVIEW_COMPLETED');
      const wrapUp = `That completes all our technical questions for today. Thank you for your time.`;
      playAiResponse(wrapUp, { skipResumeListening: true });
    }
  };

  /**
   * Plays AI voice response, updates UI, and reactivates candidate listening once audio ends.
   * Verifies that audio actually begins playing (via Vapi remote audio confirmation or Web SpeechSynthesis onstart)
   * so the interviewer never silently stalls without audible speech.
   */
  const playAiResponse = (text: string, options?: { skipResumeListening?: boolean }) => {
    const cleanText = text?.trim();
    if (vapiManualStopRef.current) return;
    if (!cleanText) {
      if (!options?.skipResumeListening) {
        resumeCandidateListening();
      }
      return;
    }

    // Deduplicate overlapping identical AI delivery while already speaking
    if (
      isAiSpeakingRef.current &&
      lastLocalAiTextRef.current === cleanText.toLowerCase()
    ) {
      return;
    }

    // Controlled single-speaker playback queue: never play multiple interviewer responses simultaneously
    if (isAiSpeakingRef.current) {
      const alreadyQueued = playbackQueueRef.current.some(
        (item) => item.text.toLowerCase() === cleanText.toLowerCase()
      );
      if (!alreadyQueued) {
        playbackQueueRef.current.push({ text: cleanText, options });
      }
      return;
    }

    const playbackGen = ++aiPlaybackGenerationRef.current;
    isAiSpeakingRef.current = true;
    setIsCandidateSpeaking(false);
    lastLocalAiTextRef.current = cleanText.toLowerCase();
    activePlaybackWordCountRef.current = cleanText.split(/\s+/).filter(Boolean).length;

    clearSilenceDetector();
    if (vapiAudioVerificationTimerRef.current) {
      clearTimeout(vapiAudioVerificationTimerRef.current);
      vapiAudioVerificationTimerRef.current = null;
    }
    if (speechSynthStartTimerRef.current) {
      clearTimeout(speechSynthStartTimerRef.current);
      speechSynthStartTimerRef.current = null;
    }
    if (speechSynthWatchdogRef.current) {
      clearTimeout(speechSynthWatchdogRef.current);
      speechSynthWatchdogRef.current = null;
    }
    if (aiPlaybackFallbackTimerRef.current) {
      clearTimeout(aiPlaybackFallbackTimerRef.current);
      aiPlaybackFallbackTimerRef.current = null;
    }

    isFinalizingTurnRef.current = false;
    setAudioBlockedText(null);
    logInterviewEvent('AI_RESPONSE_STARTED', { text: cleanText, playbackGen });

    // 1. Display AI message on Left Side of conversation
    addConversationMessage({
      speaker: 'ai',
      content: cleanText,
      questionTitle: activeQuestionTitleRef.current,
    });

    // 2. Transition state to AI_SPEAKING (deactivates STT to avoid feedback)
    updateConversationState('AI_SPEAKING');
    setAwaitingPlayback(true);
    stopSpeechRecognition();
    unlockBrowserAudio();

    const onPlaybackComplete = () => {
      if (aiPlaybackGenerationRef.current !== playbackGen) {
        return;
      }
      if (vapiAudioVerificationTimerRef.current) {
        clearTimeout(vapiAudioVerificationTimerRef.current);
        vapiAudioVerificationTimerRef.current = null;
      }
      if (aiPlaybackFallbackTimerRef.current) {
        clearTimeout(aiPlaybackFallbackTimerRef.current);
        aiPlaybackFallbackTimerRef.current = null;
      }
      isAiSpeakingRef.current = false;
      pendingPlaybackCompleteRef.current = null;
      expectingAssistantSpeechRef.current = false;
      setAudioBlockedText(null);
      setAwaitingPlayback(false);
      logInterviewEvent('AI_RESPONSE_COMPLETED', { text: cleanText, playbackGen });

      // Drain queued response sequentially if one arrived while speaking
      const nextQueued = playbackQueueRef.current.shift();
      if (nextQueued) {
        playAiResponse(nextQueued.text, nextQueued.options);
        return;
      }

      if (options?.skipResumeListening) {
        submitInterviewRef.current();
      } else {
        resumeCandidateListening();
      }
    };

    pendingPlaybackCompleteRef.current = onPlaybackComplete;

    // 3. Play voice exclusively through the active Vapi WebRTC session.
    // Never mix providers mid-turn: if remote audio is not confirmed, surface a manual
    // recovery prompt instead of auto-switching to browser SpeechSynthesis.
    vapiRemoteAudioConfirmedRef.current = false;
    vapiVoiceManager.resetAudioPlaybackConfirmation();
    expectingAssistantSpeechRef.current = true;
    const spokenViaVapi = vapiVoiceManager.isSessionActive() ? vapiVoiceManager.say(cleanText) : false;

    if (spokenViaVapi) {
      vapiVoiceManager.setMuted(Boolean(options?.skipResumeListening) || isMutedRef.current);

      vapiAudioVerificationTimerRef.current = setTimeout(() => {
        vapiAudioVerificationTimerRef.current = null;
        if (aiPlaybackGenerationRef.current !== playbackGen) return;
        const confirmed = vapiRemoteAudioConfirmedRef.current || vapiVoiceManager.hasConfirmedAudioPlayback();
        if (!confirmed) {
          console.warn('[VOICE PIPELINE] Vapi audio not confirmed within 3200ms; surfacing manual audio recovery without switching providers.');
          setAudioBlockedText(cleanText);
        }
      }, 3200);

      const estimatedMs = estimateAiSpeechPlaybackMs(cleanText, INDIAN_ENGLISH_SPEECH_RATE);
      aiPlaybackFallbackTimerRef.current = setTimeout(() => {
        onPlaybackComplete();
      }, estimatedMs);
    } else if (isVapiConfigured()) {
      // A Vapi session is configured but not currently active (e.g. a dropped call).
      // Never auto-switch to browser SpeechSynthesis mid-interview: surface recovery
      // and let the controlled reconnect path restore the same voice provider.
      expectingAssistantSpeechRef.current = false;
      isAiSpeakingRef.current = false;
      pendingPlaybackCompleteRef.current = null;
      console.warn('[VOICE PIPELINE] Vapi session inactive while delivering an AI turn; refusing provider switch.');
      setAudioBlockedText(cleanText);
      if (options?.skipResumeListening) {
        queueMicrotask(() => submitInterviewRef.current());
      } else {
        attemptVapiReconnectRef.current('speak_without_session');
      }
    } else {
      // No Vapi configuration: browser SpeechSynthesis is the configured provider.
      expectingAssistantSpeechRef.current = false;
      setAwaitingPlayback(false);
      speakText(cleanText, onPlaybackComplete, playbackGen);
    }
  };

  /**
   * Splits long AI speech into natural sentence chunks to avoid Chrome's ~15s SpeechSynthesis cutoff bug.
   */
  const splitSpeechIntoChunks = (text: string): string[] => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= 160) return [clean];
    const rawSentences = clean.match(/[^.!?]+[.!?]*/g) || [clean];
    const chunks: string[] = [];
    let current = '';
    for (const s of rawSentences) {
      const part = s.trim();
      if (!part) continue;
      if ((current + ' ' + part).trim().length <= 160) {
        current = (current + ' ' + part).trim();
      } else {
        if (current) chunks.push(current);
        current = part;
      }
    }
    if (current) chunks.push(current);
    return chunks.length > 0 ? chunks : [clean];
  };

  /**
   * Web SpeechSynthesis Text-to-Speech playback with sentence chunking, onstart verification,
   * voice hydration, and explicit autoplay/audio-blocked recovery.
   */
  const speakText = (text: string, onEnd?: () => void, playbackGen?: number) => {
    if (typeof window === 'undefined') {
      onEnd?.();
      return;
    }

    const expectedGen = playbackGen ?? aiPlaybackGenerationRef.current;
    if (!('speechSynthesis' in window)) {
      setAudioBlockedText(text);
      toast.error('Browser speech output is unavailable. Please read the interviewer prompt on screen.');
      onEnd?.();
      return;
    }

    const synth = window.speechSynthesis;
    const wasSpeakingOrPending = Boolean(synth.speaking || synth.pending);
    try {
      if (wasSpeakingOrPending) {
        synth.cancel();
      }
      if (synth.paused) synth.resume();
    } catch {}

    const chunks = splitSpeechIntoChunks(text);
    let hasStartedAnyChunk = false;

    const beginSpeaking = (voices: SpeechSynthesisVoice[]) => {
      if (aiPlaybackGenerationRef.current !== expectedGen) return;

      const speakChunk = (idx: number) => {
        if (aiPlaybackGenerationRef.current !== expectedGen) return;
        if (idx >= chunks.length) {
          if (speechSynthStartTimerRef.current) {
            clearTimeout(speechSynthStartTimerRef.current);
            speechSynthStartTimerRef.current = null;
          }
          if (speechSynthWatchdogRef.current) {
            clearTimeout(speechSynthWatchdogRef.current);
            speechSynthWatchdogRef.current = null;
          }
          onEnd?.();
          return;
        }

        const chunkText = chunks[idx];
        const utterance = new SpeechSynthesisUtterance(chunkText);
        applyIndianEnglishUtteranceSettings(utterance, voices);

        let chunkFinished = false;
        const finishChunk = () => {
          if (chunkFinished) return;
          chunkFinished = true;
          if (speechSynthWatchdogRef.current) {
            clearTimeout(speechSynthWatchdogRef.current);
            speechSynthWatchdogRef.current = null;
          }
          speakChunk(idx + 1);
        };

        utterance.onstart = () => {
          if (aiPlaybackGenerationRef.current !== expectedGen) return;
          hasStartedAnyChunk = true;
          setAudioBlockedText(null);
          if (speechSynthStartTimerRef.current) {
            clearTimeout(speechSynthStartTimerRef.current);
            speechSynthStartTimerRef.current = null;
          }
          isAiSpeakingRef.current = true;
          if (conversationStateRef.current !== 'INTERVIEW_COMPLETED') {
            updateConversationState('AI_SPEAKING');
          }
        };

        utterance.onend = () => {
          finishChunk();
        };

        utterance.onerror = (ev: any) => {
          console.warn('[TTS] SpeechSynthesis utterance error:', ev?.error || ev);
          if (!hasStartedAnyChunk && (ev?.error === 'not-allowed' || ev?.error === 'audio-busy')) {
            if (speechSynthStartTimerRef.current) {
              clearTimeout(speechSynthStartTimerRef.current);
              speechSynthStartTimerRef.current = null;
            }
            if (speechSynthWatchdogRef.current) {
              clearTimeout(speechSynthWatchdogRef.current);
              speechSynthWatchdogRef.current = null;
            }
            setAudioBlockedText(text);
            return;
          }
          finishChunk();
        };

        // Safety watchdog in case Chrome drops onend event for a chunk
        const chunkWords = chunkText.split(/\s+/).filter(Boolean).length;
        const maxChunkMs = Math.max(4500, chunkWords * 680 + 2500);
        if (speechSynthWatchdogRef.current) clearTimeout(speechSynthWatchdogRef.current);
        speechSynthWatchdogRef.current = setTimeout(() => {
          if (aiPlaybackGenerationRef.current === expectedGen && !chunkFinished) {
            console.warn('[TTS] Chunk completion watchdog triggered; advancing playback.');
            finishChunk();
          }
        }, maxChunkMs);

        // Nudge resume at 1600ms if queued; only show manual recovery if truly stalled/blocked after 4200ms
        if (idx === 0) {
          if (speechSynthStartTimerRef.current) clearTimeout(speechSynthStartTimerRef.current);
          speechSynthStartTimerRef.current = setTimeout(() => {
            if (aiPlaybackGenerationRef.current !== expectedGen || hasStartedAnyChunk) return;
            try {
              if (synth.paused) synth.resume();
            } catch {}
            if (synth.speaking) {
              hasStartedAnyChunk = true;
              setAudioBlockedText(null);
              return;
            }
            speechSynthStartTimerRef.current = setTimeout(() => {
              if (
                aiPlaybackGenerationRef.current === expectedGen &&
                !hasStartedAnyChunk &&
                !synth.speaking
              ) {
                console.warn('[TTS] SpeechSynthesis did not start audibly; surfacing manual audio recovery.');
                if (speechSynthWatchdogRef.current) {
                  clearTimeout(speechSynthWatchdogRef.current);
                  speechSynthWatchdogRef.current = null;
                }
                setAudioBlockedText(text);
              }
            }, 2600);
          }, 1600);
        }

        const issueSpeak = () => {
          if (aiPlaybackGenerationRef.current !== expectedGen) return;
          try {
            if (synth.paused) synth.resume();
            synth.speak(utterance);
          } catch (speakErr) {
            console.warn('[TTS] speak() failed:', speakErr);
            setAudioBlockedText(text);
          }
        };

        if (idx === 0 && wasSpeakingOrPending) {
          // Brief yield prevents Chromium from swallowing a new utterance queued in the same tick as cancel()
          setTimeout(issueSpeak, 45);
        } else {
          issueSpeak();
        }
      };

      speakChunk(0);
    };

    const availableVoices = synth.getVoices();
    if (availableVoices && availableVoices.length > 0) {
      beginSpeaking(availableVoices);
    } else {
      let triggered = false;
      const onVoicesChanged = () => {
        if (triggered) return;
        triggered = true;
        synth.removeEventListener?.('voiceschanged', onVoicesChanged);
        beginSpeaking(synth.getVoices());
      };
      synth.addEventListener?.('voiceschanged', onVoicesChanged);
      setTimeout(() => {
        if (!triggered) {
          triggered = true;
          synth.removeEventListener?.('voiceschanged', onVoicesChanged);
          beginSpeaking(synth.getVoices());
        }
      }, 250);
    }
  };

  /**
   * Starts the voice interview session
   */
  const startInterview = async (
    candidateInfo: {
      fullname: string;
      email?: string;
      sampleIntroduction?: string;
      inputMode?: 'voice' | 'text';
    },
    isRetry = false,
    preAcquiredStream?: MediaStream
  ): Promise<boolean> => {
    // Capture browser audio gesture synchronously BEFORE any await
    unlockPersistentInterviewAudio();

    if (isStartingInterviewRef.current || (sessionStarted && !isRetry)) return true;
    if (!isRetry) {
      vapiManualStopRef.current = false;
      transcriptProviderRef.current = 'none';
      lastVapiUserTranscriptAtRef.current = 0;
    }
    if (preAcquiredStream) activeStreamRef.current = preAcquiredStream;
    isStartingInterviewRef.current = true;
    if (!isReconnectingRef.current) {
      setConnectionError(null);
    }
    updateConversationState(isReconnectingRef.current ? 'RECONNECTING' : 'INITIALIZING');
    logInterviewEvent('MICROPHONE_INITIALIZED');

    const wantsTextFallback = false; // Voice-only live interview: never force text mode.

    try {
      // 0. Validate interview session & obtain signed candidate interview session token
      try {
        const valRes = await fetch('/api/interview/validate', {
          method: 'POST',
          headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            interview_id: interviewId,
            candidate_email: candidateInfo.email,
            candidate_name: candidateInfo.fullname,
          }),
        });
        const valData = await valRes.json().catch(() => ({}));
        if (!valRes.ok || !valData?.valid) {
          const valErr = valData?.error || 'Unable to validate interview session.';
          setConnectionError(valErr);
          updateConversationState('ERROR');
          toast.error(valErr);
          return false;
        }
        if (valData?.sessionToken) {
          persistInterviewSessionToken(valData.sessionToken);
        }
      } catch {
        const error = 'Could not verify Coding Round eligibility. Please check your connection and retry.';
        setConnectionError(error);
        updateConversationState('ERROR');
        return false;
      }

      // 1. Acquire microphone stream strictly for voice mode (do not silently downgrade to text mode)
      let audioTrack: MediaStreamTrack | undefined;
      const usingTextMode = wantsTextFallback;
      // Coding interviews continue to use their staged backend handoff and follow-up.
      const nativeConversation = !usingTextMode && isVapiConfigured() && !interview.coding_enabled;
      nativeVapiRef.current = nativeConversation;
      nativeCandidateSpeakingRef.current = false;
      nativeTurnClockRef.current = {};
      setSpokenQuestion(null);

      if (!usingTextMode) {
        try {
          audioTrack = await acquireMicrophoneStream(preAcquiredStream);
          setTextInputMode(false);
          textInputModeRef.current = false;
        } catch (micErr: any) {
          console.error('[VOICE PIPELINE] Microphone initialization error:', micErr);
          const errMsg = normalizeErrorMessage(micErr, 'Microphone access failed.');
          setTextInputMode(false);
          textInputModeRef.current = false;
          setConnectionError(errMsg);
          updateConversationState('ERROR');
          logInterviewEvent('ERROR', { error: errMsg });
          toast.error(errMsg);
          return false;
        }
      } else {
        setTextInputMode(true);
        textInputModeRef.current = true;
        setMicStatus('disconnected');
      }

      setCandidate(candidateInfo);
      setResumableSession(null);
      setSessionStarted(true);

      if (!isRetry && !resumableSession) {
        openingPhaseRef.current = 'introduction';
        nativeCurrentQuestionAnsweredRef.current = false;
        questionRetryCountsRef.current = {};
        evaluatedAnswersRef.current = [];
        setCandidateIntroCompleted(false);
        candidateIntroCompletedRef.current = false;
        setHasFollowUpPending(false);
        hasFollowUpPendingRef.current = false;
        setCurrentQuestionIdx(0);
        currentQuestionIdxRef.current = 0;
        followUpCountRef.current = 0;
        setFollowUpCountForCurrentQuestion(0);
        const firstQuestion = nativeConversation
          ? INTERVIEW_READINESS_QUESTION
          : 'Could you briefly introduce yourself?';
        setActiveQuestionTitle(firstQuestion);
        activeQuestionTitleRef.current = firstQuestion;
      }

      const questionsList = interview.questionList || [];
      const questionStrings: string[] = questionsList.map((q: any) =>
        typeof q === 'string' ? q : q.question
      ).filter((q: unknown): q is string => typeof q === 'string' && Boolean(q.trim()));

      const openingPhase = openingPhaseRef.current;
      let firstQuestionSpoken = '';
      const greeting = nativeConversation
        ? openingPhase === 'introduction' ? INTERVIEW_OPENING
          : openingPhase === 'readiness' ? INTERVIEW_READINESS_QUESTION
          : openingPhase === 'confirmed' ? questionStrings[0]
          : `Welcome back, ${candidateInfo.fullname}. Let us continue with our current question: ${activeQuestionTitleRef.current}`
        : isRetry && candidateIntroCompletedRef.current
        ? `Welcome back, ${candidateInfo.fullname}. Let us continue with our current question: ${activeQuestionTitleRef.current}`
        : `Hello ${candidateInfo.fullname}, welcome to your interview. Thank you for joining today. We will go through your technical interview for the ${interview.jobPosition} role step by step, one question at a time. To begin, could you briefly introduce yourself?`;

      // Unlock browser audio context / speech synthesis right inside user-initiated startInterview and verify readiness
      const audioUnlock = await unlockPersistentInterviewAudioAsync();
      await unlockBrowserAudio();
      const hasAudioOutput =
        audioUnlock.unlocked ||
        (typeof window !== 'undefined' && 'speechSynthesis' in window) ||
        Boolean(getPersistentAudioContext());
      if (!usingTextMode && !hasAudioOutput) {
        const audioErr = 'Browser audio output could not be initialized. Please enable audio playback and click Retry Audio.';
        setConnectionError(audioErr);
        updateConversationState('ERROR');
        toast.error(audioErr);
        return false;
      }

      // Option A: VAPI AI Assistant Integration (skip when running in Text Fallback Mode)
      if (!usingTextMode && isVapiConfigured()) {
        try {
          // Revalidate immediately before handing input to Vapi. If the browser
          // ended the setup track during async interview preparation, acquire a
          // replacement once here rather than passing a stale reference.
          audioTrack = await acquireMicrophoneStream();
          console.info('[MIC DIAGNOSTICS] Passing verified microphone track to Vapi.', {
            audioTrackCount: activeStreamRef.current?.getAudioTracks().length ?? 0,
            trackReadyState: audioTrack.readyState,
            trackEnabled: audioTrack.enabled,
            trackMuted: audioTrack.muted,
            audioContextState: audioContextRef.current?.state ?? getPersistentAudioContext()?.state ?? 'unavailable',
          });
          // Ensure refs are synchronously populated before registering Vapi callbacks
          candidateRef.current = candidateInfo;
          const activeIv = interviewRef.current || interview;

          const greetingGen = ++aiPlaybackGenerationRef.current;
          setAwaitingPlayback(true);
          isAiSpeakingRef.current = true;
          expectingAssistantSpeechRef.current = true;
          vapiRemoteAudioConfirmedRef.current = false;
          let startTimeoutId: ReturnType<typeof setTimeout> | null = null;
          expectingAssistantSpeechRef.current = true;
          await Promise.race([
            vapiVoiceManager.startCall({
              interviewId,
              jobPosition: activeIv.jobPosition,
              candidateName: candidateInfo.fullname,
              candidateEmail: candidateInfo.email,
              questions: questionStrings,
              nativeConversation: nativeConversation ? {
                openingPhase,
                questionIndex: currentQuestionIdxRef.current,
                remainingSeconds: Math.max(0, interviewDurationSeconds - elapsedSecondsRef.current),
                priorTurns: messagesRef.current.filter((_, index, turns) => index < 4 || index >= turns.length - 16)
                  .map(({ speaker, content }) => ({ speaker, content: content.slice(0, 900) })),
              } : undefined,
              onSpokenQuestion: text => {
                if (!nativeConversation || openingPhaseRef.current === 'questions') setSpokenQuestion(text);
              },
              onConversationTurn: (text, isUser) => {
                if (vapiManualStopRef.current && !submittingRef.current) return;
                let openingQuestionStarted = false;
                if (nativeConversation && openingPhaseRef.current !== 'questions') {
                  const phase = openingPhaseRef.current;
                  const first = normalizeInterviewSpeech(questionStrings[0] || '');
                  if (phase === 'confirmed' && !isUser) {
                    firstQuestionSpoken += ` ${normalizeInterviewSpeech(text)}`;
                  }
                  if (phase === 'confirmed' && !isUser && first && firstQuestionSpoken.includes(first)) {
                    openingPhaseRef.current = 'questions';
                    openingQuestionStarted = true;
                    setCandidateIntroCompleted(true);
                  } else {
                    if (isUser && phase === 'readiness' && confirmsInterviewReadiness(text)) {
                      openingPhaseRef.current = 'confirmed';
                    } else if (!isUser && phase === 'introduction') {
                      openingPhaseRef.current = 'readiness';
                    }
                    addConversationMessage({ speaker: isUser ? 'candidate' : 'ai', content: text, questionTitle: '' });
                    if (isUser) setLiveCandidateSpeech('');
                    return;
                  }
                }
                if (isUser) {
                  addConversationMessage({ speaker: 'candidate', content: text });
                  setLiveCandidateSpeech('');
                  candidateIntroCompletedRef.current = true;
                  nativeCurrentQuestionAnsweredRef.current = true;
                  return;
                }
                // Explicit UI playback (deadline/closing) already adds its own transcript.
                if (text.trim().toLowerCase() === lastLocalAiTextRef.current &&
                    unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
                const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                const normalized = normalize(text);
                const mainQuestionIndex = openingQuestionStarted ? 0 : questionStrings.findIndex(q => q && normalized.includes(normalize(q)));
                const prompt = mainQuestionIndex >= 0 ? questionStrings[mainQuestionIndex]
                  : text.match(/[^?!.]+\?/g)?.at(-1)?.trim();
                if (mainQuestionIndex >= 0) {
                  currentQuestionIdxRef.current = mainQuestionIndex;
                  setCurrentQuestionIdx(mainQuestionIndex);
                }
                if (prompt) {
                  nativeCurrentQuestionAnsweredRef.current = false;
                  setSpokenQuestion(null);
                  activeQuestionTitleRef.current = prompt;
                  setActiveQuestionTitle(prompt);
                }
                addConversationMessage({ speaker: 'ai', content: text });
              },
              codingEnabled: Boolean(activeIv.coding_enabled),
              codingConfig: activeIv.coding_config || null,
              audioTrack,
              jobDescription: activeIv.jobDescription || '',
              candidateProfile: candidateInfo,
              firstMessageOverride: greeting,
              onCallStart: () => {
                if (!nativeConversation) addConversationMessage({ speaker: 'ai', content: greeting });
                setIsVoiceConnected(true);
                console.info('[MIC DIAGNOSTICS] Vapi call started; this confirms call setup only.', {
                  microphoneTrackReadyState: audioTrack?.readyState ?? 'none',
                  microphoneTrackEnabled: audioTrack?.enabled ?? false,
                  microphoneTrackMuted: audioTrack?.muted ?? false,
                  audioContextState: getPersistentAudioContext()?.state ?? 'unavailable',
                });
                if (!nativeConversation) updateConversationState('AI_SPEAKING');
              },
              onCallConnected: () => {
                setIsVoiceConnected(true);
                candidateAudioActivityRef.current = 'unverified';
                vapiInputMismatchRef.current = null;
                vapiInputConnectedAtRef.current = performance.now();
                vapiTrackRecoveryAttemptedRef.current = false;
                setVoiceInputWarning(false);
                console.info('[MIC DIAGNOSTICS] Vapi voice service connected; waiting independently for local input level.', {
                  microphoneTrackReadyState: audioTrack?.readyState ?? 'none',
                  microphoneTrackEnabled: audioTrack?.enabled ?? false,
                  microphoneTrackMuted: audioTrack?.muted ?? false,
                  audioContextState: getPersistentAudioContext()?.state ?? 'unavailable',
                });
                // Reset the retry budget only after the connection proves stable, so a
                // flapping connection cannot reconnect forever.
                if (vapiStableConnectionTimerRef.current) {
                  clearTimeout(vapiStableConnectionTimerRef.current);
                }
                vapiStableConnectionTimerRef.current = setTimeout(() => {
                  vapiStableConnectionTimerRef.current = null;
                  if (vapiVoiceManager.isSessionActive()) {
                    vapiReconnectAttemptsRef.current = 0;
                  }
                }, 15000);
                logInterviewEvent('PROVIDER_CONNECTED', { provider: 'vapi' });
                toast.success('Connected to AI Voice Interview Assistant');
              },
              onCallEnd: () => {
                setIsVoiceConnected(false);
                expectingAssistantSpeechRef.current = false;
                if (vapiStableConnectionTimerRef.current) {
                  clearTimeout(vapiStableConnectionTimerRef.current);
                  vapiStableConnectionTimerRef.current = null;
                }
                if (vapiManualStopRef.current) return;
                if (unifiedStageRef.current === 'INTERVIEW_COMPLETED') {
                  submitInterviewRef.current();
                  return;
                }
                if (isDsaPausedInterviewStage(unifiedStageRef.current)) {
                  return;
                }
                console.warn('[VOICE PIPELINE] WebRTC call ended unexpectedly mid-interview; starting controlled reconnect.');
                vapiSttFallbackStartedRef.current = false;
                isAiSpeakingRef.current = false;
                if (vapiAudioVerificationTimerRef.current) {
                  clearTimeout(vapiAudioVerificationTimerRef.current);
                  vapiAudioVerificationTimerRef.current = null;
                }
                if (aiPlaybackFallbackTimerRef.current) {
                  clearTimeout(aiPlaybackFallbackTimerRef.current);
                  aiPlaybackFallbackTimerRef.current = null;
                }
                attemptVapiReconnectRef.current('call_ended');
              },
              onAudioPlaybackConfirmed: () => {
                vapiRemoteAudioConfirmedRef.current = true;
                setAudioBlockedText(null);
                if (vapiAudioVerificationTimerRef.current) {
                  clearTimeout(vapiAudioVerificationTimerRef.current);
                  vapiAudioVerificationTimerRef.current = null;
                }
              },
              onAudioAutoplayBlocked: () => {
                console.warn('[VOICE PIPELINE] Vapi audio autoplay blocked by browser.');
                const pendingText = lastLocalAiTextRef.current || activeQuestionTitleRef.current;
                if (pendingText) {
                  setAudioBlockedText(pendingText);
                }
              },
              onAssistantSpeechStart: () => {
                if (nativeConversation && !pendingPlaybackCompleteRef.current) {
                  if (vapiManualStopRef.current) return;
                  isAiSpeakingRef.current = true;
                  nativeCandidateSpeakingRef.current = false;
                  setIsCandidateSpeaking(false);
                  setAwaitingPlayback(false);
                  updateConversationState('AI_SPEAKING');
                  const { speechEnd, transcriptFinal } = nativeTurnClockRef.current;
                  const responseStart = performance.now();
                  if (speechEnd !== undefined) {
                    const timing = {
                      speechEndToTranscriptFinalMs: transcriptFinal === undefined ? null : Math.round(transcriptFinal - speechEnd),
                      transcriptFinalToResponseMs: transcriptFinal === undefined ? null : Math.round(responseStart - transcriptFinal),
                      responseLatencyMs: Math.round(responseStart - speechEnd),
                      via: 'vapi_speech_update',
                    };
                    performance.mark('vapi-interview-response', { detail: timing });
                    logInterviewEvent('AI_RESPONSE_STARTED', timing);
                  }
                  nativeTurnClockRef.current = {};
                  return;
                }
                // Only the validated client turn pipeline may speak; suppress autonomous assistant LLM audio.
                if (!expectingAssistantSpeechRef.current) {
                  console.warn('[VOICE PIPELINE] Suppressing autonomous Vapi assistant speech not initiated by the validated turn pipeline.');
                  vapiVoiceManager.pauseRemoteAudio();
                  return;
                }
                // Ignore unvalidated autonomous Vapi LLM speech if our validation pipeline is processing an answer
                if (processingLockRef.current && !isAiSpeakingRef.current) {
                  console.warn('[VOICE PIPELINE] Suppressing unvalidated remote Vapi speech while answer validation is active.');
                  vapiVoiceManager.pauseRemoteAudio();
                  return;
                }
                setAwaitingPlayback(false);
                console.info('[VOICE PIPELINE] Interviewer audio playback started.', {
                  interviewId,
                  turnOrder: turnCounterRef.current,
                  questionIndex: currentQuestionIdxRef.current,
                });
                isAiSpeakingRef.current = true;
                setIsCandidateSpeaking(false);
                if (aiPlaybackFallbackTimerRef.current) {
                  clearTimeout(aiPlaybackFallbackTimerRef.current);
                  aiPlaybackFallbackTimerRef.current = null;
                }
                if (longPausePromptTimerRef.current) {
                  clearTimeout(longPausePromptTimerRef.current);
                  longPausePromptTimerRef.current = null;
                }
                updateConversationState('AI_SPEAKING');
                stopSpeechRecognition();
                const speechEndedAt = candidateSpeechEndedAtRef.current;
                if (speechEndedAt !== null) {
                  logInterviewEvent('AI_RESPONSE_STARTED', {
                    responseLatencyMs: Math.round(performance.now() - speechEndedAt),
                    questionIndex: currentQuestionIdxRef.current,
                    via: 'vapi_speech_update',
                  });
                  candidateSpeechEndedAtRef.current = null;
                }
                // Re-arm generous fallback deadline while remote assistant audio is actively playing
                const playbackGen = aiPlaybackGenerationRef.current;
                const estByWords = Math.max(
                  6000,
                  activePlaybackWordCountRef.current * 550 + 4000
                );
                const deadlineMs = Math.max(
                  estByWords,
                  estimateAiSpeechPlaybackMs(lastLocalAiTextRef.current || activeQuestionTitleRef.current || '', INDIAN_ENGLISH_SPEECH_RATE)
                );
                aiPlaybackFallbackTimerRef.current = setTimeout(() => {
                  if (
                    aiPlaybackGenerationRef.current === playbackGen &&
                    conversationStateRef.current === 'AI_SPEAKING' &&
                    !isDsaPausedInterviewStage(unifiedStageRef.current)
                  ) {
                    if (pendingPlaybackCompleteRef.current) {
                      pendingPlaybackCompleteRef.current();
                    } else {
                      isAiSpeakingRef.current = false;
                      resumeCandidateListeningRef.current();
                    }
                  }
                }, deadlineMs);
              },
              onAssistantSpeechEnd: () => {
                if (nativeConversation && !pendingPlaybackCompleteRef.current) {
                  if (vapiManualStopRef.current) return;
                  expectingAssistantSpeechRef.current = false;
                  isAiSpeakingRef.current = false;
                  if (conversationStateRef.current === 'AI_SPEAKING') updateConversationState('LISTENING');
                  return;
                }
                const wasExpected = expectingAssistantSpeechRef.current;
                expectingAssistantSpeechRef.current = false;
                // Ignore the tail of autonomous Vapi assistant speech that we suppressed.
                if (!wasExpected) {
                  return;
                }
                console.info('[VOICE PIPELINE] Interviewer audio playback completed.', {
                  interviewId,
                  turnOrder: turnCounterRef.current,
                  questionIndex: currentQuestionIdxRef.current,
                });
                if (processingLockRef.current && !isAiSpeakingRef.current) {
                  return;
                }
                if (aiPlaybackFallbackTimerRef.current) {
                  clearTimeout(aiPlaybackFallbackTimerRef.current);
                  aiPlaybackFallbackTimerRef.current = null;
                }
                if (pendingCodingAnnouncementRef.current) {
                  isAiSpeakingRef.current = false;
                  pendingCodingAnnouncementRef.current = false;
                  logOrchestrationEvent({
                    tag: '[GEMINI] DSA announcement completed',
                    interviewId,
                    correlationId: activeCorrelationIdRef.current,
                    details: { via: 'vapi_speech_end' },
                  });
                  updateConversationState('CODING_ROUND_ACTIVE');
                  return;
                }
                if (isDsaPausedInterviewStage(unifiedStageRef.current)) {
                  isAiSpeakingRef.current = false;
                  updateConversationState('CODING_ROUND_ACTIVE');
                  return;
                }
                if (pendingPlaybackCompleteRef.current) {
                  pendingPlaybackCompleteRef.current();
                  return;
                }
                isAiSpeakingRef.current = false;
                logInterviewEvent('AI_RESPONSE_COMPLETED', { via: 'vapi_speech_end' });
                console.log('[VOICE PIPELINE] AI assistant speech ended. Resuming candidate listening.');
                resumeCandidateListeningRef.current();
              },
              onUserInterrupted: () => {
                if (nativeConversation) {
                  if (vapiManualStopRef.current || unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
                  isAiSpeakingRef.current = false;
                  if (conversationStateRef.current === 'AI_SPEAKING') updateConversationState('LISTENING');
                  return;
                }
                if (!isAiSpeakingRef.current || !expectingAssistantSpeechRef.current ||
                    unifiedStageRef.current === 'INTERVIEW_COMPLETED' ||
                    isCodingPausedStage(unifiedStageRef.current)) return;
                aiPlaybackGenerationRef.current += 1;
                pendingPlaybackCompleteRef.current = null;
                playbackQueueRef.current = [];
                resumeCandidateListeningRef.current();
              },
              onUserSpeechStart: () => {
                if (nativeConversation) {
                  if (vapiManualStopRef.current || isMutedRef.current || nativeCandidateSpeakingRef.current ||
                      unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
                  nativeCandidateSpeakingRef.current = true;
                  nativeTurnClockRef.current = {};
                  setVoiceInputWarning(false);
                  setIsCandidateSpeaking(true);
                  if (!isAiSpeakingRef.current) updateConversationState('LISTENING');
                  return;
                }
                if (vapiManualStopRef.current || isMutedRef.current || processingLockRef.current ||
                    unifiedStageRef.current === 'INTERVIEW_COMPLETED' ||
                    isCodingPausedStage(unifiedStageRef.current) || isAiSpeakingRef.current) return;
                if (vapiUserSpeechSettleTimerRef.current) {
                  clearTimeout(vapiUserSpeechSettleTimerRef.current);
                  vapiUserSpeechSettleTimerRef.current = null;
                }
                if (silenceTimerRef.current) {
                  clearTimeout(silenceTimerRef.current);
                  silenceTimerRef.current = null;
                }
                if (longPausePromptTimerRef.current) {
                  clearTimeout(longPausePromptTimerRef.current);
                  longPausePromptTimerRef.current = null;
                }
                // Ignore echo while AI is actively speaking so assistant playback doesn't advance the turn
                if (isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING') {
                  return;
                }
                console.info('[VOICE PIPELINE] Vapi reported candidate speech onset.', {
                  interviewId,
                  questionIndex: currentQuestionIdxRef.current,
                });
                turnActivityVersionRef.current += 1;
                candidateHasSpokenThisTurnRef.current = true;
                setIsCandidateSpeaking(true);
                if (!speechStartTimeRef.current) speechStartTimeRef.current = Date.now();
                silenceStartTimeRef.current = null;
                scheduleVapiTranscriptFallback();
              },
              onUserSpeechEnd: () => {
                if (nativeConversation) {
                  if (vapiManualStopRef.current || !nativeCandidateSpeakingRef.current ||
                      unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
                  nativeCandidateSpeakingRef.current = false;
                  nativeTurnClockRef.current.speechEnd = performance.now();
                  setIsCandidateSpeaking(false);
                  if (!isAiSpeakingRef.current) updateConversationState('VALIDATING_ANSWER');
                  return;
                }
                if (isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING') {
                  return;
                }
                setIsCandidateSpeaking(false);
                console.log('[VOICE PIPELINE] Candidate pause/end detected from Vapi. Starting adaptive endpointing window...');
                if (silenceStartTimeRef.current === null) {
                  silenceStartTimeRef.current = Date.now();
                }
                scheduleCandidateEndpointingCheckRef.current('vapi_user_speech_end');
              },
              onLocalVolumeLevel: (level) => {
                const safeLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
                const activity = safeLevel > 0.01 ? 'active' : 'quiet';
                const wasActive = candidateAudioActivityRef.current === 'active';
                candidateAudioActivityRef.current = activity;
                if (activity === 'active') {
                  vapiInputMismatchRef.current = null;
                  if (!wasActive) setVoiceInputWarning(false);
                }
              },
              onToolCall: async (toolName, args) => {
                if (nativeConversation) {
                  if (toolName === 'complete_voice_interview' && !vapiManualStopRef.current &&
                      unifiedStageRef.current !== 'INTERVIEW_COMPLETED') {
                    if (openingPhaseRef.current !== 'questions') return;
                    if (nativeCurrentQuestionAnsweredRef.current && currentQuestionIdxRef.current >= questionStrings.length - 1) {
                      finishNativeInterviewRef.current('That completes the interview. Thank you for your time and your answers.');
                    } else if (!nativeCandidateSpeakingRef.current) {
                      vapiVoiceManager.addConversationContext(
                        'Keep interviewing. Ask one grounded question to gather more evidence and wait for the answer.',
                        true
                      );
                    }
                  }
                  return;
                }
                if (
                  toolName === 'trigger_dsa_coding_round' ||
                  toolName === 'start_dsa_coding_round' ||
                  toolName === 'start_dsa_assessment'
                ) {
                  logOrchestrationEvent({
                    tag: '[DSA] Transition requested',
                    interviewId,
                    correlationId: activeCorrelationIdRef.current || createCorrelationId('vapi_client_tool'),
                    details: { source: 'vapi_client_tool_call', toolName, args },
                  });
                  const totalQ = (interviewRef.current?.questionList || []).length;
                  await checkAndTriggerDsaRoundRef.current({
                    currentStage: (args?.currentStage as UnifiedInterviewStage) || 'TECHNICAL_INTERVIEW',
                    askedTechnicalCount: Number(args?.askedTechnicalCount) || currentQuestionIdxRef.current + 1,
                    totalTechnicalQuestions: totalQ,
                    forceTrigger: true,
                    triggerSource: 'vapi_client_tool_call',
                  });
                }
              },
              onTranscript: async (text, isUser) => {
                const clean = text?.trim();
                if (!clean) return;
                if (nativeConversation) {
                  if (isUser && !vapiManualStopRef.current) nativeTurnClockRef.current.transcriptFinal = performance.now();
                  return;
                }

                if (isUser) {
                  if (processingLockRef.current || vapiManualStopRef.current ||
                      isCodingPausedStage(unifiedStageRef.current) ||
                      unifiedStageRef.current === 'INTERVIEW_COMPLETED' || isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING') {
                    return;
                  }
                  lastVapiUserTranscriptAtRef.current = Date.now();
                  clearVapiTranscriptFallback();
                  if (!claimTranscriptProvider('vapi')) {
                    console.info('[VOICE PIPELINE] Ignoring Vapi final transcript because the browser provider already owns this turn.', {
                      interviewId,
                      questionIndex: currentQuestionIdxRef.current,
                    });
                    return;
                  }
                  setTranscriptionError(null);
                  stopSpeechRecognition();
                  console.info('[VOICE PIPELINE] Final candidate transcript received from Vapi.', {
                    interviewId,
                    questionIndex: currentQuestionIdxRef.current,
                    characterCount: clean.length,
                  });
                  const merged = mergeCandidateTranscriptChunk(
                    candidateSpeechBufferRef.current,
                    clean,
                    'delta'
                  );
                  candidateSpeechBufferRef.current = merged;
                  activeInterimSegmentRef.current = '';
                  hasPendingInterimSpeechRef.current = false;
                  liveCandidateSpeechRef.current = merged;
                  setLiveCandidateSpeech(merged);
                  candidateHasSpokenThisTurnRef.current = true;
                  if (!speechStartTimeRef.current) speechStartTimeRef.current = Date.now();
                  lastTranscriptChunkAtRef.current = Date.now();
                  silenceStartTimeRef.current ??= Date.now();
                  if (longPausePromptTimerRef.current) {
                    clearTimeout(longPausePromptTimerRef.current);
                    longPausePromptTimerRef.current = null;
                  }
                  logInterviewEvent('TRANSCRIPTION_FINAL', { characterCount: merged.length, provider: 'vapi' });
                  scheduleCandidateEndpointingCheckRef.current('vapi_final_transcript');
                } else {
                  if (!expectingAssistantSpeechRef.current) {
                    return;
                  }
                  if (processingLockRef.current || isFinalizingTurnRef.current) {
                    return;
                  }
                  // Assistant transcript from Vapi: deduplicate against local playAiResponse / greeting
                  const cleanLower = clean.toLowerCase();
                  if (
                    lastLocalAiTextRef.current === cleanLower ||
                    (lastLocalAiTextRef.current &&
                      lastLocalAiTextRef.current.length >= cleanLower.length &&
                      lastLocalAiTextRef.current.includes(cleanLower))
                  ) {
                    return;
                  }
                  addConversationMessage({ speaker: 'ai', content: clean });

                  // If Vapi's assistant verbally announces moving to coding assessment, ensure backend creates session
                  if (
                    interviewRef.current?.coding_enabled &&
                    !codingHandedOffRef.current &&
                    /(coding assessment|coding workspace|coding challenge|dsa round|coding round)/i.test(clean)
                  ) {
                    const totalQ = (interviewRef.current?.questionList || []).length;
                    checkAndTriggerDsaRoundRef.current({
                      currentStage: 'TECHNICAL_INTERVIEW',
                      askedTechnicalCount: totalQ,
                      totalTechnicalQuestions: totalQ,
                      forceTrigger: true,
                      triggerSource: 'vapi_assistant_verbal_transition',
                    });
                  }
                }
              },
              onInterimTranscript: (text) => {
                if (nativeConversation) {
                  if (!vapiManualStopRef.current) setLiveCandidateSpeech(text);
                  return;
                }
                if (processingLockRef.current || vapiManualStopRef.current ||
                    isCodingPausedStage(unifiedStageRef.current) ||
                    unifiedStageRef.current === 'INTERVIEW_COMPLETED' || isAiSpeakingRef.current || conversationStateRef.current === 'AI_SPEAKING') {
                  return;
                }
                const clean = text.trim();
                if (clean) {
                  lastVapiUserTranscriptAtRef.current = Date.now();
                  clearVapiTranscriptFallback();
                  if (!claimTranscriptProvider('vapi')) return;
                  setTranscriptionError(null);
                  stopSpeechRecognition();
                  if (vapiUserSpeechSettleTimerRef.current) {
                    clearTimeout(vapiUserSpeechSettleTimerRef.current);
                    vapiUserSpeechSettleTimerRef.current = null;
                  }
                  if (silenceTimerRef.current) {
                    clearTimeout(silenceTimerRef.current);
                    silenceTimerRef.current = null;
                  }
                  if (longPausePromptTimerRef.current) {
                    clearTimeout(longPausePromptTimerRef.current);
                    longPausePromptTimerRef.current = null;
                  }
                  activeInterimSegmentRef.current = clean;
                  hasPendingInterimSpeechRef.current = true;
                  const combinedLive = mergeCandidateTranscriptChunk(
                    candidateSpeechBufferRef.current,
                    clean,
                    'delta'
                  );
                  liveCandidateSpeechRef.current = combinedLive;
                  setLiveCandidateSpeech(combinedLive);
                  candidateHasSpokenThisTurnRef.current = true;
                  setIsCandidateSpeaking(true);
                  if (!speechStartTimeRef.current) speechStartTimeRef.current = Date.now();
                  silenceStartTimeRef.current = null;
                  lastTranscriptChunkAtRef.current = Date.now();
                  turnActivityVersionRef.current += 1;
                  logInterviewEvent('TRANSCRIPTION_PARTIAL', { characterCount: combinedLive.length, provider: 'vapi' });
                }
              },
              onError: (err) => {
                console.error('[VOICE PIPELINE] [VAPI] Error:', err);
                isAiSpeakingRef.current = false;
                setIsVoiceConnected(false);
                if (
                  vapiManualStopRef.current ||
                  unifiedStageRef.current === 'INTERVIEW_COMPLETED' ||
                  isDsaPausedInterviewStage(unifiedStageRef.current)
                ) {
                  return;
                }
                attemptVapiReconnectRef.current('vapi_error');
              },
            }),
            new Promise<never>((_, reject) => {
              startTimeoutId = setTimeout(() => {
                reject(new Error('Vapi connection timed out after 10 seconds.'));
              }, 10000);
            }),
          ]).finally(() => {
            if (startTimeoutId) clearTimeout(startTimeoutId);
          });

          if (nativeConversation) {
            vapiVoiceManager.setMuted(isMutedRef.current);
            return true;
          }
          if (!expectingAssistantSpeechRef.current) return true;
          vapiVoiceManager.setMuted(isMutedRef.current);

          // Verify Vapi actually plays greeting audio within 3.8s. If not, surface a manual
          // recovery prompt — never silently switch to a different voice provider.
          if (vapiAudioVerificationTimerRef.current) {
            clearTimeout(vapiAudioVerificationTimerRef.current);
          }
          vapiAudioVerificationTimerRef.current = setTimeout(() => {
            vapiAudioVerificationTimerRef.current = null;
            if (aiPlaybackGenerationRef.current !== greetingGen) return;
            const confirmed = vapiRemoteAudioConfirmedRef.current || vapiVoiceManager.hasConfirmedAudioPlayback();
            if (!confirmed && conversationStateRef.current === 'AI_SPEAKING') {
              console.warn('[VOICE PIPELINE] Initial Vapi greeting audio not confirmed within 3800ms; surfacing manual audio recovery.');
              setAudioBlockedText(greeting);
            }
          }, 3800);

          // Set generous greeting fallback timer scaled to moderate Indian English rate
          const estimatedMs = estimateAiSpeechPlaybackMs(greeting, INDIAN_ENGLISH_SPEECH_RATE);
          aiPlaybackFallbackTimerRef.current = setTimeout(() => {
            console.log('[VOICE PIPELINE] Greeting playback fallback elapsed. Reactivating LISTENING...');
            if (
              aiPlaybackGenerationRef.current === greetingGen &&
              conversationStateRef.current === 'AI_SPEAKING' &&
              !isDsaPausedInterviewStage(unifiedStageRef.current)
            ) {
              isAiSpeakingRef.current = false;
              resumeCandidateListeningRef.current();
            }
          }, estimatedMs);
          return true;
        } catch (err) {
          console.warn('[VOICE PIPELINE] [VAPI] Voice manager launch failed or timed out:', err);
          expectingAssistantSpeechRef.current = false;
          await vapiVoiceManager.stopCall().catch(() => {});
          const errMsg = normalizeErrorMessage(err, 'Unable to connect to the AI voice interviewer.');
          setConnectionError(`${errMsg} Please check your network and click Retry Audio.`);
          updateConversationState('ERROR');
          setIsVoiceConnected(false);
          logInterviewEvent('ERROR', { error: errMsg });
          return false;
        }
      }

      // Option B: Real-Time Browser Speech Engine (only when Vapi is not configured at all)
      logInterviewEvent('PROVIDER_CONNECTED', { provider: 'web_speech' });
      playAiResponse(greeting);
      return true;
    } finally {
      isStartingInterviewRef.current = false;
      setIsRetrying(false);
    }
  };

  /**
   * Controlled Vapi WebRTC reconnect with a bounded retry limit and exponential backoff.
   * Never silently downgrades the live interview to browser SpeechRecognition.
   */
  const attemptVapiReconnect = async (reason: string) => {
    if (!isVapiConfigured() || vapiManualStopRef.current) return;
    if (isReconnectingRef.current || vapiReconnectTimerRef.current) return;
    if (!candidateRef.current) return;
    if (
      unifiedStageRef.current === 'INTERVIEW_COMPLETED' ||
      isDsaPausedInterviewStage(unifiedStageRef.current)
    ) {
      return;
    }
    if (vapiReconnectAttemptsRef.current >= MAX_VAPI_RECONNECT_ATTEMPTS) {
      setIsVoiceConnected(false);
      setConnectionError('Unable to restore the voice connection. Please check your network and click Retry Audio.');
      updateConversationState('ERROR');
      return;
    }

    isReconnectingRef.current = true;
    const attempt = ++vapiReconnectAttemptsRef.current;
    setIsVoiceConnected(false);
    setIsCandidateSpeaking(false);
    updateConversationState('RECONNECTING');
    setConnectionError(
      `Voice connection lost. Reconnecting (attempt ${attempt} of ${MAX_VAPI_RECONNECT_ATTEMPTS})...`
    );
    logInterviewEvent('ERROR', { reason, reconnectAttempt: attempt });

    let restored = false;
    try {
      await vapiVoiceManager.stopCall().catch(() => {});
      stopMicrophoneTracks();
      restored = await startInterview(
        { ...candidateRef.current, inputMode: 'voice' },
        true
      );
    } catch (err) {
      console.warn('[VOICE PIPELINE] Reconnect attempt failed:', err);
      restored = false;
    } finally {
      isReconnectingRef.current = false;
    }

    if (restored && vapiVoiceManager.isSessionActive()) {
      setIsVoiceConnected(true);
      setConnectionError(null);
      toast.success('Voice connection restored.');
      return;
    }

    if (vapiReconnectAttemptsRef.current >= MAX_VAPI_RECONNECT_ATTEMPTS) {
      setIsVoiceConnected(false);
      setConnectionError('Unable to restore the voice connection. Please check your network and click Retry Audio.');
      updateConversationState('ERROR');
      return;
    }

    const backoffMs = Math.min(8000, 1200 * 2 ** (attempt - 1));
    vapiReconnectTimerRef.current = setTimeout(() => {
      vapiReconnectTimerRef.current = null;
      void attemptVapiReconnect(reason);
    }, backoffMs);
  };

  attemptVapiReconnectRef.current = (reason: string) => {
    void attemptVapiReconnect(reason);
  };

  const initiateCodingRound = useCallback(
    (
      sessionInfo: {
        sessionId: string;
        codingUrl: string;
        questionCount: number;
        difficulty: string;
        durationMinutes: number;
        remainingSeconds: number;
        languages?: string[];
        topics?: string[];
      } | null,
      announcementOverride?: string,
      correlationId?: string
    ) => {
      // Never announce or claim link generation without a verified coding session & URL
      if (!sessionInfo || !sessionInfo.sessionId || !sessionInfo.codingUrl) {
        logOrchestrationEvent({
          tag: '[FRONTEND] Coding session event rejected (missing sessionId or codingUrl)',
          interviewId,
          correlationId: correlationId || activeCorrelationIdRef.current,
          level: 'error',
        });
        toast.error('Failed to prepare coding workspace link. Please try Next Question or refresh.');
        return;
      }

      if (
        codingHandedOffRef.current &&
        notifiedSessionIdsRef.current.has(sessionInfo.sessionId)
      ) {
        return;
      }

      notifiedSessionIdsRef.current.add(sessionInfo.sessionId);
      codingHandedOffRef.current = true;
      const resolvedTok =
        extractTokenFromUrl(sessionInfo.codingUrl) ||
        resolveStoredCodingToken(sessionInfo.sessionId);
      if (resolvedTok) {
        persistCodingSessionToken(sessionInfo.sessionId, resolvedTok);
      }
      const sessionWithToken =
        resolvedTok && !extractTokenFromUrl(sessionInfo.codingUrl)
          ? {
              ...sessionInfo,
              codingUrl: `${sessionInfo.codingUrl}${sessionInfo.codingUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(resolvedTok)}`,
            }
          : sessionInfo;

      const corrId = correlationId || activeCorrelationIdRef.current || createCorrelationId('fe_dsa');
      activeCorrelationIdRef.current = corrId;

      logOrchestrationEvent({
        tag: '[FRONTEND] Coding session event received',
        interviewId,
        correlationId: corrId,
        details: { sessionId: sessionWithToken.sessionId, codingUrl: sessionWithToken.codingUrl.split('?')[0] },
      });

      // Backend orchestrator already persisted DSA_ROUND_ACTIVE; update local state without redundant PATCH
      updateUnifiedStage('DSA_ROUND_ACTIVE', true);
      stopSpeechRecognition();
      clearSilenceDetector();
      if (vapiUserSpeechSettleTimerRef.current) {
        clearTimeout(vapiUserSpeechSettleTimerRef.current);
        vapiUserSpeechSettleTimerRef.current = null;
      }
      if (aiPlaybackFallbackTimerRef.current) {
        clearTimeout(aiPlaybackFallbackTimerRef.current);
        aiPlaybackFallbackTimerRef.current = null;
      }
      if (vapiVoiceManager.isSessionActive()) {
        vapiVoiceManager.setMuted(true);
      }
      setIsMuted(true);

      // 1. Update frontend state and display coding link BEFORE voice announcement
      setActiveCodingSession(sessionWithToken);
      logOrchestrationEvent({
        tag: '[FRONTEND] Coding link displayed',
        interviewId,
        correlationId: corrId,
        details: { codingUrl: sessionWithToken.codingUrl.split('?')[0] },
      });

      const codingAnnouncement = announcementOverride || DSA_ANNOUNCEMENT_TEXT;

      setActiveQuestionTitle('DSA Assessment Active — Complete & Submit Your Solution');
      activeQuestionTitleRef.current = 'DSA Assessment Active — Complete & Submit Your Solution';
      addConversationMessage({ speaker: 'ai', content: codingAnnouncement });
      updateConversationState('AI_SPEAKING');
      pendingCodingAnnouncementRef.current = true;

      const enterPausedCodingState = () => {
        pendingCodingAnnouncementRef.current = false;
        expectingAssistantSpeechRef.current = false;
        logOrchestrationEvent({
          tag: '[GEMINI] DSA announcement completed',
          interviewId,
          correlationId: corrId,
          details: { sessionId: sessionInfo.sessionId },
        });
        if (isCodingPausedStage(unifiedStageRef.current)) {
          updateConversationState('CODING_ROUND_ACTIVE');
        }
      };

      expectingAssistantSpeechRef.current = vapiVoiceManager.isSessionActive();
      const spokenViaVapi = vapiVoiceManager.isSessionActive()
        ? vapiVoiceManager.say(codingAnnouncement)
        : false;

      if (spokenViaVapi) {
        const wordCount = codingAnnouncement.split(/\s+/).filter(Boolean).length;
        const estimatedMs = Math.max(3500, wordCount * 360 + 1800);
        aiPlaybackFallbackTimerRef.current = setTimeout(enterPausedCodingState, estimatedMs);
      } else if (isVapiConfigured()) {
        // Do not mix voice providers during a Vapi interview; the announcement is on screen
        // and the coding workspace must become usable regardless of audio state.
        aiPlaybackFallbackTimerRef.current = setTimeout(enterPausedCodingState, 1200);
      } else {
        speakText(codingAnnouncement, enterPausedCodingState);
      }
      toast.info('DSA Assessment Ready — please open the coding workspace displayed on your screen.');
    },
    [interviewId, updateUnifiedStage]
  );

  const checkAndTriggerDsaRound = useCallback(
    async (opts: {
      currentStage: UnifiedInterviewStage;
      askedTechnicalCount: number;
      totalTechnicalQuestions: number;
      ackPrefix?: string;
      forceTrigger?: boolean;
      triggerSource?: string;
    }): Promise<boolean> => {
      const currentInterview = interviewRef.current || interview;
      const currentCandidate = candidateRef.current || candidate;
      if (!currentInterview?.coding_enabled || codingHandedOffRef.current || isTriggeringDsaRef.current) {
        return false;
      }

      const corrId = activeCorrelationIdRef.current || createCorrelationId('dsa');
      activeCorrelationIdRef.current = corrId;

      isTriggeringDsaRef.current = true;
      setIsTriggeringDsa(true);
      try {
        logOrchestrationEvent({
          tag: '[DSA] Transition requested',
          interviewId,
          correlationId: corrId,
          details: {
            currentStage: opts.currentStage,
            askedTechnicalCount: opts.askedTechnicalCount,
            totalTechnicalQuestions: opts.totalTechnicalQuestions,
            forceTrigger: Boolean(opts.forceTrigger),
            triggerSource: opts.triggerSource || 'frontend_orchestrate',
          },
        });

        const res = await fetch('/api/interview/orchestrate', {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
          headers: getInterviewAuthHeaders({
            'Content-Type': 'application/json',
            'x-correlation-id': corrId,
          }),
          body: JSON.stringify({
            interview_id: interviewId,
            currentStage: opts.currentStage,
            askedTechnicalCount: opts.askedTechnicalCount,
            totalTechnicalQuestions: opts.totalTechnicalQuestions,
            candidateEmail: currentCandidate?.email || undefined,
            candidateName: currentCandidate?.fullname || undefined,
            forceTrigger: Boolean(opts.forceTrigger),
            triggerSource: opts.triggerSource || 'frontend_orchestrate',
            correlationId: corrId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || `Orchestration endpoint failed (${res.status}).`);
        }
        if (data.alreadyEvaluated && data.followUpSummary) {
          handleCodingRoundCompleted(data.followUpSummary);
          return true;
        }
        if (data.shouldTriggerDSA && data.codingSession?.codingUrl) {
          initiateCodingRound(data.codingSession, data.announcement, data.correlationId || corrId);
          return true;
        }
        return false;
      } catch (err: any) {
        logOrchestrationEvent({
          tag: '[DSA] Transition failed',
          interviewId,
          correlationId: corrId,
          level: 'error',
          details: { error: err?.message || 'Unknown orchestration error' },
        });
        toast.error(err?.message || 'Unable to start DSA coding session. Please try again.');
        return false;
      } finally {
        isTriggeringDsaRef.current = false;
        setIsTriggeringDsa(false);
      }
    },
    [interview, candidate, interviewId, initiateCodingRound]
  );

  const handleCodingRoundCompleted = useCallback(
    (followUpSummary: any) => {
      if (
        unifiedStageRef.current === 'DSA_FOLLOW_UP' ||
        unifiedStageRef.current === 'CODING_FOLLOW_UP' ||
        unifiedStageRef.current === 'INTERVIEW_COMPLETED'
      ) {
        return;
      }

      const corrId = activeCorrelationIdRef.current || createCorrelationId('followup');
      codingFollowUpSummaryRef.current = followUpSummary;
      setCodingFollowUpSummary(followUpSummary);
      setShowInlineCodingWorkspace(false);
      setActiveCodingSession((prev) =>
        prev ? { ...prev, remainingSeconds: 0 } : prev
      );

      const rawQuestions: string[] =
        Array.isArray(followUpSummary?.followUpQuestions) && followUpSummary.followUpQuestions.length > 0
          ? followUpSummary.followUpQuestions.slice(0, 2)
          : [
              `Why did you choose your approach for ${followUpSummary?.questionTitle || 'this problem'}, and what is its time and space complexity?`,
              `What edge cases did you consider—for example, empty or boundary inputs—and could you optimize or solve it differently?`,
            ];

      codingFollowUpQueueRef.current = rawQuestions;
      codingFollowUpIndexRef.current = 0;

      updateUnifiedStage('DSA_FOLLOW_UP', true);
      const firstFollowUp = rawQuestions[0];
      setActiveQuestionTitle(firstFollowUp);
      activeQuestionTitleRef.current = firstFollowUp;

      // Unmute mic and resume AI voice interviewer
      setIsMuted(false);
      if (vapiVoiceManager.isSessionActive()) {
        vapiVoiceManager.setMuted(false);
      }

      const passed = followUpSummary?.passedTestCases ?? 0;
      const total = followUpSummary?.totalTestCases ?? 0;
      const langLabel = followUpSummary?.language ? String(followUpSummary.language).toUpperCase() : 'code';

      const resumeMessage = `Welcome back! I have received and evaluated your ${langLabel} submission for ${
        followUpSummary?.questionTitle || 'the coding challenge'
      }, which passed ${passed} out of ${total} official test cases. Let's discuss your code: ${firstFollowUp}`;

      logOrchestrationEvent({
        tag: '[GEMINI] Follow-up interview resumed',
        interviewId,
        correlationId: corrId,
        details: { questionTitle: followUpSummary?.questionTitle, passed, total },
      });

      playAiResponse(resumeMessage);
      toast.success('Coding evaluation received! AI interviewer resumed for DSA follow-up questions.');
    },
    [interviewId, updateUnifiedStage]
  );

  // Keep refs updated for long-lived Vapi / Realtime callbacks
  const handleEndOfCandidateSpeechRef = useRef(handleEndOfCandidateSpeech);
  const scheduleCandidateEndpointingCheckRef = useRef(scheduleCandidateEndpointingCheck);
  const resumeCandidateListeningRef = useRef(resumeCandidateListening);
  const checkAndTriggerDsaRoundRef = useRef(checkAndTriggerDsaRound);
  const initiateCodingRoundRef = useRef(initiateCodingRound);
  const handleCodingRoundCompletedRef = useRef(handleCodingRoundCompleted);

  useEffect(() => {
    handleEndOfCandidateSpeechRef.current = handleEndOfCandidateSpeech;
    scheduleCandidateEndpointingCheckRef.current = scheduleCandidateEndpointingCheck;
    resumeCandidateListeningRef.current = resumeCandidateListening;
    checkAndTriggerDsaRoundRef.current = checkAndTriggerDsaRound;
    initiateCodingRoundRef.current = initiateCodingRound;
    handleCodingRoundCompletedRef.current = handleCodingRoundCompleted;
  });

  // Supabase Realtime synchronization for coding_sessions, coding_rounds, and interviews stage
  useEffect(() => {
    if (!interviewId || !UUID_REGEX.test(interviewId) || !isSupabaseConfigured() || !supabase) {
      return;
    }

    const syncFromOrchestrator = async () => {
      try {
        const currentEmail = candidateRef.current?.email || '';
        const emailParam = currentEmail ? `&candidateEmail=${encodeURIComponent(currentEmail)}` : '';
        const res = await fetch(
          `/api/interview/orchestrate?interview_id=${encodeURIComponent(interviewId)}${emailParam}&_t=${Date.now()}`,
          { cache: 'no-store', headers: getInterviewAuthHeaders() }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data?.followUpSummary && (data.stage === 'DSA_FOLLOW_UP' || data.stage === 'DSA_EVALUATION_COMPLETED')) {
          handleCodingRoundCompletedRef.current(data.followUpSummary);
          return;
        }
        if (data?.codingSession?.codingUrl && !codingHandedOffRef.current) {
          let nextSession = data.codingSession;
          const hasTok =
            extractTokenFromUrl(nextSession.codingUrl) ||
            resolveStoredCodingToken(nextSession.sessionId);
          if (!hasTok) {
            try {
              const postRes = await fetch('/api/interview/orchestrate', {
                method: 'POST',
                headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  interview_id: interviewId,
                  currentStage: data.stage || 'DSA_ROUND_ACTIVE',
                  candidateEmail: currentEmail || undefined,
                  forceTrigger: true,
                  triggerSource: 'realtime_token_sync',
                }),
              });
              if (postRes.ok) {
                const postData = await postRes.json();
                if (postData?.codingSession?.codingUrl) {
                  nextSession = postData.codingSession;
                }
              }
            } catch {}
          }
          initiateCodingRoundRef.current(nextSession, DSA_ANNOUNCEMENT_TEXT, data.correlationId);
        }
      } catch (err: any) {
        console.warn('[RealtimeSync] Failed to refresh orchestration state:', err?.message || err);
      }
    };

    const channel = supabase
      .channel(`interview-dsa-sync-${interviewId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'coding_sessions',
          filter: `interview_id=eq.${interviewId}`,
        },
        (payload: any) => {
          const row = payload?.new;
          if (row && (row.status === 'active' || row.status === 'created') && !codingHandedOffRef.current) {
            syncFromOrchestrator();
          } else if (row && row.status === 'evaluated') {
            syncFromOrchestrator();
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'interviews',
          filter: `interview_id=eq.${interviewId}`,
        },
        (payload: any) => {
          const nextStage = payload?.new?.interview_stage;
          if (nextStage === 'DSA_ROUND_ACTIVE' && !codingHandedOffRef.current) {
            syncFromOrchestrator();
          } else if (nextStage === 'DSA_FOLLOW_UP' || nextStage === 'DSA_EVALUATION_COMPLETED') {
            syncFromOrchestrator();
          }
        }
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [interviewId]);

  // Live countdown ticker for activeCodingSession card
  useEffect(() => {
    if (!activeCodingSession || activeCodingSession.remainingSeconds <= 0 || !isCodingPausedStage(unifiedStage)) {
      return;
    }
    const timer = setInterval(() => {
      setActiveCodingSession((prev) =>
        prev && prev.remainingSeconds > 0
          ? { ...prev, remainingSeconds: prev.remainingSeconds - 1 }
          : prev
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [Boolean(activeCodingSession), unifiedStage]);

  // Listen for completion from separate coding tab via BroadcastChannel & lightweight polling
  useEffect(() => {
    if (!interviewId || !sessionStarted || !isCodingPausedStage(unifiedStage)) {
      return;
    }

    let bc: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel(`coding_round_${interviewId}`);
        bc.onmessage = (ev) => {
          if (ev?.data?.type === 'CODING_ROUND_COMPLETED' && ev.data.followUpSummary) {
            handleCodingRoundCompleted(ev.data.followUpSummary);
          }
        };
      } catch {}
    }

    const poll = setInterval(async () => {
      try {
        const tok = activeCodingTokenRef.current;
        if (tok) {
          const res = await fetch(`/api/coding/round?interview_id=${encodeURIComponent(interviewId)}&_t=${Date.now()}`, {
            cache: 'no-store',
            headers: { 'x-coding-session-token': tok },
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.round?.status === 'evaluated' && data.submissions?.length > 0) {
              const latestSub = data.submissions[0];
              const latestEval = data.evaluations?.[0];
              const q = (data.questions || []).find((item: any) => item.id === latestSub.question_id);
              handleCodingRoundCompleted({
                questionTitle: q?.title || 'Coding Challenge',
                language: latestSub.language,
                executionStatus: latestSub.execution_status,
                ...(latestEval
                  ? {
                      passedTestCases: latestSub.passed_test_cases,
                      totalTestCases: latestSub.total_test_cases,
                      score: latestEval.score,
                      algorithmIdentified: latestEval.algorithm_identified,
                      timeComplexity: latestEval.time_complexity,
                      spaceComplexity: latestEval.space_complexity,
                      followUpQuestions: latestEval.follow_up_questions,
                    }
                  : { feedbackHidden: true, followUpQuestions: [] }),
              });
              return;
            }
          }
        }

        // Fallback via orchestration state (covers standalone submission where session token was revoked)
        const orchRes = await fetch(
          `/api/interview/orchestrate?interview_id=${encodeURIComponent(interviewId)}&_t=${Date.now()}`,
          { cache: 'no-store', headers: getInterviewAuthHeaders() }
        );
        if (orchRes.ok) {
          const orchData = await orchRes.json();
          if (
            orchData?.followUpSummary &&
            (orchData.stage === 'DSA_FOLLOW_UP' || orchData.stage === 'DSA_EVALUATION_COMPLETED')
          ) {
            handleCodingRoundCompleted(orchData.followUpSummary);
          }
        }
      } catch (pollErr: any) {
        console.warn('[CodingRoundPoll] Polling notice:', pollErr?.message || pollErr);
      }
    }, 4500);

    return () => {
      clearInterval(poll);
      if (bc) bc.close();
    };
  }, [interviewId, sessionStarted, unifiedStage, handleCodingRoundCompleted]);

  const handleNextQuestion = async () => {
    if (isCodingPausedStage(unifiedStageRef.current)) {
      toast.info('Please submit your coding solution before advancing.');
      return;
    }
    hasPromptedLongSilenceRef.current = false;
    const questionsList = interview?.questionList || [];

    if (!candidateIntroCompletedRef.current || hasFollowUpPendingRef.current) {
      setCandidateIntroCompleted(true);
      candidateIntroCompletedRef.current = true;
      setHasFollowUpPending(false);
      hasFollowUpPendingRef.current = false;

      if (interview?.coding_enabled && !codingHandedOffRef.current) {
        const triggered = await checkAndTriggerDsaRound({
          currentStage: 'GENERAL_INTERVIEW',
          askedTechnicalCount: 0,
          totalTechnicalQuestions: questionsList.length,
        });
        if (triggered) return;
      }

      setCurrentQuestionIdx(0);
      currentQuestionIdxRef.current = 0;
      setFollowUpCountForCurrentQuestion(0);
      followUpCountRef.current = 0;
      const qText = typeof questionsList[0] === 'string'
        ? questionsList[0]
        : questionsList[0]?.question || 'Question 1';
      updateUnifiedStage('TECHNICAL_INTERVIEW');
      setActiveQuestionTitle(qText);
      activeQuestionTitleRef.current = qText;

      const spokenTurn = `Let's move to our first technical question: ${qText}`;
      playAiResponse(spokenTurn);
      toast.info('Moved to Question 1');
      return;
    }

    if (interview?.coding_enabled && !codingHandedOffRef.current) {
      const triggered = await checkAndTriggerDsaRound({
        currentStage: 'TECHNICAL_INTERVIEW',
        askedTechnicalCount: currentQuestionIdxRef.current + 1,
        totalTechnicalQuestions: questionsList.length,
      });
      if (triggered) return;
    }

    const nextIdx = currentQuestionIdxRef.current + 1;
    if (nextIdx < questionsList.length) {
      setCurrentQuestionIdx(nextIdx);
      currentQuestionIdxRef.current = nextIdx;
      setFollowUpCountForCurrentQuestion(0);
      followUpCountRef.current = 0;
      const nextQ = typeof questionsList[nextIdx] === 'string'
        ? questionsList[nextIdx]
        : questionsList[nextIdx].question;

      setActiveQuestionTitle(nextQ);
      activeQuestionTitleRef.current = nextQ;
      const spokenTurn = `Let's move to question ${nextIdx + 1}: ${nextQ}`;
      playAiResponse(spokenTurn);
      toast.info(`Moved to Question ${nextIdx + 1}`);
    } else if (interview?.coding_enabled && !codingHandedOffRef.current) {
      await checkAndTriggerDsaRound({
        currentStage: 'TECHNICAL_INTERVIEW',
        askedTechnicalCount: questionsList.length,
        totalTechnicalQuestions: questionsList.length,
        forceTrigger: true,
      });
    } else {
      handleSubmitInterview();
    }
  };

  const handleRepeatQuestion = () => {
    const repeatSpoken = `Repeating current question: ${activeQuestionTitleRef.current}`;
    playAiResponse(repeatSpoken);
    toast.info('Repeating current question');
  };

  const toggleMute = () => {
    const now = Date.now();
    if (now - lastMicToggleAtRef.current < 300) return;
    lastMicToggleAtRef.current = now;

    if (isMutedRef.current) {
      isMutedRef.current = false;
      setIsMuted(false);
      if (vapiVoiceManager.isSessionActive()) {
        vapiVoiceManager.setMuted(false);
      } else if (!textInputModeRef.current && conversationStateRef.current === 'LISTENING') {
        startSpeechRecognition();
      }
      toast.info('Microphone unmuted');
    } else {
      isMutedRef.current = true;
      setIsMuted(true);
      if (vapiVoiceManager.isSessionActive()) {
        vapiVoiceManager.setMuted(true);
      } else {
        stopSpeechRecognition();
      }
      toast.info('Microphone muted');
    }
  };

  const toggleInputMode = async () => {
    const now = Date.now();
    if (now - lastMicToggleAtRef.current < 300) return;
    lastMicToggleAtRef.current = now;
    unlockPersistentInterviewAudio();

    if (textInputModeRef.current) {
      // Switching from Text Mode -> Voice Mode
      try {
        await acquireMicrophoneStream();
        textInputModeRef.current = false;
        setTextInputMode(false);
        setConnectionError(null);
        if (vapiVoiceManager.isSessionActive()) {
          vapiVoiceManager.setMuted(isMutedRef.current);
        }
        if (conversationStateRef.current === 'ERROR') {
          resumeCandidateListening();
        } else if (!isMutedRef.current && conversationStateRef.current === 'LISTENING' && !vapiVoiceManager.isSessionActive()) {
          startSpeechRecognition();
        }
        toast.success('Switched to Voice Input mode');
      } catch (err: any) {
        const errMsg = normalizeErrorMessage(err, 'Microphone access is required for Voice Mode.');
        setConnectionError(errMsg);
        toast.error(errMsg);
      }
    } else {
      // Switching from Voice Mode -> Text Mode
      textInputModeRef.current = true;
      setTextInputMode(true);
      stopSpeechRecognition();
      if (vapiVoiceManager.isSessionActive()) {
        vapiVoiceManager.setMuted(true);
      }
      toast.info('Switched to Text Input mode');
    }
  };

  const handleSendTextAnswer = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = textAnswerDraft.trim();
    if (!text) return;
    if (processingLockRef.current || conversationStateRef.current === 'AI_SPEAKING') {
      toast.info('Please wait for the interviewer to finish before submitting.');
      return;
    }
    setTextAnswerDraft('');
    clearSilenceDetector();
    stopSpeechRecognition();
    await appendCandidateAnswer(text);
  };

  const handleRetryVoiceConnection = async () => {
    if (!candidate || isRetrying) return;
    unlockPersistentInterviewAudio();
    if (vapiReconnectTimerRef.current) {
      clearTimeout(vapiReconnectTimerRef.current);
      vapiReconnectTimerRef.current = null;
    }
    if (vapiStableConnectionTimerRef.current) {
      clearTimeout(vapiStableConnectionTimerRef.current);
      vapiStableConnectionTimerRef.current = null;
    }
    vapiManualStopRef.current = false;
    vapiReconnectAttemptsRef.current = 0;
    setIsRetrying(true);
    setConnectionError(null);
    updateConversationState('INITIALIZING');
    toast.info('Reconnecting interview audio...');
    isReconnectingRef.current = true;
    try {
      // Cleanly tear down any existing session so the manual retry creates exactly one new call.
      await vapiVoiceManager.stopCall().catch(() => {});
      stopMicrophoneTracks();
      const connected = await startInterview({ ...candidate, inputMode: 'voice' }, true);
      setIsVoiceConnected(Boolean(connected && vapiVoiceManager.isSessionActive()));
    } finally {
      isReconnectingRef.current = false;
      setIsRetrying(false);
    }
  };

  finishNativeInterviewRef.current = (closing) => {
    if (vapiManualStopRef.current || nativeCandidateSpeakingRef.current ||
        unifiedStageRef.current === 'INTERVIEW_COMPLETED') return;
    updateUnifiedStage('INTERVIEW_COMPLETED', true);
    // A completion tool may arrive as the model is about to speak. The final say replaces its output.
    isAiSpeakingRef.current = false;
    playAiResponse(closing, { skipResumeListening: true });
  };

  const handleSubmitInterview = async () => {
    if (submittingRef.current) return;
    if (processingLockRef.current || isFinalizingTurnRef.current) {
      toast.info('Please wait for the current answer to finish processing.');
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmissionError(null);
    updateConversationState('INTERVIEW_COMPLETED');
    setIsCandidateSpeaking(false);
    setLiveCandidateSpeech('');
    setAwaitingPlayback(false);
    setAudioBlockedText(null);
    aiPlaybackGenerationRef.current += 1;
    pendingPlaybackCompleteRef.current = null;
    playbackQueueRef.current = [];
    if (aiPlaybackFallbackTimerRef.current) clearTimeout(aiPlaybackFallbackTimerRef.current);
    if (vapiAudioVerificationTimerRef.current) clearTimeout(vapiAudioVerificationTimerRef.current);
    clearVapiTranscriptFallback();
    clearSilenceDetector();
    stopMicrophoneTracks();
    stopSpeechRecognition();

    vapiManualStopRef.current = true;
    expectingAssistantSpeechRef.current = false;
    if (vapiReconnectTimerRef.current) {
      clearTimeout(vapiReconnectTimerRef.current);
      vapiReconnectTimerRef.current = null;
    }
    if (vapiStableConnectionTimerRef.current) {
      clearTimeout(vapiStableConnectionTimerRef.current);
      vapiStableConnectionTimerRef.current = null;
    }
    setIsVoiceConnected(false);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    await vapiVoiceManager.stopCall();
    await Promise.all(pendingTurnWritesRef.current);

    // Construct full aggregated transcript from all messages
    const fullTranscript = messagesRef.current
      .map((m) => `${m.speaker === 'ai' ? 'AI' : 'Candidate'}: ${m.content}`)
      .join('\n');

    try {
      const res = await fetch('/api/candidate/submit', {
        method: 'POST',
        signal: AbortSignal.timeout(60000),
        headers: getInterviewAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          interview_id: interviewId,
          fullname: candidate?.fullname || 'Candidate',
          email: candidate?.email || undefined,
          conversation_transcript: fullTranscript || 'Candidate completed interactive voice interview.',
          question_selection: nativeVapiRef.current ? 'adaptive' : 'planned',
          question_evaluations: nativeVapiRef.current
            ? messagesRef.current.flatMap(message => message.speaker === 'candidate' && message.questionTitle
              ? [{ question: message.questionTitle, answer: message.content }]
              : [])
            : evaluatedAnswersRef.current,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.result) {
        if (typeof window !== 'undefined' && interviewId) {
          try {
            window.sessionStorage.removeItem(`interview_progress_${interviewId}`);
          } catch {}
        }
        setSubmissionResult(data.result);
        setIsCompleted(true);
        toast.success('Interview result saved.');
      } else {
        const errMsg = data.error || 'Failed to save interview evaluation';
        setSubmissionError(errMsg);
        toast.error(errMsg);
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Network error submitting interview';
      setSubmissionError(errMsg);
      toast.error(errMsg);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };
  submitInterviewRef.current = () => {
    if (processingLockRef.current || isFinalizingTurnRef.current) {
      submitAfterProcessingRef.current = true;
      return;
    }
    void handleSubmitInterview();
  };

  const formatTimer = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070614]">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-violet-500 border-t-transparent" />
      </div>
    );
  }

  if (error || !interview) {
    return (
      <div className="min-h-screen bg-[#070614] flex items-center justify-center p-4">
        <div className="max-w-md w-full p-8 glass-panel rounded-3xl border-rose-500/35 text-center">
          <AlertCircle className="h-12 w-12 text-rose-400 mx-auto mb-3" />
          <h2 className="text-xl font-bold text-white">Interview Unavailable</h2>
          <p className="mt-2 text-sm text-slate-300 leading-relaxed">{error || 'This interview does not exist.'}</p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={() => router.push('/')}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-violet-400/30 bg-white/5 hover:bg-white/10 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
            >
              Back to Home
            </button>
            <button
              onClick={() => router.push('/interview/practice')}
              className="w-full sm:w-auto px-4 py-2 rounded-xl btn-violet-glow text-white text-xs font-semibold cursor-pointer"
            >
              Practice Interview
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Pre-interview check screen (or Resume prompt if candidate refreshed mid-interview)
  if (!sessionStarted) {
    return (
      <VoiceInterviewShell>
      <main className="voice-setup-content">
        {resumableSession && (
          <div className="voice-notice flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                Interview Session Saved
              </div>
              <p className="text-xs text-slate-700">
                Welcome back, <strong>{resumableSession.fullname}</strong>. Continue from:{' '}
                <span className="text-emerald-800">{resumableSession.questionTitle || activeQuestionTitle}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                unlockPersistentInterviewAudio();
                startInterview(resumableSession, true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              Resume Interview
            </button>
          </div>
        )}
        {connectionError && (
          <div className="voice-notice flex items-start gap-2.5 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{connectionError}</span>
          </div>
        )}
        <PreInterviewChecklist
          jobPosition={interview.jobPosition}
          duration={interview.duration}
          onReady={(candidateInfo, stream) => startInterview(candidateInfo, false, stream)}
        />
      </main>
      </VoiceInterviewShell>
    );
  }

  if (isCompleted && submissionResult) {
    return <InterviewCompletion result={submissionResult} candidateName={candidate?.fullname} jobPosition={interview.jobPosition} inline />;
  }

  const latestCandidateTurn = [...messages].reverse().find(message => message.speaker === 'candidate');
  const currentAnswer = liveCandidateSpeech || latestCandidateTurn?.content;
  const hasInterviewerTurn = messages.some(message => message.speaker === 'ai');
  const currentQuestion = spokenQuestion || (
    conversationState !== 'INITIALIZING' && (!nativeVapiRef.current || hasInterviewerTurn)
      ? activeQuestionTitle
      : null
  );
  const robotVisualState: 'speaking' | 'listening' | 'processing' | 'idle' =
    conversationState === 'AI_SPEAKING'
      ? awaitingPlayback ? 'processing' : 'speaking'
      : conversationState === 'LISTENING'
      ? 'listening'
      : conversationState === 'TRANSCRIBING' ||
        conversationState === 'VALIDATING_ANSWER' ||
        conversationState === 'EVALUATING_ANSWER' ||
        conversationState === 'PREPARING_NEXT_QUESTION' ||
        conversationState === 'RECONNECTING'
      ? 'processing'
      : 'idle';

  const statusSubtitle = conversationState === 'INTERVIEW_COMPLETED'
    ? isSubmitting ? 'Ending interview...' : 'Interview complete'
    : conversationState === 'RECONNECTING' ? 'Reconnecting...'
    : conversationState === 'INITIALIZING' ? 'Connecting...'
    : conversationState === 'ERROR' || !isVoiceConnected ? 'Disconnected'
    : audioBlockedText ? 'Connected • Playback blocked'
    : conversationState === 'CODING_ROUND_ACTIVE' ? 'Connected • Coding workspace active'
    : conversationState === 'AI_SPEAKING'
    ? awaitingPlayback ? 'Connected • Preparing to speak...' : 'Connected • Interviewer speaking...'
    : conversationState === 'LISTENING'
    ? isMuted ? 'Connected • Microphone muted'
      : isCandidateSpeaking ? 'Connected • Candidate speaking...'
      : micStatus === 'connected' ? 'Connected • Listening...' : 'Connected • Waiting for microphone...'
    : 'Connected • Processing answer...';
  const audioConnectionNotice = connectionError ||
    (voiceInputWarning && isVoiceConnected && !isMuted && conversationState === 'LISTENING'
      ? 'Your microphone detects sound, but the interviewer has not received it. Retry Audio, then repeat your answer.'
      : null);

  return (
    <VoiceInterviewShell live candidateName={candidate?.fullname}>
        <main className="voice-live-content">
          <VoiceTimer>Time: {formatTimer(elapsedSeconds)} / {formatTimer(interviewDurationSeconds)}</VoiceTimer>
          {/* Audio autoplay recovery banner if browser blocked audio output */}
          {audioBlockedText && (
            <div className="voice-notice flex items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-amber-400 shrink-0" />
                <span>Browser blocked automatic audio playback. Click to hear the interviewer response.</span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const textToSpeak = audioBlockedText;
                  unlockPersistentInterviewAudio();
                  await unlockBrowserAudio();
                  const playedVapi = vapiVoiceManager.isSessionActive()
                    ? await vapiVoiceManager.retryAudioPlayback()
                    : false;
                  if (playedVapi) {
                    setAudioBlockedText(null);
                    if (pendingPlaybackCompleteRef.current) {
                      const cb = pendingPlaybackCompleteRef.current;
                      setTimeout(
                        () => cb(),
                        estimateAiSpeechPlaybackMs(textToSpeak || '', INDIAN_ENGLISH_SPEECH_RATE)
                      );
                    }
                    return;
                  }
                  if (vapiVoiceManager.isSessionActive()) {
                    // Never mix voice providers inside an active Vapi session.
                    toast.error(
                      'Unable to resume interviewer audio. Check your output device and click Retry Audio.'
                    );
                    return;
                  }
                  setAudioBlockedText(null);
                  const cb = pendingPlaybackCompleteRef.current || (() => {
                    isAiSpeakingRef.current = false;
                    resumeCandidateListening();
                  });
                  speakText(textToSpeak, cb, aiPlaybackGenerationRef.current);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer shrink-0"
              >
                Play Interviewer Audio
              </button>
            </div>
          )}

          {/* Connection / microphone error warning with explicit recovery controls */}
          {audioConnectionNotice && (
            <div className="voice-notice flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
                <span role="status">{audioConnectionNotice}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRetryVoiceConnection}
                  disabled={isRetrying}
                  className="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold cursor-pointer"
                >
                  {isRetrying ? 'Reconnecting...' : 'Retry Audio'}
                </button>
              </div>
            </div>
          )}

          {transcriptionError && (
            <div className="voice-notice flex items-center gap-2 text-xs text-amber-950" role="alert">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" />
              <span>{transcriptionError}</span>
            </div>
          )}

          {/* Top DSA Assessment Notification Banner */}
          {interview?.coding_enabled && activeCodingSession && isCodingPausedStage(unifiedStage) && (
            <div
              data-testid="dsa-notification-banner"
              className="voice-notice flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-emerald-100 shrink-0">
                  <Code2 className="h-5 w-5 text-emerald-800" />
                </div>
                <div>
                  <div className="text-sm font-extrabold">DSA Coding Assessment Ready</div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {activeCodingSession.questionCount} Problem{activeCodingSession.questionCount === 1 ? '' : 's'} • {activeCodingSession.difficulty}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <a
                  href={buildCodingWorkspaceHref(activeCodingSession.codingUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-emerald-800 text-xs font-bold"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Coding Workspace</span>
                </a>
                <button
                  type="button"
                  onClick={() => setShowInlineCodingWorkspace((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-100 hover:bg-emerald-200 text-emerald-950 text-xs font-semibold cursor-pointer"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>{showInlineCodingWorkspace ? 'Hide Editor' : 'Solve Inline'}</span>
                </button>
              </div>
            </div>
          )}

          <VoiceStage
            avatarState={robotVisualState}
            status={statusSubtitle}
            connected={isVoiceConnected && conversationState !== 'ERROR' && conversationState !== 'INTERVIEW_COMPLETED'}
            connectionPending={conversationState === 'INITIALIZING' || conversationState === 'RECONNECTING'}
            callEnded={conversationState === 'INTERVIEW_COMPLETED'}
            micOn={micStatus === 'connected' && !isMuted}
            micAvailable={micStatus === 'connected'}
            micDisabled={isRetrying || isSubmitting || conversationState === 'INTERVIEW_COMPLETED'}
            audioActivity={isVoiceConnected && robotVisualState === 'speaking' ? 'interviewer'
              : isVoiceConnected && robotVisualState === 'listening' && isCandidateSpeaking && !isMuted ? 'candidate' : 'idle'}
            question={currentQuestion}
            answer={currentAnswer}
            onMicrophoneClick={micStatus === 'connected' && isVoiceConnected && conversationState !== 'ERROR'
              ? toggleMute : handleRetryVoiceConnection}
          />
          <VoiceActions entries={messages} partialAnswer={liveCandidateSpeech}
            ending={isSubmitting} error={Boolean(submissionError)} onEnd={handleSubmitInterview} />

          {/* Embedded Live Coding Workspace Section */}
          {interview?.coding_enabled && showInlineCodingWorkspace && (
            <div className="mt-2">
              <CodingWorkspace
                interviewId={interviewId}
                sessionId={activeCodingSession?.sessionId}
                sessionToken={activeCodingToken || undefined}
                candidateEmail={candidate?.email}
                candidateName={candidate?.fullname}
                embedded
                onRoundCompleted={handleCodingRoundCompleted}
                onReturnToVoice={() => setShowInlineCodingWorkspace(false)}
              />
            </div>
          )}
        </main>
    </VoiceInterviewShell>
  );
}
