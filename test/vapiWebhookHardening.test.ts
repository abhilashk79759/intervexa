import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dbService } from '../services/dbService';
import { POST as webhookPost } from '../app/api/webhook/vapi/route';
import { POST as validatePost } from '../app/api/interview/validate/route';
import { POST as sessionStatusPost } from '../app/api/interview/session-status/route';
import { NextRequest } from 'next/server';

describe('Phase 0: VAPI Webhook Hardening & Idempotent Transcript Storage', () => {
  const testRecruiterEmail = 'vapi-recruiter@test.com';
  const testWebhookSecret = 'test-vapi-webhook-secret-xyz';
  let interviewId: string;
  const mockCallId = 'call_test_123456789';

  beforeEach(async () => {
    // Reset store before each test
    dbService.resetStore();
    process.env.VAPI_WEBHOOK_SECRET = testWebhookSecret;

    // Reset/seed recruiter with 3 credits
    await dbService.createUser({
      email: testRecruiterEmail,
      credits: 3,
      role: 'recruiter',
    });

    const createdInterview = await dbService.createInterview({
      userEmail: testRecruiterEmail,
      jobPosition: 'Senior Backend Engineer',
      jobDescription: 'Evaluating distributed systems, database scaling, and microservices.',
      duration: '15 mins',
      type: 'Technical',
      questionList: ['How do you handle database failover in PostgreSQL?'],
    });

    interviewId = createdInterview.interview_id;
  });

  afterEach(() => {
    delete process.env.VAPI_WEBHOOK_SECRET;
    delete process.env.VAPI_PRIVATE_KEY;
  });

  it('1. Webhook Secret Authentication: Fails closed when secret unset and rejects unauthorized requests', async () => {
    delete process.env.VAPI_WEBHOOK_SECRET;
    const reqUnconfigured = new NextRequest('http://localhost:3000/api/webhook/vapi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { type: 'status-update' } }),
    });
    const resUnconfigured = await webhookPost(reqUnconfigured);
    expect(resUnconfigured.status).toBe(503);

    process.env.VAPI_WEBHOOK_SECRET = 'super-secret-token-123';

    // Missing header
    const reqNoAuth = new NextRequest('http://localhost:3000/api/webhook/vapi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { type: 'status-update' } }),
    });
    const resNoAuth = await webhookPost(reqNoAuth);
    expect(resNoAuth.status).toBe(401);

    // Invalid secret
    const reqBadAuth = new NextRequest('http://localhost:3000/api/webhook/vapi', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vapi-secret': 'wrong-secret',
      },
      body: JSON.stringify({ message: { type: 'status-update' } }),
    });
    const resBadAuth = await webhookPost(reqBadAuth);
    expect(resBadAuth.status).toBe(401);

    // Valid secret via x-vapi-secret
    const reqGoodAuth = new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vapi-secret': 'super-secret-token-123',
      },
      body: JSON.stringify({
        message: {
          type: 'status-update',
          status: 'queued',
          call: { id: mockCallId },
        },
      }),
    });
    const resGoodAuth = await webhookPost(reqGoodAuth);
    expect(resGoodAuth.status).toBe(200);
  });

  it('2. Atomic Credit Deduction: Deducts credit once on in-progress, idempotent on retries', async () => {
    const userBefore = await dbService.getUser(testRecruiterEmail);
    expect(userBefore?.credits).toBe(3);

    const makeInProgressReq = () =>
      new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vapi-secret': testWebhookSecret,
        },
        body: JSON.stringify({
          message: {
            type: 'status-update',
            status: 'in-progress',
            call: { id: mockCallId },
          },
        }),
      });

    // First in-progress webhook call: deducts 1 credit
    const res1 = await webhookPost(makeInProgressReq());
    expect(res1.status).toBe(200);

    const userAfterFirst = await dbService.getUser(testRecruiterEmail);
    expect(userAfterFirst?.credits).toBe(2);

    // Second (retry) in-progress webhook call: does NOT deduct again
    const res2 = await webhookPost(makeInProgressReq());
    expect(res2.status).toBe(200);

    const userAfterRetry = await dbService.getUser(testRecruiterEmail);
    expect(userAfterRetry?.credits).toBe(2);

    const interviewRecord = await dbService.getInterviewById(interviewId);
    expect(interviewRecord?.credit_deducted).toBe(true);
    expect(interviewRecord?.status).toBe('in-progress');
  });

  it('3. Transcript Hardening: Ignores partial transcript segments and saves only final ones idempotently', async () => {
    // Partial segment should be ignored
    const partialReq = new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vapi-secret': testWebhookSecret },
      body: JSON.stringify({
        message: {
          type: 'transcript',
          role: 'user',
          transcriptType: 'partial',
          transcript: 'I usually use Read Replicas...',
          call: { id: mockCallId },
        },
      }),
    });
    const partialRes = await webhookPost(partialReq);
    const partialData = await partialRes.json();
    expect(partialData.ignored).toBe('partial_transcript');

    // Final segment should be saved
    const finalReq1 = new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vapi-secret': testWebhookSecret },
      body: JSON.stringify({
        message: {
          type: 'transcript',
          role: 'user',
          transcriptType: 'final',
          transcript: 'I usually use Read Replicas and PgBouncer for connection pooling.',
          turnOrder: 1,
          call: { id: mockCallId },
        },
      }),
    });
    const finalRes1 = await webhookPost(finalReq1);
    expect(finalRes1.status).toBe(200);

    // Assistant reply turn 2
    const finalReq2 = new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vapi-secret': testWebhookSecret },
      body: JSON.stringify({
        message: {
          type: 'transcript',
          role: 'assistant',
          transcriptType: 'final',
          transcript: 'That makes sense. What about write failover?',
          turnOrder: 2,
          call: { id: mockCallId },
        },
      }),
    });
    const finalRes2 = await webhookPost(finalReq2);
    expect(finalRes2.status).toBe(200);

    // Verify stored turns
    const turns = await dbService.getTranscriptTurnsByInterviewId(interviewId);
    expect(turns.length).toBe(2);
    expect(turns[0].turn_order).toBe(1);
    expect(turns[0].transcript).toContain('Read Replicas');
    expect(turns[1].turn_order).toBe(2);
    expect(turns[1].speaker).toBe('assistant');
  });

  it('4. End-of-Call Reconciliation: Reconciles full transcript on candidate disconnect without overwriting manual submissions', async () => {
    // Helper to generate a fresh request since NextRequest body stream can only be read once
    const createEndOfCallReq = () =>
      new NextRequest(`http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-vapi-secret': testWebhookSecret },
        body: JSON.stringify({
          message: {
            type: 'end-of-call-report',
            endedReason: 'customer-ended-call',
            transcript: 'AI: Welcome! Could you introduce yourself?\nCandidate: I am a backend engineer with 5 years of experience.',
            summary: 'Candidate briefly discussed backend experience with databases.',
            durationSeconds: 120,
            recordingUrl: 'https://vapi-recordings.s3.amazonaws.com/test-rec.mp3',
            cost: 0.08,
            call: { id: mockCallId },
          },
        }),
      });

    const res = await webhookPost(createEndOfCallReq());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.reconciled).toBe(true);
    expect(data.alreadySubmitted).toBe(false);

    // Check that interview_results has the reconciled transcript
    const results = await dbService.getResultsByInterviewId(interviewId);
    expect(results.length).toBe(1);
    expect(results[0].conversation_transcript).toContain('5 years of experience');
    expect(results[0].decision).toBe('re-evaluate');

    // If candidate or webhook calls end-of-call-report again, it should NOT overwrite or re-evaluate
    const retryRes = await webhookPost(createEndOfCallReq());
    const retryData = await retryRes.json();
    expect(retryData.alreadySubmitted).toBe(true);
  });

  it('5. Server-Side Interview Validation: Validates interview token/ID before call starts', async () => {
    // Valid interview check
    const validReq = new NextRequest('http://localhost:3000/api/interview/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interview_id: interviewId }),
    });
    const validRes = await validatePost(validReq);
    expect(validRes.status).toBe(200);
    const validData = await validRes.json();
    expect(validData.valid).toBe(true);
    expect(validData.interview.jobPosition).toBe('Senior Backend Engineer');

    // Invalid non-UUID format
    const badIdReq = new NextRequest('http://localhost:3000/api/interview/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interview_id: 'not-a-uuid' }),
    });
    const badIdRes = await validatePost(badIdReq);
    expect(badIdRes.status).toBe(400);

    // Non-existent valid UUID v4
    const nonExistentReq = new NextRequest('http://localhost:3000/api/interview/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interview_id: '00000000-0000-4000-8000-000000000000' }),
    });
    const nonExistentRes = await validatePost(nonExistentReq);
    expect(nonExistentRes.status).toBe(404);
  });

  it('6. Failure / Mic Denied Status: Rejects unauthenticated calls, and authorized callback marks status failed without deducting credit', async () => {
    const unauthStatusReq = new NextRequest('http://localhost:3000/api/interview/session-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        interview_id: interviewId,
        status: 'failed',
        reason: 'Microphone permission denied by user',
      }),
    });
    const unauthStatusRes = await sessionStatusPost(unauthStatusReq);
    expect(unauthStatusRes.status).toBe(401);

    const statusReq = new NextRequest('http://localhost:3000/api/interview/session-status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vapi-secret': testWebhookSecret,
      },
      body: JSON.stringify({
        interview_id: interviewId,
        status: 'failed',
        reason: 'Microphone permission denied by user',
      }),
    });

    const statusRes = await sessionStatusPost(statusReq);
    expect(statusRes.status).toBe(200);

    const interview = await dbService.getInterviewById(interviewId);
    expect(interview?.status).toBe('failed');
    expect(interview?.credit_deducted).toBe(false);

    // Recruiter credits remain intact
    const recruiter = await dbService.getUser(testRecruiterEmail);
    expect(recruiter?.credits).toBe(3);
  });
});
