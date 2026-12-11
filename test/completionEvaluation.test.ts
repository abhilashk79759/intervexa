import { describe, expect, it } from 'vitest';
import { buildCompletionEvaluation, collectVoiceAnswers, describeCompletion, transcriptAnswerEvidence } from '../services/completionEvaluation';
import { confirmsInterviewReadiness, INTERVIEW_OPENING } from '../services/interviewOpening';

describe('final interview selection', () => {
  it.each(['Yes', 'I’m ready', 'Sure', 'Let’s begin', 'Yes, I am ready.', 'Yes. I'])('recognizes %s as readiness, without scoring it', acknowledgement => {
    expect(confirmsInterviewReadiness(acknowledgement)).toBe(true);
    const opening = `AI: ${INTERVIEW_OPENING}\nCandidate: ${acknowledgement}`;
    expect(transcriptAnswerEvidence(opening)).not.toBe('meaningful');
    const question = 'How do you test data quality?';
    const answer = 'I validate types and check for missing values.';
    expect(collectVoiceAnswers(`${opening}\nAI: ${question}\nCandidate: ${answer}`, [])).toEqual([{ question, answer }]);
  });

  it('excludes silence, unrelated replies, and a request to wait from answer evidence', () => {
    const opening = `AI: ${INTERVIEW_OPENING}`;
    expect(collectVoiceAnswers(opening, [])).toEqual([]);
    expect(confirmsInterviewReadiness('Yes, what is the salary?')).toBe(false);
    expect(confirmsInterviewReadiness('I am not ready')).toBe(false);
    expect(collectVoiceAnswers(`${opening}\nCandidate: What is the salary?\nAI: Are you ready to begin?\nCandidate: Give me a minute.`, [])).toEqual([]);
  });

  it('excludes a split opening when speech recognition misspells the brand', () => {
    const transcript = 'AI: Welcome to your interview at Inervexxa. I am your AI interviewer.\nAI: Are you ready to begin?\nCandidate: Yes.\nAI: How would you test a sort?\nAI: And which inputs would you use?\nCandidate: I would check empty and duplicate inputs.';
    expect(collectVoiceAnswers(transcript, [])).toEqual([
      { question: 'How would you test a sort And which inputs would you use?', answer: 'I would check empty and duplicate inputs.' },
    ]);
  });
  it.each([
    [90, 92, 'selected', 91], [70, 95, 'selected', 82.5], [95, 85, 'rejected', 90],
    [69, 95, 'rejected', 82], [95, 0, 'rejected', 47.5], [85.01, 85.01, 'selected', 85.01],
  ] as const)('evaluates coding %s and voice %s as %s', (coding, voice, status, overall) => {
    expect(buildCompletionEvaluation(coding, voice, 'complete')).toMatchObject({ finalStatus: status, overallScore: overall });
  });

  it.each(['pending', 'technical_error'] as const)('rejects an unscored %s interview without inventing a score', status => {
    const evaluation = buildCompletionEvaluation(90, null, status, 'technical_failure');
    expect(evaluation).toMatchObject({ finalStatus: 'rejected', overallScore: null, voiceScore: null, voiceStatus: 'technical_error' });
    expect(describeCompletion(evaluation)).toBe('REJECTED – Interview Not Completed (Technical Failure)');
  });

  it('distinguishes captured non-answers, technical errors and missing transcript evidence', () => {
    expect(transcriptAnswerEvidence('AI: Which model did you use?\nCandidate: I don’t know.')).toBe('no_meaningful_answer');
    expect(transcriptAnswerEvidence('AI: Which model did you use?\nCandidate: My microphone is not working.')).toBe('technical_error');
    expect(transcriptAnswerEvidence('AI: Which model did you use?')).toBe('unverified');
    expect(transcriptAnswerEvidence('AI: Which model did you use?\nCandidate: A decision tree trained on the transactions.')).toBe('meaningful');
  });

  it('keeps actual answer evidence after a temporary microphone problem', () => {
    const transcript = 'AI: Which model did you use?\nCandidate: My microphone is not working.\nCandidate: A decision tree trained on the transactions.\nAI: How did you evaluate it?';
    expect(transcriptAnswerEvidence(transcript)).toBe('meaningful');
    expect(collectVoiceAnswers(transcript, [])).toEqual([
      { question: 'Which model did you use?', answer: 'A decision tree trained on the transactions.' },
      { question: 'How did you evaluate it?', answer: '' },
    ]);
  });
});
