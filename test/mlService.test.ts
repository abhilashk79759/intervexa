import { describe, it, expect } from 'vitest';
import {
  tokenizeText,
  extractKeywordsTFIDF,
  extractTechnicalSkills,
  calculateCosineSimilarity,
  vectorizeText,
  analyzeLinguisticMetrics,
  evaluateCandidateWithML,
} from '../services/mlService';

describe('ML Service Mathematical & NLP Unit Tests', () => {
  describe('1. NLP Tokenization & Preprocessing', () => {
    it('normalizes, strips punctuation, and removes standard stopwords', () => {
      const input = 'The quick brown fox is architecting a distributed Kubernetes cluster, with PostgreSQL!';
      const tokens = tokenizeText(input);

      // Stopwords like 'the', 'is', 'a', 'with' should be filtered out
      expect(tokens).not.toContain('the');
      expect(tokens).not.toContain('is');
      expect(tokens).not.toContain('a');
      expect(tokens).not.toContain('with');

      // Key domain terms should remain
      expect(tokens).toContain('architecting');
      expect(tokens).toContain('distributed');
      expect(tokens).toContain('kubernetes');
      expect(tokens).toContain('cluster');
      expect(tokens).toContain('postgresql');
    });

    it('returns an empty array for empty or whitespace-only strings', () => {
      expect(tokenizeText('')).toEqual([]);
      expect(tokenizeText('   \n\t  ')).toEqual([]);
    });
  });

  describe('2. TF-IDF Keyword Extraction', () => {
    it('computes TF-IDF weights and extracts top N technical terms', () => {
      const text = `
        We are building a scalable real-time machine learning inference pipeline.
        Machine learning models are trained with PyTorch and deployed on Docker containers in Kubernetes.
        The machine learning system utilizes PostgreSQL and Redis for low-latency state management.
      `;

      const keywords = extractKeywordsTFIDF(text, 5);

      expect(keywords.length).toBeLessThanOrEqual(5);
      expect(keywords.length).toBeGreaterThan(0);

      // 'machine' and 'learning' occur frequently with high domain importance
      const extractedWords = keywords.map((k) => k.word);
      expect(extractedWords).toContain('learning');
      expect(extractedWords).toContain('machine');

      // Each keyword has non-zero positive weight and frequency
      keywords.forEach((k) => {
        expect(k.weight).toBeGreaterThan(0);
        expect(k.frequency).toBeGreaterThanOrEqual(1);
      });
    });

    it('handles empty text gracefully without throwing errors', () => {
      const keywords = extractKeywordsTFIDF('', 5);
      expect(keywords).toEqual([]);
    });
  });

  describe('3. Technical Skill Mining', () => {
    it('identifies recognized tech stack terms from job descriptions and resumes', () => {
      const text = 'Looking for an engineer proficient in Next.js, TypeScript, React, Docker, and PostgreSQL.';
      const skills = extractTechnicalSkills(text);

      expect(skills).toContain('next.js');
      expect(skills).toContain('typescript');
      expect(skills).toContain('react');
      expect(skills).toContain('docker');
      expect(skills).toContain('postgresql');
    });
  });

  describe('4. Mathematical Cosine Similarity Model: cos(θ) = (u · v) / (||u||_2 * ||v||_2)', () => {
    it('calculates 1.0 for identical vectors', () => {
      const vecA = [1, 2, 3, 4];
      const vecB = [1, 2, 3, 4];
      const similarity = calculateCosineSimilarity(vecA, vecB);
      expect(similarity).toBe(1.0);
    });

    it('calculates 0.0 for completely orthogonal vectors', () => {
      const vecA = [1, 0, 0];
      const vecB = [0, 1, 0];
      const similarity = calculateCosineSimilarity(vecA, vecB);
      expect(similarity).toBe(0.0);
    });

    it('calculates accurate cosine similarity for 45-degree vectors [1, 0] and [1, 1]', () => {
      // cos(45 deg) = 1 / sqrt(2) ≈ 0.7071
      const vecA = [1, 0];
      const vecB = [1, 1];
      const similarity = calculateCosineSimilarity(vecA, vecB);
      expect(similarity).toBeCloseTo(0.7071, 3);
    });

    it('returns 0 for zero-magnitude or mismatched length vectors', () => {
      expect(calculateCosineSimilarity([0, 0], [0, 0])).toBe(0);
      expect(calculateCosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
      expect(calculateCosineSimilarity([], [])).toBe(0);
    });
  });

  describe('5. Text Vectorization', () => {
    it('vectorizes text into a sparse frequency array over the vocabulary', () => {
      const vocab = ['react', 'nextjs', 'tailwind', 'database'];
      const text = 'I build React applications with Tailwind and React hooks.';
      const vector = vectorizeText(text, vocab);

      // 'react' occurs 2 times
      expect(vector[0]).toBe(2);
      // 'nextjs' occurs 0 times
      expect(vector[1]).toBe(0);
      // 'tailwind' occurs 1 time
      expect(vector[2]).toBe(1);
      // 'database' occurs 0 times
      expect(vector[3]).toBe(0);
    });
  });

  describe('6. Linguistic Fluency & Confidence Analytics', () => {
    it('detects high confidence and assertive technical action verbs', () => {
      const transcript = `
        I designed and architected the distributed microservices architecture.
        I engineered the caching layer, optimized database queries, and scaled the platform to 100k users.
      `;
      const metrics = analyzeLinguisticMetrics(transcript);

      expect(metrics.confidenceScore).toBeGreaterThanOrEqual(8);
      expect(metrics.fillerWordRatio).toBeLessThan(2);
      expect(metrics.sentimentPolarity).toBe('Positive');
      expect(metrics.vocabularyRichness).toBeGreaterThan(40);
    });

    it('penalizes frequent speech hesitation and filler words', () => {
      const transcript = `
        Um, well, like, I basically sort of kind of worked on the website, you know, um, like fixing bugs.
      `;
      const metrics = analyzeLinguisticMetrics(transcript);

      expect(metrics.fillerWordRatio).toBeGreaterThan(10);
      expect(metrics.confidenceScore).toBeLessThanOrEqual(6);
      expect(['Neutral', 'Hesitant']).toContain(metrics.sentimentPolarity);
    });
  });

  describe('7. End-to-End Candidate Evaluation with ML', () => {
    it('evaluates candidate response against key checkpoints with cosine vector match', () => {
      const expectedKeyPoints = [
        'Server-side rendering and static site generation in Next.js',
        'Cache invalidation using revalidatePath or revalidateTag',
        'State management and performance optimization',
      ];

      const candidateTranscript = `
        Candidate: In Next.js, I use server-side rendering for real-time dashboards and static site generation for blog pages.
        For cache invalidation, I configure on-demand revalidation with revalidatePath and revalidateTag whenever content updates.
        We also optimize performance by analyzing bundle size and lazy loading components.
      `;

      const result = evaluateCandidateWithML({
        expectedKeyPoints,
        candidateTranscript,
        jobDescription: 'Senior Next.js Developer',
      });

      expect(result.similarityScore).toBeGreaterThanOrEqual(50);
      expect(result.similarityScoreOutOfTen).toBeGreaterThanOrEqual(5);
      expect(result.matchedKeyPoints.length).toBeGreaterThanOrEqual(2);
      expect(result.linguisticMetrics.confidenceScore).toBeGreaterThanOrEqual(6);
      expect(result.extractedSkills).toContain('next.js');
    });
  });
});
