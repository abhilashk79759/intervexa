import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  translateCandidateSpeech,
  translateConversationTranscript,
  sanitizeInterimTranscript,
  hasKannadaContent,
  hasNonLatinScript,
} from '../services/translationService';

beforeAll(() => {
  if (!process.env.GEMINI_API_KEY) {
    const envPath = path.resolve(__dirname, '../.env.local');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      content.split('\n').forEach((line) => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const idx = trimmed.indexOf('=');
          const key = trimmed.substring(0, idx).trim();
          const val = trimmed.substring(idx + 1).trim();
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      });
    }
  }
});

describe('Live Interview Transcript Kannada-to-English Translation Tests', () => {
  it('detects Kannada script and phonetic Kannada keywords', () => {
    expect(hasKannadaContent('ನಾನು ಪೈಥಾನ್‌ನಲ್ಲಿ ಅನುಭವ ಹೊಂದಿದ್ದೇನೆ')).toBe(true);
    expect(hasKannadaContent('nanage React mathu SQL gothu')).toBe(true);
    expect(hasKannadaContent('I have experience in Python.')).toBe(false);
    expect(hasNonLatinScript('ನಾನು')).toBe(true);
    expect(hasNonLatinScript('English speech only')).toBe(false);
  });

  it('sanitizes interim transcript so Kannada script is never displayed on screen', () => {
    // Pure Kannada script
    const interim1 = sanitizeInterimTranscript('ನಾನು ಅನುಭವ');
    expect(interim1).not.toMatch(/[\u0C80-\u0CFF]/);
    expect(interim1).toBe('Transcribing speech...');

    // Mixed Kannada script + English technical term
    const interim2 = sanitizeInterimTranscript('ನಾನು Python ಮತ್ತು SQL ಕಲಿಯುತ್ತಿದ್ದೇನೆ');
    expect(interim2).not.toMatch(/[\u0C80-\u0CFF]/);
    expect(interim2).toContain('Python');
    expect(interim2).toContain('SQL');

    // Pure English interim
    const interim3 = sanitizeInterimTranscript('I have built microservices');
    expect(interim3).toBe('I have built microservices');
  });

  it('TEST 1: English speech → English transcript (preserved accurately)', async () => {
    const input = 'I have experience in Python.';
    const output = await translateCandidateSpeech(input, { jobPosition: 'Backend Developer' });

    expect(output).toBeDefined();
    expect(output.toLowerCase()).toContain('experience in python');
    expect(output).not.toMatch(/[\u0C80-\u0CFF]/);
  }, 10000);

  it('TEST 2: Kannada speech → English translated transcript', async () => {
    // "I have experience in Python." in Kannada
    const input = 'ನಾನು ಪೈಥಾನ್‌ನಲ್ಲಿ ಅನುಭವ ಹೊಂದಿದ್ದೇನೆ.';
    const output = await translateCandidateSpeech(input, { jobPosition: 'Software Engineer' });

    expect(output).toBeDefined();
    // Must be in English
    expect(output).not.toMatch(/[\u0C80-\u0CFF]/);
    expect(output.toLowerCase()).toContain('python');
    expect(output.toLowerCase()).toMatch(/experience|worked/);
  }, 35000);

  it('TEST 3: Kannada + English mixed speech → English transcript with technical terms preserved', async () => {
    // Mixed Kannada script + English technical terms: "I know React and SQL, and I have built full stack web applications."
    const input = 'ನನಗೆ React ಮತ್ತು SQL ಗೊತ್ತು. I have built full stack web applications using DBMS.';
    const output = await translateCandidateSpeech(input, { jobPosition: 'Full Stack Engineer' });

    expect(output).toBeDefined();
    // Must NOT contain Kannada script
    expect(output).not.toMatch(/[\u0C80-\u0CFF]/);
    // Must preserve technical terms
    expect(output).toContain('React');
    expect(output).toContain('SQL');
    expect(output).toMatch(/DBMS|database/i);
    expect(output.toLowerCase()).toContain('full stack');
  }, 35000);

  it('TEST 4: Romanized/phonetic Kannada speech → English transcript with technical terms preserved', async () => {
    // "nanage machine learning project madoke ishta, especially random forest mathu neural networks"
    const input = 'nanage machine learning project madoke ishta, especially random forest mathu neural networks';
    const output = await translateCandidateSpeech(input, { jobPosition: 'ML Engineer' });

    expect(output).toBeDefined();
    // Must NOT contain phonetic Kannada words
    expect(output.toLowerCase()).not.toContain('nanage');
    expect(output.toLowerCase()).not.toContain('madoke');
    expect(output.toLowerCase()).not.toContain('mathu');
    // Must preserve technical terms accurately
    expect(output.toLowerCase()).toContain('machine learning');
    expect(output.toLowerCase()).toContain('random forest');
    expect(output.toLowerCase()).toContain('neural networks');
  }, 35000);

  it('TEST 5 & 6: Translates full conversation transcript, keeps AI and Candidate separate, avoids duplicates', async () => {
    const fullTranscript = [
      'AI: Welcome! Could you tell me about your background?',
      'Candidate: ನಾನು ಪೈಥಾನ್‌ನಲ್ಲಿ ಅನುಭವ ಹೊಂದಿದ್ದೇನೆ.',
      'AI: What database technologies have you worked with?',
      'Candidate: ನನಗೆ SQL ಮತ್ತು DBMS ಗೊತ್ತು.',
    ].join('\n');

    const englishTranscript = await translateConversationTranscript(fullTranscript, {
      jobPosition: 'Data Engineer',
    });

    const lines = englishTranscript.split('\n');
    expect(lines.length).toBe(4);

    // AI lines preserved
    expect(lines[0]).toBe('AI: Welcome! Could you tell me about your background?');
    expect(lines[2]).toBe('AI: What database technologies have you worked with?');

    // Candidate lines translated to English
    expect(lines[1]).toMatch(/^Candidate:/);
    expect(lines[1]).not.toMatch(/[\u0C80-\u0CFF]/);
    expect(lines[1].toLowerCase()).toContain('python');

    expect(lines[3]).toMatch(/^Candidate:/);
    expect(lines[3]).not.toMatch(/[\u0C80-\u0CFF]/);
    expect(lines[3]).toContain('SQL');
    expect(lines[3]).toMatch(/DBMS|database/i);

    // No duplicate entries
    const uniqueLines = Array.from(new Set(lines));
    expect(uniqueLines.length).toBe(lines.length);
  }, 45000);
});
