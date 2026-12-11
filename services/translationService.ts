/**
 * Candidate Speech Translation Service
 * 
 * Ensures all candidate transcripts are displayed, stored, and evaluated strictly in ENGLISH.
 * - English speech → Preserved accurately.
 * - Kannada speech (Kannada script or romanized/phonetic Kannada) → Translated into natural, professional English.
 * - Mixed Kannada + English speech → Translated into natural English while strictly preserving technical terms (Python, SQL, React, DBMS, Node.js, etc.).
 * - Prevents Kannada script or phonetic Kannada from appearing in the live transcript.
 * - Seamlessly falls back to OpenRouter (gpt-4o-mini) or rule-based sanitizer if needed.
 */

import { GoogleGenAI } from '@google/genai';
import axios from 'axios';

// Kannada Unicode block: U+0C80 - U+0CFF
export const KANNADA_SCRIPT_REGEX = /[\u0C80-\u0CFF]/;
// Broader non-Latin Indian script regex (Kannada, Telugu, Devanagari, Tamil, Malayalam)
export const NON_LATIN_SCRIPT_REGEX = /[\u0C80-\u0CFF\u0C00-\u0C7F\u0900-\u097F\u0B80-\u0BFF\u0D00-\u0D7F]/;
export const NON_LATIN_GLOBAL_REGEX = /[\u0C80-\u0CFF\u0C00-\u0C7F\u0900-\u097F\u0B80-\u0BFF\u0D00-\u0D7F]+/g;

// Common phonetic/romanized Kannada words used in technical interviews
export const PHONETIC_KANNADA_REGEX = /\b(nanu|naanu|nanage|nanna|nimage|nimma|namge|avaru|ivaru|idu|adu|yenu|enu|hege|heydre|yake|yaake|beku|beda|ide|illa|agalla|aagalla|madoke|maadoke|madi|maadi|madidini|madiddini|gothu|gotthu|kelsa|kelasa|thumba|tumba|ondhu|ondu|eradhu|eradu|mathu|mattu|jothe|matte|kooda|haage|anthare|andre|anthini|helthini|kannada)\b/i;

const getGeminiApiKey = (): string => {
  if (process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY.trim();
  }
  try {
    if (typeof window === 'undefined') {
      const fs = require('fs');
      const path = require('path');
      const envPath = path.resolve(process.cwd(), '.env.local');
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8');
        for (const line of content.split('\n')) {
          if (line.startsWith('GEMINI_API_KEY=')) {
            const val = line.substring('GEMINI_API_KEY='.length).trim();
            if (val) {
              process.env.GEMINI_API_KEY = val;
              return val;
            }
          }
        }
      }
    }
  } catch {}
  return '';
};

const getPreferredGeminiModel = (): string => {
  if (process.env.GEMINI_MODEL) {
    return process.env.GEMINI_MODEL.trim();
  }
  return 'gemini-3.1-flash-lite-preview';
};

/**
 * Checks whether text contains Kannada characters or phonetic Kannada markers
 */
export function hasKannadaContent(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return KANNADA_SCRIPT_REGEX.test(text) || PHONETIC_KANNADA_REGEX.test(text);
}

/**
 * Checks whether text contains non-Latin scripts (e.g. Kannada, Telugu, Hindi, Tamil)
 */
export function hasNonLatinScript(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return NON_LATIN_SCRIPT_REGEX.test(text);
}

/**
 * Sanitizes interim candidate speech for live visual subtitles so Kannada/non-Latin
 * script is NEVER displayed on the screen while the candidate is talking.
 */
export function sanitizeInterimTranscript(rawText: string): string {
  if (!rawText || typeof rawText !== 'string') return '';

  if (hasNonLatinScript(rawText)) {
    // Strip non-Latin script and keep any recognized Latin technical words (e.g. Python, SQL, React)
    const latinTokens = rawText.replace(NON_LATIN_GLOBAL_REGEX, ' ').replace(/\s+/g, ' ').trim();
    if (latinTokens) {
      return `(Translating: ${latinTokens}...)`;
    }
    return 'Transcribing speech...';
  }

  return rawText.trim();
}

/**
 * Translates candidate speech into clear, natural English using Gemini AI.
 * Falls back to OpenRouter if Gemini fails or is rate-limited.
 */
export async function translateCandidateSpeech(
  rawText: string,
  context?: { jobPosition?: string }
): Promise<string> {
  const cleanInput = (rawText || '').trim();
  if (!cleanInput) return '';

  // Fast-path: If the candidate speech is already in clean English (no Kannada script, no non-Latin, no phonetic Kannada)
  if (!hasKannadaContent(cleanInput) && !hasNonLatinScript(cleanInput)) {
    return cleanInput;
  }

  // Prompt engineered specifically for technical interview transcription
  const systemInstruction = `You are an expert real-time translator for technical engineering job interviews.
Convert the candidate's speech transcript into natural, accurate English.

CRITICAL RULES:
1. If the input is already in English, return the exact English text without unnecessary changes.
2. If the input is in Kannada (written in Kannada script or romanized/phonetic Kannada) or mixed Kannada + English (Kanglish), translate the meaning into natural, professional English.
3. Strictly preserve all technical terms, programming languages, databases, tools, libraries, protocols, and architectural concepts (such as Python, SQL, React, DBMS, Node.js, Next.js, Docker, AWS, Kafka, Kubernetes, Git, etc.).
4. Do NOT output any Kannada script or non-English characters.
5. Do NOT output phonetic/transliterated Kannada.
6. Do NOT invent, assume, or hallucinate facts that the candidate did not state.
7. Return ONLY the English text, with no explanations, no prefix, no quotes, and no conversational filler.`;

  const prompt = `Role context: ${context?.jobPosition || 'Software Engineer'}

Candidate speech to translate:
"${cleanInput}"

English text:`;

  // 1. Try Gemini AI
  const geminiKey = getGeminiApiKey();
  if (geminiKey) {
    const modelsToTry = [
      getPreferredGeminiModel(),
      'gemini-3.1-flash-lite-preview',
      'gemini-3-flash-preview',
      'gemini-1.5-flash',
    ];
    // Remove duplicates
    const uniqueModels = Array.from(new Set(modelsToTry));

    for (const model of uniqueModels) {
      try {
        const client = new GoogleGenAI({ apiKey: geminiKey });
        const res = await client.models.generateContent({
          model,
          contents: `${systemInstruction}\n\n${prompt}`,
          config: {
            temperature: 0.1,
          },
        });

        const translated = res.text?.trim();
        if (translated) {
          // Remove any stray quotes that LLM might wrap
          const unquoted = translated.replace(/^["']|["']$/g, '').trim();
          // Remove any accidental remaining non-Latin script
          const cleanEnglish = unquoted.replace(NON_LATIN_SCRIPT_REGEX, '').trim();
          if (cleanEnglish) {
            return cleanEnglish;
          }
        }
      } catch (err: any) {
        // Try next candidate model on error
        continue;
      }
    }
  }

  // 2. Try OpenRouter AI Fallback
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  if (openRouterKey && !openRouterKey.includes('your-openrouter')) {
    try {
      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
        },
        {
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 8000,
        }
      );

      const translated = response.data?.choices?.[0]?.message?.content?.trim();
      if (translated) {
        const unquoted = translated.replace(/^["']|["']$/g, '').trim();
        const cleanEnglish = unquoted.replace(NON_LATIN_SCRIPT_REGEX, '').trim();
        if (cleanEnglish) {
          return cleanEnglish;
        }
      }
    } catch (openRouterErr) {
      // Axios errors contain request headers and bodies (including the API key
      // and candidate transcript). Keep diagnostic output strictly metadata-only.
      const safeError = openRouterErr as { name?: unknown; code?: unknown };
      console.warn('OpenRouter translation fallback failed.', {
        errorName: typeof safeError?.name === 'string' ? safeError.name : 'TranslationRequestError',
        errorCode: typeof safeError?.code === 'string' ? safeError.code : 'unknown',
      });
    }
  }

  // 3. Fallback: Strip non-Latin scripts and return preserved Latin wording
  const fallback = cleanInput.replace(NON_LATIN_SCRIPT_REGEX, ' ').replace(/\s+/g, ' ').trim();
  return fallback || cleanInput;
}

/**
 * Translates an entire multi-turn interview conversation transcript,
 * ensuring all Candidate turns are in English while keeping AI interviewer turns separate and intact.
 */
export async function translateConversationTranscript(
  transcript: string,
  context?: { jobPosition?: string }
): Promise<string> {
  if (!transcript || typeof transcript !== 'string') return '';

  const lines = transcript.split('\n');
  const translatedLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('Candidate:')) {
      const candidateText = trimmed.replace(/^Candidate:\s*/i, '').trim();
      if (hasKannadaContent(candidateText) || hasNonLatinScript(candidateText)) {
        const english = await translateCandidateSpeech(candidateText, context);
        translatedLines.push(`Candidate: ${english}`);
      } else {
        // Already in English
        translatedLines.push(trimmed);
      }
    } else {
      // AI interviewer question or dialogue turn (preserved as is)
      translatedLines.push(trimmed);
    }
  }

  return translatedLines.join('\n');
}
