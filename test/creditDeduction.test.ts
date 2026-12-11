import { describe, it, expect, beforeEach } from 'vitest';
import { dbService, FallbackStore } from '../services/dbService';

describe('Credit Deduction & Ledger Unit Tests', () => {
  let userEmail: string;

  beforeEach(async () => {
    userEmail = `credit-tester-${Date.now()}-${Math.random().toString(36).substring(2, 7)}@test.com`;
    await dbService.createUser({
      email: userEmail,
      credits: 2,
      role: 'recruiter',
    });
  });

  it('deducts 1 credit when user has sufficient credits', async () => {
    const res = await dbService.deductCredit(userEmail, 1);
    expect(res.success).toBe(true);
    expect(res.newCredits).toBe(1);

    const user = await dbService.getUser(userEmail);
    expect(user?.credits).toBe(1);
  });

  it('rejects deduction when user has 0 credits', async () => {
    // Deduct down to 0
    await dbService.deductCredit(userEmail, 2);

    // Try deducting again when balance is 0
    const failedDeduction = await dbService.deductCredit(userEmail, 1);
    expect(failedDeduction.success).toBe(false);
    expect(failedDeduction.error).toContain('Insufficient credits');
    expect(failedDeduction.newCredits).toBe(0);
  });

  it('adds credits properly during billing top-up and records ledger', async () => {
    const topUp = await dbService.addCredits(userEmail, 10);
    expect(topUp.success).toBe(true);
    expect(topUp.newCredits).toBe(12);

    const user = await dbService.getUser(userEmail);
    expect(user?.credits).toBe(12);

    const txs = await dbService.getCreditTransactions(userEmail);
    expect(txs.length).toBeGreaterThan(0);
    expect(txs[0].amount).toBe(10);
    expect(txs[0].reason).toBe('top_up');
  });

  it('enforces idempotency on credit transactions', async () => {
    const user = await dbService.getUser(userEmail);
    const key = `test_idem_${Date.now()}_${Math.random()}`;

    // First call
    const tx1 = await dbService.transactCreditAtomic({
      userId: user!.id,
      amount: -1,
      reason: 'interview_started',
      idempotencyKey: key,
    });
    expect(tx1.success).toBe(true);
    expect(tx1.already_processed).toBe(false);
    expect(tx1.new_balance).toBe(1);

    // Duplicate call with exact same idempotency key
    const tx2 = await dbService.transactCreditAtomic({
      userId: user!.id,
      amount: -1,
      reason: 'interview_started',
      idempotencyKey: key,
    });
    expect(tx2.success).toBe(true);
    expect(tx2.already_processed).toBe(true);
    expect(tx2.new_balance).toBe(1);

    // Balance should still be 1, NOT 0
    const refreshed = await dbService.getUser(userEmail);
    expect(refreshed?.credits).toBe(1);
  });

  it('deducts credit atomically for interview connection and handles refunds', async () => {
    const interview = await dbService.createInterview({
      interview_id: `iv-${Date.now()}`,
      userEmail,
      jobPosition: 'Engineer',
      jobDescription: 'Software engineer role',
      duration: '15 mins',
      type: 'Technical',
      questionList: [],
    } as any);

    // 1. Deduct credit when call connects
    const deductRes = await dbService.deductInterviewCreditAtomic(interview.interview_id, 'call-123');
    expect(deductRes.success).toBe(true);
    expect(deductRes.deducted).toBe(true);
    expect(deductRes.remainingCredits).toBe(1);

    // 2. Calling again is idempotent
    const retryDeduct = await dbService.deductInterviewCreditAtomic(interview.interview_id, 'call-123');
    expect(retryDeduct.success).toBe(true);
    expect(retryDeduct.alreadyDeducted).toBe(true);

    // 3. Refund credit on failed call
    const refundRes = await dbService.refundInterviewCreditAtomic(interview.interview_id, 'refund_failed_call');
    expect(refundRes.success).toBe(true);
    expect(refundRes.refunded).toBe(true);
    expect(refundRes.remainingCredits).toBe(2);

    // 4. Duplicate refund call is idempotent
    const retryRefund = await dbService.refundInterviewCreditAtomic(interview.interview_id, 'refund_failed_call');
    expect(retryRefund.success).toBe(true);
    expect(retryRefund.alreadyRefunded).toBe(true);
  });

  it('records recruiter hiring decisions and notes separately from AI', async () => {
    const result = await dbService.submitInterviewResult({
      interview_id: 'test-iv-id',
      fullname: 'Test Candidate',
      email: 'cand@test.com',
      conversation_transcript: 'Hello',
      scores: {
        technical: 8,
        communication: 7,
        problem_solving: 8,
        experience: 7,
        overall: 8,
      },
      recommendations: 'Strong candidate',
      decision: 're-evaluate',
    });

    const updateRes = await dbService.updateRecruiterDecision(
      result.id!,
      userEmail,
      'selected',
      'Strong candidate with excellent communication during technical questions.'
    );
    expect(updateRes.success).toBe(true);

    const results = await dbService.getResultsByInterviewId('test-iv-id');
    const updated = results.find((r) => r.id === result.id);
    expect(updated?.decision).toBe('selected');
    expect(updated?.recruiter_notes).toContain('Strong candidate with excellent communication');
    expect(updated?.decided_by).toBe(userEmail.toLowerCase());
    expect(updated?.decided_at).toBeDefined();
  });
});
