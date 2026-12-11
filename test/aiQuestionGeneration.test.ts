import { describe, it, expect } from 'vitest';
import { generateInterviewQuestions } from '../services/openRouterService';

describe('AI Question Generation Unit Tests', () => {
  it('generates role-specific questions for technical engineering roles', async () => {
    const questions = await generateInterviewQuestions({
      jobPosition: 'Senior React & Node Engineer',
      jobDescription: 'Build high-performance web applications with React, Next.js, and Node.js REST APIs.',
      duration: '15 mins',
      type: 'Technical',
    });

    expect(Array.isArray(questions)).toBe(true);
    expect(questions.length).toBeGreaterThanOrEqual(3);

    const first = questions[0];
    expect(first).toHaveProperty('question');
    expect(typeof first.question).toBe('string');
    expect(first.question.length).toBeGreaterThan(15);
    expect(first).toHaveProperty('expectedKeyPoints');
    expect(Array.isArray(first.expectedKeyPoints)).toBe(true);
  });

  it('generates behavioral & problem solving questions for leadership roles', async () => {
    const questions = await generateInterviewQuestions({
      jobPosition: 'Engineering Team Lead',
      jobDescription: 'Lead an engineering team, mentor juniors, and handle stakeholder alignment.',
      duration: '20 mins',
      type: 'Leadership',
    });

    expect(Array.isArray(questions)).toBe(true);
    expect(questions.length).toBeGreaterThanOrEqual(3);
    const hasLeadershipThemes = questions.some((q) =>
      q.question.toLowerCase().includes('lead') ||
      q.question.toLowerCase().includes('project') ||
      q.question.toLowerCase().includes('conflict') ||
      q.question.toLowerCase().includes('team')
    );
    expect(hasLeadershipThemes).toBe(true);
  });
});
