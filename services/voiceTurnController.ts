/**
 * Deterministic voice conversation turn-taking, endpointing, and buffering helpers.
 * Keeps speech endpointing adaptive (never relying on 0.5s pauses alone),
 * preserves full multi-pause answers, filters brief noise/fillers, and prevents overlapping AI playback.
 */

export const ENDPOINTING_CONFIG = {
  /** Base continuous silence threshold before ending candidate turn (within 1.5s - 2.0s window). */
  baseSilenceThresholdMs: 1850,
  /** Extended silence window when transcript ends mid-thought or with incomplete punctuation/clauses. */
  incompleteThoughtSilenceMs: 2650,
  /** Minimum meaningful speech duration required to treat microphone energy as real speech. */
  minSpeechDurationMs: 450,
  /** Normalized hardware VAD onset threshold (above ambient mic hiss). */
  vadSpeechThreshold: 0.06,
  /** Normalized hardware VAD quiet threshold with hysteresis. */
  vadSilenceThreshold: 0.045,
  /** Consecutive active VAD frames before opening candidate turn. */
  minVadSpeechFrames: 3,
  /** Settle delay after end-of-turn detection so delayed streaming chunks are preserved. */
  tailSettleMs: 350,
  /** Gentle silence prompt threshold when candidate stays silent before answering a question. */
  longPausePromptMs: 18000,
  /** Gentle spoken prompt used only on extended silence without advancing the interview. */
  gentleSilencePrompt: "Take your time. You can continue when you're ready.",
} as const;

const FILLER_OR_NOISE_PATTERNS = new Set([
  'um',
  'umm',
  'ummm',
  'uh',
  'uhh',
  'er',
  'err',
  'ah',
  'ahh',
  'hm',
  'hmm',
  'hmmm',
  'mm',
  'mmm',
  'mhm',
  'uh huh',
  'uh-huh',
  'mm hmm',
  'mm-hmm',
  'ok',
  'okay',
  'k',
  'yeah',
  'yea',
  'yes',
  'right',
  'alright',
  'sure',
  'oh',
  'like',
  'actually',
  'so',
  'well',
]);

const NOISE_BRACKET_REGEX = /^\[(?:inaudible|noise|silence|music|breath|cough|static|crosstalk|unintelligible)\]$/i;

const INCOMPLETE_TRAILING_WORDS = new Set([
  'and',
  'or',
  'but',
  'because',
  'since',
  'so',
  'then',
  'that',
  'which',
  'who',
  'where',
  'when',
  'while',
  'although',
  'though',
  'if',
  'with',
  'without',
  'for',
  'to',
  'of',
  'in',
  'on',
  'at',
  'from',
  'by',
  'about',
  'like',
  'such',
  'as',
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'will',
  'would',
  'can',
  'could',
  'should',
  'have',
  'has',
  'had',
  'using',
  'basically',
  'mainly',
  'actually',
  'um',
  'umm',
  'uh',
  'hmm',
]);

/**
 * Returns true if the transcript is solely microphone noise, a hesitation sound,
 * or a brief filler/backchannel like "hmm", "umm", or "okay" (not a completed answer).
 */
export function isFillerOrNoiseOnlyTranscript(text: string): boolean {
  if (!text || typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (NOISE_BRACKET_REGEX.test(trimmed)) return true;

  // Strip noise brackets and punctuation for token inspection
  const cleaned = trimmed
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-zA-Z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!cleaned || cleaned.length < 2) return true;
  if (FILLER_OR_NOISE_PATTERNS.has(cleaned)) return true;

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;

  // Multi-word filler sequences such as "um okay", "hmm okay", "yeah ok"
  if (words.every((w) => FILLER_OR_NOISE_PATTERNS.has(w))) {
    return true;
  }

  return false;
}

/**
 * Detects whether a transcript appears incomplete (mid-sentence hesitation or trailing connector),
 * indicating the candidate may pause 1.5-2+ seconds to gather their thought rather than finishing.
 */
export function looksLikeIncompleteUtterance(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  // Explicit incomplete punctuation / ellipsis / dangling comma or dash
  if (/(\.\.\.|[,;:\-—])$/.test(trimmed)) {
    return true;
  }

  const normalized = trimmed.replace(/[.!?]+$/, '').trim();
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;

  const lastWord = words[words.length - 1].toLowerCase().replace(/[^a-z']/g, '');
  if (INCOMPLETE_TRAILING_WORDS.has(lastWord)) {
    return true;
  }

  // Very short phrase (< 3 words) without terminal punctuation unless it is an explicit intent phrase
  const hasTerminalPunctuation = /[.!?]$/.test(trimmed);
  const lower = trimmed.toLowerCase();
  const isExplicitIntent =
    lower.includes("don't know") ||
    lower.includes('do not know') ||
    lower.includes('repeat') ||
    lower.includes('skip');

  if (!hasTerminalPunctuation && words.length < 3 && !isExplicitIntent) {
    return true;
  }

  return false;
}

/**
 * Computes how long continuous silence must last before finalizing a candidate turn.
 * Short pauses (< 1.5s) are never treated as completion; mid-thought pauses wait longer (2.65s).
 */
export function computeAdaptiveSilenceTimeoutMs(params: {
  transcript: string;
  hasPendingInterim?: boolean;
  config?: Partial<typeof ENDPOINTING_CONFIG>;
}): number {
  const cfg = { ...ENDPOINTING_CONFIG, ...(params.config || {}) };
  const text = (params.transcript || '').trim();

  if (params.hasPendingInterim || looksLikeIncompleteUtterance(text)) {
    return cfg.incompleteThoughtSilenceMs;
  }

  return cfg.baseSilenceThresholdMs;
}

/**
 * Merges incoming final or interim speech chunks without losing earlier words
 * across thinking pauses, handling both delta chunks (Deepgram/Vapi) and cumulative chunks (Web Speech).
 */
export function mergeCandidateTranscriptChunk(
  existingBuffer: string,
  incomingChunk: string,
  mode: 'delta' | 'cumulative' = 'delta'
): string {
  const existing = (existingBuffer || '').replace(/\s+/g, ' ').trim();
  const incoming = (incomingChunk || '').replace(/\s+/g, ' ').trim();

  if (!incoming) return existing;
  if (!existing) return incoming;

  const existingLower = existing.toLowerCase();
  const incomingLower = incoming.toLowerCase();

  if (existingLower === incomingLower) {
    return incoming.length >= existing.length ? incoming : existing;
  }

  if (mode === 'cumulative') {
    if (incomingLower.startsWith(existingLower)) {
      return incoming;
    }
    if (existingLower.startsWith(incomingLower)) {
      return existing;
    }
  }

  // Exact suffix match (e.g., identical delta re-emitted after pause)
  if (existingLower.endsWith(incomingLower)) {
    return existing;
  }

  // Word-level suffix/prefix overlap deduplication (handles STT sliding window overlap)
  const existingWords = existing.split(/\s+/);
  const incomingWords = incoming.split(/\s+/);
  const maxOverlap = Math.min(8, existingWords.length, incomingWords.length);

  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    const tail = existingWords
      .slice(existingWords.length - overlap)
      .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .join(' ');
    const head = incomingWords
      .slice(0, overlap)
      .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .join(' ');
    if (tail && tail === head) {
      const merged = [...existingWords, ...incomingWords.slice(overlap)].join(' ').trim();
      return merged;
    }
  }

  return `${existing} ${incoming}`.trim();
}

export interface TurnReadinessEvaluation {
  ready: boolean;
  isFillerOnly: boolean;
  reason:
    | 'ready'
    | 'empty_transcript'
    | 'filler_or_noise_only'
    | 'insufficient_speech_duration'
    | 'silence_below_threshold'
    | 'stream_recently_active';
  requiredSilenceMs: number;
}

/**
 * Evaluates whether the candidate's turn has genuinely ended based on:
 * - Combined transcript substance (filtering filler/noise-only speech)
 * - Minimum speech activity duration / multi-word substance
 * - Adaptive silence duration threshold (>= 1.85s or >= 2.65s mid-thought)
 * - Streaming activity recency (handles delayed network chunks)
 */
export function evaluateCandidateTurnReadiness(params: {
  transcript: string;
  silenceDurationMs: number;
  speechDurationMs: number;
  msSinceLastTranscriptEvent?: number;
  hasPendingInterim?: boolean;
  bypassTimingForManualSubmit?: boolean;
}): TurnReadinessEvaluation {
  const clean = (params.transcript || '').trim();
  const requiredSilenceMs = computeAdaptiveSilenceTimeoutMs({
    transcript: clean,
    hasPendingInterim: params.hasPendingInterim,
  });

  if (!clean) {
    return {
      ready: false,
      isFillerOnly: false,
      reason: 'empty_transcript',
      requiredSilenceMs,
    };
  }

  if (isFillerOrNoiseOnlyTranscript(clean)) {
    return {
      ready: false,
      isFillerOnly: true,
      reason: 'filler_or_noise_only',
      requiredSilenceMs,
    };
  }

  if (params.bypassTimingForManualSubmit) {
    return {
      ready: true,
      isFillerOnly: false,
      reason: 'ready',
      requiredSilenceMs,
    };
  }

  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const hasAdequateSpeech =
    params.speechDurationMs >= ENDPOINTING_CONFIG.minSpeechDurationMs || wordCount >= 2;

  if (!hasAdequateSpeech) {
    return {
      ready: false,
      isFillerOnly: false,
      reason: 'insufficient_speech_duration',
      requiredSilenceMs,
    };
  }

  if (
    typeof params.msSinceLastTranscriptEvent === 'number' &&
    params.msSinceLastTranscriptEvent < 600
  ) {
    return {
      ready: false,
      isFillerOnly: false,
      reason: 'stream_recently_active',
      requiredSilenceMs,
    };
  }

  if (params.silenceDurationMs < requiredSilenceMs) {
    return {
      ready: false,
      isFillerOnly: false,
      reason: 'silence_below_threshold',
      requiredSilenceMs,
    };
  }

  return {
    ready: true,
    isFillerOnly: false,
    reason: 'ready',
    requiredSilenceMs,
  };
}

/**
 * Estimates realistic upper-bound playback duration for an AI question or response
 * so long questions and moderate speech rates (~0.95x) are not cut off prematurely.
 */
export function estimateAiSpeechPlaybackMs(text: string, speed = 0.95): number {
  const words = (text || '').trim().split(/\s+/).filter(Boolean).length;
  const effectiveSpeed = Math.max(0.7, Math.min(1.5, speed || 0.95));
  const perWordMs = Math.round(520 / effectiveSpeed);
  const pauseCount = ((text || '').match(/[,;:.!?]/g) || []).length;
  return Math.max(5000, words * perWordMs + pauseCount * 180 + 3500);
}
