import { describe, it, expect } from 'vitest';
import {
  classifyConversationalRequest,
  stripCompletionPhrase,
  isRepeatRequest,
  validateCandidateAnswer,
} from '../services/answerValidationService';

describe('Natural voice turn-taking conversational commands', () => {
  it('recognizes a spoken request to repeat the question', () => {
    expect(classifyConversationalRequest('Please repeat the question.')).toBe('repeat');
    expect(classifyConversationalRequest('Pardon, what was the question?')).toBe('repeat');
    expect(isRepeatRequest('Could you repeat the question?')).toBe(true);
  });

  it('recognizes a spoken request to explain or rephrase the question', () => {
    expect(classifyConversationalRequest('Could you explain that again?')).toBe('explain');
    expect(classifyConversationalRequest('I did not understand the question.')).toBe('explain');
    expect(classifyConversationalRequest('Can you rephrase the question?')).toBe('explain');
  });

  it('recognizes requests to hold or thinking pauses without advancing the interview', () => {
    expect(classifyConversationalRequest('Can you give me a moment?')).toBe('thinking');
    expect(classifyConversationalRequest('I am still thinking.')).toBe('thinking');
    expect(classifyConversationalRequest('Please wait a second.')).toBe('thinking');
  });

  it('recognizes an explicit answer-completion command', () => {
    expect(classifyConversationalRequest('I have completed my answer.')).toBe('completed');
    expect(classifyConversationalRequest("That's my answer.")).toBe('completed');
    expect(classifyConversationalRequest('I am done.')).toBe('completed');
  });

  it('does not misclassify a substantive technical answer as a conversational command', () => {
    expect(
      classifyConversationalRequest(
        'I would use parameterized queries and prepared statements to prevent SQL injection.'
      )
    ).toBeNull();
  });

  it('strips a trailing completion command while preserving the real answer', () => {
    expect(
      stripCompletionPhrase(
        'I would use parameterized queries to prevent SQL injection. I have completed my answer.'
      )
    ).toBe('I would use parameterized queries to prevent SQL injection.');
    expect(stripCompletionPhrase('I have completed my answer.')).toBe('');
  });

  it('never advances on an off-topic answer even after repeated attempts', async () => {
    const result = await validateCandidateAnswer({
      candidateAnswer: 'I enjoy playing badminton on the weekends.',
      question: 'How do you prevent SQL injection attacks?',
      jobPosition: 'Security Engineer',
      isIntroduction: false,
      retryCount: 3,
    });

    expect(result.classification).toBe('IRRELEVANT');
    expect(result.should_advance).toBe(false);
    expect(result.retry_required).toBe(true);
    expect(result.next_action).toBe('REPEAT_QUESTION');
  });
});
