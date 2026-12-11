import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { verifyWebhookSecretOrSignature } from '../../../../services/interviewSessionTokenService';
import { Interview, InterviewStatus } from '../../../../types/database';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const SessionStatusSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID'),
  status: z.enum(['created', 'in-progress', 'completed', 'failed', 'incomplete']),
  reason: z.string().max(500).optional(),
  vapi_call_id: z.string().max(200).optional(),
});

const ALLOWED_STATUS_TRANSITIONS: Record<InterviewStatus, InterviewStatus[]> = {
  created: ['created', 'in-progress', 'failed', 'incomplete', 'completed'],
  'in-progress': ['in-progress', 'completed', 'failed', 'incomplete'],
  incomplete: ['incomplete', 'in-progress', 'completed'],
  failed: ['failed', 'in-progress'],
  completed: ['completed'],
};

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = SessionStatusSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: msg, details: validation.error.format() }, { status: 400 });
    }

    const { interview_id, status, vapi_call_id } = validation.data;

    // 1. Authorize either via cryptographically verified webhook/callback auth OR owning recruiter session
    let interview: Interview | null = null;
    const hasCallbackHeaders = Boolean(
      request.headers.get('x-vapi-secret') ||
        request.headers.get('x-callback-signature') ||
        request.headers.get('authorization')?.toLowerCase().startsWith('bearer ')
    );

    const callbackAuth = verifyWebhookSecretOrSignature(request, `${interview_id}:${status}`);
    if (callbackAuth.ok) {
      interview = await dbService.getInterviewById(interview_id);
      if (!interview) {
        return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
      }
    } else {
      // Fall back to authenticated owning recruiter/admin check
      const ownership = await authServer.requireRecruiterInterviewOwnership(request, interview_id);
      if (!ownership.ok) {
        // If caller explicitly attempted callback signature/secret auth without a user session, preserve 401/503
        if (hasCallbackHeaders && callbackAuth.status === 503 && ownership.status === 401) {
          return NextResponse.json({ error: callbackAuth.error }, { status: 503 });
        }
        return ownership.response;
      }
      interview = ownership.interview;
    }

    // 2. Enforce allowed status transitions (never revert a completed interview to failed/incomplete)
    const currentStatus: InterviewStatus = interview.status || 'created';
    const allowedTargets = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];
    if (!allowedTargets.includes(status)) {
      return NextResponse.json(
        {
          error: `Invalid interview status transition from '${currentStatus}' to '${status}'.`,
        },
        { status: 409 }
      );
    }

    const updated = await dbService.updateInterviewStatus(interview_id, status, vapi_call_id);

    // 3. Guarantee idempotent credit refund ONLY on authorized failure/incomplete transitions
    let refundResult: {
      success: boolean;
      refunded?: boolean;
      alreadyRefunded?: boolean;
      error?: string;
    } | null = null;

    if (status === 'failed' || status === 'incomplete') {
      refundResult = await dbService.refundInterviewCreditAtomic(interview_id, 'refund_failed_call');
    }

    return NextResponse.json({
      success: updated,
      status,
      refunded: Boolean(refundResult?.refunded),
      alreadyRefunded: Boolean(refundResult?.alreadyRefunded),
    });
  } catch (err: any) {
    console.error('Error in /api/interview/session-status:', err);
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}
