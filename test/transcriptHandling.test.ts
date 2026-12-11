import { describe, it, expect } from 'vitest';
import { dbService } from '../services/dbService';
import { InterviewResult } from '../types/database';
import { VAPI_ENGLISH_TRANSCRIBER, formatEnglishTranscript } from '../services/vapiService';
import { v4 as uuidv4 } from 'uuid';

describe('Transcript Handling Unit Tests', () => {
  const dummyInterviewId = uuidv4();

  it('correctly aggregates multi-turn dialogue into a formatted transcript', () => {
    const turns = [
      { speaker: 'AI', text: 'Hello, please introduce yourself.' },
      { speaker: 'Candidate', text: 'Hi, I have 5 years of experience in distributed systems.' },
      { speaker: 'AI', text: 'What is your experience with Kubernetes?' },
      { speaker: 'Candidate', text: 'I managed multiple clusters and Helm charts in production.' },
    ];

    const aggregated = turns.map((t) => `${t.speaker}: ${t.text}`).join('\n');

    expect(aggregated).toContain('AI: Hello, please introduce yourself.');
    expect(aggregated).toContain('Candidate: Hi, I have 5 years');
    expect(aggregated.split('\n').length).toBe(4);
  });

  it('configures Vapi transcriber for English only with Deepgram Nova-3 and no multilingual auto-detection', () => {
    expect(VAPI_ENGLISH_TRANSCRIBER.provider).toBe('deepgram');
    expect(VAPI_ENGLISH_TRANSCRIBER.model).toBe('nova-3');
    expect(VAPI_ENGLISH_TRANSCRIBER.language).toBe('en-IN');
    expect(VAPI_ENGLISH_TRANSCRIBER.smartFormat).toBe(true);
    expect(VAPI_ENGLISH_TRANSCRIBER.numerals).toBe(true);
    expect(VAPI_ENGLISH_TRANSCRIBER.endpointing).toBe(300);

    // Ensure multilingual detection is explicitly NOT enabled
    expect(VAPI_ENGLISH_TRANSCRIBER.language).not.toBe('multi');
    expect((VAPI_ENGLISH_TRANSCRIBER as any).languages).toBeUndefined();
  });

  it('preserves English wording and removes any non-English/Telugu script artifacts', () => {
    const regularEnglish = 'I have built REST APIs with Node.js and Express for over 3 years.';
    expect(formatEnglishTranscript(regularEnglish)).toBe(regularEnglish);

    // Stray Telugu script (U+0C00-U+0C7F) attached to English speech
    const mixedSpeech = 'I have built REST APIs \u0C28\u0C47\u0C28\u0C41 with Node.js';
    const cleaned = formatEnglishTranscript(mixedSpeech);
    expect(cleaned).toBe('I have built REST APIs  with Node.js');
    expect(cleaned).not.toMatch(/[\u0C00-\u0C7F]/);
  });

  it('persists and retrieves full interview transcript with candidate result', async () => {
    const fullTranscript =
      'AI: Can you describe your background?\nCandidate: I am a full-stack developer experienced with React, Node, and Postgres.';

    const resultRecord: InterviewResult = {
      interview_id: dummyInterviewId,
      fullname: 'Jordan Reed',
      email: 'jordan.reed@example.com',
      conversation_transcript: fullTranscript,
      scores: {
        technical: 8,
        communication: 9,
        problem_solving: 8,
        experience: 8,
        overall: 8,
      },
      recommendations: 'Strong communication and domain clarity.',
      decision: 'selected',
    };

    const saved = await dbService.submitInterviewResult(resultRecord);
    expect(saved).toBeDefined();
    expect(saved.conversation_transcript).toBe(fullTranscript);
    expect(saved.fullname).toBe('Jordan Reed');

    // Query back by candidate email
    const candidateResults = await dbService.getResultsByCandidateEmail('jordan.reed@example.com');
    expect(candidateResults.length).toBeGreaterThanOrEqual(1);
    expect(candidateResults[0].conversation_transcript).toContain('Candidate: I am a full-stack developer');
  });
});
