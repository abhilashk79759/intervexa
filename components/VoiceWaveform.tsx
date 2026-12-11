'use client';

import React from 'react';
import { Bot, Mic, MicOff, Clock, Sparkles, AlertCircle, Volume2 } from 'lucide-react';

export type VoiceInterviewState = 
  | 'INITIALIZING'
  | 'CONNECTING'
  | 'RECONNECTING'
  | 'CONNECTED'
  | 'AI_SPEAKING'
  | 'LISTENING'
  | 'AI_LISTENING'
  | 'CANDIDATE_SPEAKING'
  | 'END_OF_SPEECH_DETECTED'
  | 'FINALIZING_TRANSCRIPT'
  | 'TRANSCRIBING'
  | 'VALIDATING_ANSWER'
  | 'EVALUATING_ANSWER'
  | 'RETRYING_ANSWER'
  | 'PREPARING_NEXT_QUESTION'
  | 'PROCESSING'
  | 'PROCESSING_RESPONSE'
  | 'AI_RESPONDING'
  | 'ERROR'
  | 'ENDED'
  | 'COMPLETED'
  | 'INTERVIEW_COMPLETED'
  | 'IDLE';

export type MicStatus = 'idle' | 'requesting' | 'connected' | 'denied' | 'disconnected';

interface VoiceWaveformProps {
  voiceState?: VoiceInterviewState;
  micStatus?: MicStatus;
  audioLevel?: number; // 0.0 to 1.0 from Daily/Vapi live volume
  agentName?: string;
  isMuted?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  isRetrying?: boolean;
  // Backward compatibility
  isSpeaking?: boolean;
  isListening?: boolean;
}

export default function VoiceWaveform({
  voiceState: explicitVoiceState,
  micStatus,
  audioLevel = 0,
  agentName = 'AI Interviewer',
  isMuted = false,
  errorMessage = null,
  onRetry,
  isRetrying = false,
  isSpeaking = false,
  isListening = false,
}: VoiceWaveformProps) {
  // Resolve unified state with backward-compatible fallback
  const currentState: VoiceInterviewState = explicitVoiceState || (
    isSpeaking ? 'AI_SPEAKING' : isListening ? 'LISTENING' : 'IDLE'
  );

  const baseBars = [18, 35, 52, 70, 88, 62, 45, 75, 92, 58, 40, 78, 96, 65, 36, 22];

  // Calculate dynamic bar heights based on state and real-time audio level
  const getBarHeight = (baseHeight: number, index: number) => {
    switch (currentState) {
      case 'AI_SPEAKING':
      case 'AI_RESPONDING':
        // Lively wave driven by assistant speech
        const speechAmp = Math.max(0.4, audioLevel * 1.5);
        return Math.min(96, Math.max(12, baseHeight * speechAmp));

      case 'CANDIDATE_SPEAKING':
      case 'TRANSCRIBING':
      case 'END_OF_SPEECH_DETECTED':
      case 'FINALIZING_TRANSCRIPT':
        // Real-time microphone waveform directly reflecting candidate's voice volume
        const micAmp = Math.max(0.35, Math.min(1.0, audioLevel * 2.5));
        const variance = Math.sin((index / baseBars.length) * Math.PI) * 0.4 + 0.6;
        return Math.min(96, Math.max(14, baseHeight * micAmp * variance));

      case 'LISTENING':
      case 'AI_LISTENING':
      case 'CONNECTED':
        // Gentle ready pulse
        return Math.max(8, baseHeight * 0.22);

      case 'PROCESSING':
      case 'PROCESSING_RESPONSE':
        // Subtle rhythmic processing wave
        return Math.max(10, (Math.sin(index * 0.5) + 1.2) * 16);

      case 'INITIALIZING':
      case 'CONNECTING':
      case 'ERROR':
      case 'ENDED':
      case 'COMPLETED':
      case 'IDLE':
      default:
        return 6;
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-6 sm:p-8 bg-gradient-to-b from-slate-900 via-slate-900 to-indigo-950/80 rounded-3xl text-white shadow-2xl border border-slate-800">
      {/* Orb / Status Visualizer */}
      <div className="relative mb-6 flex items-center justify-center">
        {/* Outer Pulsating Halo */}
        <div
          className={`absolute h-40 w-40 rounded-full transition-all duration-500 ${
            currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING'
              ? 'bg-indigo-500/25 animate-ping'
              : currentState === 'CANDIDATE_SPEAKING' || currentState === 'TRANSCRIBING' || currentState === 'END_OF_SPEECH_DETECTED' || currentState === 'FINALIZING_TRANSCRIPT'
              ? 'bg-emerald-500/30 animate-pulse'
              : currentState === 'LISTENING' || currentState === 'AI_LISTENING' || currentState === 'CONNECTED'
              ? 'bg-emerald-500/15 animate-pulse'
              : currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE'
              ? 'bg-amber-500/20 animate-pulse'
              : currentState === 'ERROR'
              ? 'bg-red-500/25'
              : 'bg-slate-700/15'
          }`}
        />

        {/* Ambient Ring */}
        <div
          className={`relative flex h-28 w-28 items-center justify-center rounded-full border-2 transition-all duration-300 ${
            currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING'
              ? 'border-indigo-400 bg-indigo-600/30 shadow-lg shadow-indigo-500/40'
              : currentState === 'CANDIDATE_SPEAKING' || currentState === 'TRANSCRIBING' || currentState === 'END_OF_SPEECH_DETECTED' || currentState === 'FINALIZING_TRANSCRIPT'
              ? 'border-emerald-400 bg-emerald-600/35 shadow-lg shadow-emerald-500/40 scale-105'
              : currentState === 'LISTENING' || currentState === 'AI_LISTENING' || currentState === 'CONNECTED'
              ? 'border-emerald-500/70 bg-emerald-950/40 shadow-md shadow-emerald-900/30'
              : currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE'
              ? 'border-amber-400 bg-amber-600/30 shadow-lg shadow-amber-500/30'
              : currentState === 'ERROR'
              ? 'border-red-400 bg-red-600/30 shadow-lg shadow-red-500/30'
              : 'border-slate-700 bg-slate-800/80'
          }`}
        >
          {/* Central Status Icon */}
          <div className="text-center flex items-center justify-center">
            {isMuted ? (
              <MicOff className="h-10 w-10 text-red-400 animate-pulse" />
            ) : currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING' ? (
              <Bot className="h-10 w-10 text-indigo-300 animate-pulse" />
            ) : currentState === 'CANDIDATE_SPEAKING' ? (
              <Mic className="h-10 w-10 text-emerald-300 animate-bounce" />
            ) : currentState === 'TRANSCRIBING' || currentState === 'END_OF_SPEECH_DETECTED' || currentState === 'FINALIZING_TRANSCRIPT' ? (
              <Sparkles className="h-10 w-10 text-teal-300 animate-spin" />
            ) : currentState === 'LISTENING' || currentState === 'AI_LISTENING' || currentState === 'CONNECTED' ? (
              <Mic className="h-10 w-10 text-emerald-400 animate-pulse" />
            ) : currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE' ? (
              <Sparkles className="h-10 w-10 text-amber-300 animate-spin" />
            ) : currentState === 'ERROR' ? (
              <AlertCircle className="h-10 w-10 text-red-400" />
            ) : (
              <Clock className="h-10 w-10 text-slate-400" />
            )}
          </div>
        </div>
      </div>

      {/* Main Status Header & State Label */}
      <div className="text-center mb-6 space-y-1.5 w-full">
        <h4 className="text-xs font-bold tracking-wider uppercase text-slate-400">
          🤖 {agentName}
        </h4>

        {/* Primary State Display Badge */}
        <div className="flex flex-col items-center justify-center gap-1.5">
          {(currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Volume2 className="h-3.5 w-3.5 text-indigo-400" />
              🔊 AI is speaking...
            </span>
          )}

          {(currentState === 'LISTENING' || currentState === 'AI_LISTENING') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 animate-pulse">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
              🎙️ Listening to your answer...
            </span>
          )}

          {currentState === 'CONNECTED' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              🎙️ Connected (Waiting for AI to speak...)
            </span>
          )}

          {currentState === 'CANDIDATE_SPEAKING' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 shadow-md shadow-emerald-500/20 animate-pulse">
              <span className="h-2 w-2 rounded-full bg-emerald-300 animate-ping" />
              🎙️ You&apos;re speaking...
            </span>
          )}

          {currentState === 'END_OF_SPEECH_DETECTED' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-teal-500/20 text-teal-300 border border-teal-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-teal-400" />
              🎙️ End of speech detected...
            </span>
          )}

          {(currentState === 'TRANSCRIBING' || currentState === 'FINALIZING_TRANSCRIPT') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-teal-500/20 text-teal-300 border border-teal-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-teal-400" />
              ✍️ Transcribing your answer...
            </span>
          )}

          {currentState === 'VALIDATING_ANSWER' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              🔍 Validating answer relevance...
            </span>
          )}

          {currentState === 'EVALUATING_ANSWER' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              ⚖️ Evaluating technical accuracy...
            </span>
          )}

          {currentState === 'RETRYING_ANSWER' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-purple-400" />
              🔄 Clarifying question...
            </span>
          )}

          {currentState === 'PREPARING_NEXT_QUESTION' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              📝 Formulating next question...
            </span>
          )}

          {(currentState === 'COMPLETED' || currentState === 'INTERVIEW_COMPLETED') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              ✅ Interview Completed
            </span>
          )}

          {(currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              ⏳ Processing your answer...
            </span>
          )}

          {currentState === 'CONNECTING' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              Connecting to voice room...
            </span>
          )}

          {currentState === 'RECONNECTING' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              Reconnecting to voice room...
            </span>
          )}

          {currentState === 'INITIALIZING' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 animate-pulse">
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              Initializing microphone...
            </span>
          )}

          {currentState === 'ERROR' && (
            <div className="flex flex-col items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-red-500/20 text-red-300 border border-red-500/30">
                <AlertCircle className="h-3.5 w-3.5 text-red-400" />
                {micStatus === 'denied'
                  ? '🔴 Microphone Permission Denied'
                  : micStatus === 'disconnected'
                  ? '🔴 Microphone Disconnected'
                  : '🔴 Voice Connection Failed'}
              </span>
              {errorMessage && (
                <p className="text-[11px] text-red-400 font-mono text-center max-w-xs break-words">
                  {errorMessage}
                </p>
              )}
              {onRetry && (
                <button
                  onClick={onRetry}
                  disabled={isRetrying}
                  className="mt-2 px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-lg text-xs font-semibold shadow transition-all inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isRetrying ? (
                    <>
                      <div className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>Reconnecting Voice...</span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" />
                      <span>Retry Voice Connection</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {(currentState === 'ENDED' || currentState === 'COMPLETED') && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-300 border border-slate-700">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              Interview Completed
            </span>
          )}

          {currentState === 'IDLE' && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-slate-700">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              Standby
            </span>
          )}
        </div>

        {/* Subtitle / Guidance Prompt */}
        <p className="text-[11px] text-slate-400 font-medium">
          {currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING'
            ? 'Listen carefully to the question'
            : currentState === 'LISTENING' || currentState === 'AI_LISTENING'
            ? 'Speak your answer clearly into the microphone'
            : currentState === 'CONNECTED'
            ? 'Voice room connected. AI is preparing to speak.'
            : currentState === 'CANDIDATE_SPEAKING'
            ? 'Capturing audio and streaming transcription'
            : currentState === 'TRANSCRIBING' || currentState === 'FINALIZING_TRANSCRIPT' || currentState === 'END_OF_SPEECH_DETECTED'
            ? 'Finalizing your answer transcription'
            : currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE'
            ? 'Analyzing response and formulating next question'
            : currentState === 'ERROR'
            ? (micStatus === 'denied'
                ? 'Please allow microphone access in your browser address bar'
                : micStatus === 'disconnected'
                ? 'Please check your microphone connection and retry'
                : 'Audio connection failed - click retry to reconnect')
            : 'Audio session standby'}
        </p>

        {/* Microphone Status Indicator Badge */}
        <div className="pt-1 flex items-center justify-center gap-2 text-[10px] font-mono">
          {isMuted ? (
            <span className="text-red-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
              Microphone: MUTED
            </span>
          ) : micStatus === 'denied' ? (
            <span className="text-red-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
              🔴 Microphone: Permission Denied
            </span>
          ) : micStatus === 'disconnected' ? (
            <span className="text-red-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
              🔴 Microphone: Disconnected
            </span>
          ) : micStatus === 'requesting' ? (
            <span className="text-amber-400 font-bold flex items-center gap-1 animate-pulse">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              ⏳ Microphone: Requesting Permission...
            </span>
          ) : currentState === 'ERROR' ? (
            <span className="text-red-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
              {micStatus === 'connected' ? '🔴 Voice Offline (Mic Ready)' : '🔴 Voice: Connection Error'}
            </span>
          ) : micStatus === 'connected' ? (
            <span className="text-emerald-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              🎙️ Microphone: Connected
            </span>
          ) : currentState === 'CONNECTED' || currentState === 'AI_SPEAKING' || currentState === 'LISTENING' || currentState === 'AI_LISTENING' || currentState === 'CANDIDATE_SPEAKING' ? (
            <span className="text-emerald-400 font-bold flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
              🎙️ Microphone: Connected
            </span>
          ) : (
            <span className="text-slate-500 flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
              Microphone: Standby
            </span>
          )}
        </div>
      </div>

      {/* Dynamic Animated Waveform Bars */}
      <div className="flex items-center justify-center gap-1.5 h-20 w-full max-w-sm px-2">
        {baseBars.map((baseHeight, i) => {
          const currentHeight = getBarHeight(baseHeight, i);
          return (
            <div
              key={i}
              className={`w-1.5 rounded-full transition-all duration-100 ${
                currentState === 'AI_SPEAKING' || currentState === 'AI_RESPONDING'
                  ? 'bg-gradient-to-t from-indigo-600 via-indigo-400 to-cyan-300'
                  : currentState === 'CANDIDATE_SPEAKING' || currentState === 'TRANSCRIBING' || currentState === 'END_OF_SPEECH_DETECTED' || currentState === 'FINALIZING_TRANSCRIPT'
                  ? 'bg-gradient-to-t from-emerald-600 via-emerald-400 to-teal-200'
                  : currentState === 'AI_LISTENING' || currentState === 'LISTENING'
                  ? 'bg-gradient-to-t from-emerald-800 to-emerald-500/60'
                  : currentState === 'PROCESSING' || currentState === 'PROCESSING_RESPONSE'
                  ? 'bg-gradient-to-t from-amber-600 to-amber-400'
                  : currentState === 'ERROR'
                  ? 'bg-red-500'
                  : 'bg-slate-800'
              }`}
              style={{
                height: `${currentHeight}px`,
                animationDelay: `${i * 45}ms`,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
