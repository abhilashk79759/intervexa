import { describe, it, expect } from 'vitest';
import { evaluateInterviewTranscript } from '../services/openRouterService';

describe('Feedback Generation Unit Tests', () => {
  it('evaluates candidate transcript and produces structured scores and hiring recommendations', async () => {
    const transcript = `
AI: Welcome! Could you describe your experience with Next.js and Tailwind CSS?
Candidate: I have worked on three enterprise production platforms using Next.js 14 App Router, Server Components, and Tailwind CSS for utility-first styling. I also implemented end-to-end automated testing and CI/CD pipelines with GitHub Actions.
AI: How do you handle cache invalidation and revalidation in Next.js?
Candidate: We utilized on-demand ISR with revalidatePath and revalidateTag for dynamic catalog pages while maintaining edge caching.
`;

    const evaluation = await evaluateInterviewTranscript({
      jobPosition: 'Senior Frontend Engineer',
      jobDescription: 'Seeking expert in Next.js, React, Tailwind, and Web Performance.',
      transcript,
    });

    expect(evaluation).toBeDefined();
    expect(evaluation).toHaveProperty('scores');
    expect(evaluation).toHaveProperty('recommendations');
    expect(evaluation).toHaveProperty('decision');

    // Check individual score criteria
    const { scores } = evaluation;
    expect(typeof scores.technical).toBe('number');
    expect(scores.technical).toBeGreaterThanOrEqual(1);
    expect(scores.technical).toBeLessThanOrEqual(10);

    expect(typeof scores.communication).toBe('number');
    expect(typeof scores.problem_solving).toBe('number');
    expect(typeof scores.experience).toBe('number');
    expect(typeof scores.overall).toBe('number');

    // Check Machine Learning metrics
    expect(typeof scores.ml_similarity_score).toBe('number');
    expect(scores.ml_similarity_score).toBeGreaterThanOrEqual(0);
    expect(scores.ml_similarity_score).toBeLessThanOrEqual(100);

    if (scores.linguistic_metrics) {
      expect(typeof scores.linguistic_metrics.confidenceScore).toBe('number');
      expect(typeof scores.linguistic_metrics.fillerWordRatio).toBe('number');
      expect(typeof scores.linguistic_metrics.vocabularyRichness).toBe('number');
    }

    // Check decision validity
    expect(['selected', 'rejected', 're-evaluate']).toContain(evaluation.decision);

    // Check recommendations text
    expect(typeof evaluation.recommendations).toBe('string');
    expect(evaluation.recommendations.length).toBeGreaterThan(20);
  });
});
