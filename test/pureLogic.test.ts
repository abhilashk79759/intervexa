import { describe, it, expect } from 'vitest';
import { analyzeLinguisticMetrics } from '../services/mlService';
import { FallbackStore } from '../services/dbService';

// Evidence Quote Validation Logic (Phase B)
export function validateEvidenceQuote(quote: string, transcript: string): { valid: boolean; normalizedQuote: string; reason?: string } {
  if (!quote || typeof quote !== 'string' || quote.trim().length === 0) {
    return { valid: false, normalizedQuote: '', reason: 'Empty or missing quote' };
  }
  if (!transcript || typeof transcript !== 'string' || transcript.trim().length === 0) {
    return { valid: false, normalizedQuote: '', reason: 'Transcript is empty' };
  }
  const cleanQuote = quote.replace(/^[“"']|[”"']$/g, '').trim().toLowerCase();
  if (cleanQuote.length < 8) {
    return { valid: false, normalizedQuote: cleanQuote, reason: 'Quote too short to constitute verifiable evidence' };
  }
  const cleanTranscript = transcript.toLowerCase();
  const isFound = cleanTranscript.includes(cleanQuote);
  return {
    valid: isFound,
    normalizedQuote: cleanQuote,
    reason: isFound ? undefined : 'Quote text does not appear in recorded candidate transcript (hallucination rejection)',
  };
}

describe('Pure Logic Test Suite', () => {
  describe('1. Psycholinguistic Confidence & Fluency Formula', () => {
    it('returns baseline neutral metrics for empty transcript', () => {
      const res = analyzeLinguisticMetrics('');
      expect(res.confidenceScore).toBe(5);
      expect(res.fillerWordRatio).toBe(0);
      expect(res.vocabularyRichness).toBe(0);
      expect(res.sentimentPolarity).toBe('Neutral');
    });

    it('boosts confidence score for assertive technical terminology with low filler words', () => {
      const speech = 'I architected the database schema and optimized the indexing strategy to ensure high throughput and stream data seamlessly.';
      const res = analyzeLinguisticMetrics(speech);
      // Assertive count >= 3 boosts score, filler ratio < 3 boosts score
      expect(res.confidenceScore).toBeGreaterThanOrEqual(8);
      expect(res.sentimentPolarity).toBe('Positive');
      expect(res.fillerWordRatio).toBeLessThan(5);
      expect(res.vocabularyRichness).toBeGreaterThan(50);
    });

    it('penalizes confidence score for excessive filler words', () => {
      const speech = 'Um, like, basically I guess I uh, worked on, like, databases, um, you know, sort of.';
      const res = analyzeLinguisticMetrics(speech);
      // Filler ratio > 8% reduces score
      expect(res.fillerWordRatio).toBeGreaterThan(8);
      expect(res.confidenceScore).toBeLessThanOrEqual(6);
      expect(res.sentimentPolarity).toMatch(/Neutral|Hesitant/);
    });

    it('clamps confidence score strictly between 3 and 10', () => {
      const highRes = analyzeLinguisticMetrics('I engineered, architected, deployed, streamlined, optimized, resolved, delivered and scaled everything perfectly.');
      expect(highRes.confidenceScore).toBeLessThanOrEqual(10);

      const lowRes = analyzeLinguisticMetrics('Um uh like basically you know sort of um uh like basically you know.');
      expect(lowRes.confidenceScore).toBeGreaterThanOrEqual(3);
    });
  });

  describe('2. Evidence Quote Validation (Verbatim Citation vs Hallucination)', () => {
    const candidateTranscript = `
      AI: How did you scale your relational database?
      Candidate: We deployed PgBouncer in transaction pooling mode alongside read replicas, and isolated write-heavy telemetry into Redis pipelines.
    `;

    it('validates authentic verbatim quotes found in transcript', () => {
      const quote = 'PgBouncer in transaction pooling mode';
      const check = validateEvidenceQuote(quote, candidateTranscript);
      expect(check.valid).toBe(true);
      expect(check.reason).toBeUndefined();
    });

    it('rejects hallucinated quotes that candidate never uttered', () => {
      const quote = 'We utilized Cassandra with consistency level ALL across AWS regions';
      const check = validateEvidenceQuote(quote, candidateTranscript);
      expect(check.valid).toBe(false);
      expect(check.reason).toContain('hallucination');
    });

    it('rejects trivial or empty quotes', () => {
      expect(validateEvidenceQuote('', candidateTranscript).valid).toBe(false);
      expect(validateEvidenceQuote('   ', candidateTranscript).valid).toBe(false);
      expect(validateEvidenceQuote('We', candidateTranscript).valid).toBe(false);
    });
  });

  describe('3. Credit Deduction Idempotency & Ledger Invariants', () => {
    it('guarantees identical idempotency key never double-deducts', () => {
      const store = new FallbackStore();
      const recruiter = store.createUser({ email: 'idem-test@example.com', credits: 5, role: 'recruiter' });
      const idempotencyKey = 'unique_interview_key_123';

      // First deduction
      const tx1 = store.transactCreditAtomic({
        userId: recruiter.id,
        amount: -1,
        reason: 'interview_started',
        idempotencyKey,
      });
      expect(tx1.success).toBe(true);
      expect(tx1.already_processed).toBe(false);
      expect(tx1.new_balance).toBe(4);

      // Replayed deduction with same idempotency key (e.g. network retry)
      const tx2 = store.transactCreditAtomic({
        userId: recruiter.id,
        amount: -1,
        reason: 'interview_started',
        idempotencyKey,
      });
      expect(tx2.success).toBe(true);
      expect(tx2.already_processed).toBe(true);
      expect(tx2.new_balance).toBe(4); // Remains 4!
      expect(store.getUser(recruiter.email)?.credits).toBe(4);
    });

    it('guarantees identical idempotency key never double-refunds', () => {
      const store = new FallbackStore();
      const recruiter = store.createUser({ email: 'refund-test@example.com', credits: 2, role: 'recruiter' });
      const refundKey = 'refund_call_failed_999';

      const ref1 = store.transactCreditAtomic({
        userId: recruiter.id,
        amount: 1,
        reason: 'refund_failed_call',
        idempotencyKey: refundKey,
      });
      expect(ref1.success).toBe(true);
      expect(ref1.new_balance).toBe(3);

      const ref2 = store.transactCreditAtomic({
        userId: recruiter.id,
        amount: 1,
        reason: 'refund_failed_call',
        idempotencyKey: refundKey,
      });
      expect(ref2.success).toBe(true);
      expect(ref2.already_processed).toBe(true);
      expect(ref2.new_balance).toBe(3); // Does NOT increment to 4
    });

    it('refuses deduction when balance is insufficient (cannot drop below 0)', () => {
      const store = new FallbackStore();
      const user = store.createUser({ email: 'zero-balance@example.com', credits: 0, role: 'recruiter' });

      const tx = store.transactCreditAtomic({
        userId: user.id,
        amount: -1,
        reason: 'interview_started',
        idempotencyKey: 'fail_key_001',
      });
      expect(tx.success).toBe(false);
      expect(tx.error).toContain('Insufficient credits');
      expect(user.credits).toBe(0);
    });
  });
});
