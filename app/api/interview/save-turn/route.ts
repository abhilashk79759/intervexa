import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { InterviewTranscriptTurn } from '../../../../types/database';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const SaveTurnSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format'),
  speaker: z.enum(['assistant', 'user', 'system', 'ai', 'candidate']),
  role: z.string().optional().default('user'),
  transcript: z.string().min(1, 'Transcript message content is required'),
  turn_order: z.number().int().nonnegative().optional(),
  vapi_call_id: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  candidateEmail: z.string().email().optional(),
  interview_session_token: z.string().optional(),
});

const GetTurnsQuerySchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format'),
  candidateEmail: z.string().email().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = SaveTurnSchema.safeParse(rawBody);
    if (!validation.success) {
      const firstErr = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: firstErr, details: validation.error.format() }, { status: 400 });
    }

    const {
      interview_id,
      speaker: rawSpeaker,
      role: rawRole,
      transcript,
      turn_order,
      vapi_call_id,
      confidence,
      candidateEmail,
      interview_session_token,
    } = validation.data;

    const authCheck = await authServer.authorizeInterviewParticipantOrInternal({
      request,
      interviewId: interview_id,
      candidateEmail,
      bodySessionToken: interview_session_token,
      requireInterviewIdForCandidate: true,
      allowCodingSessionToken: true,
      checkExpiry: true,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    // Normalize speaker to db schema ('assistant' | 'user' | 'system')
    const speaker: 'assistant' | 'user' | 'system' =
      rawSpeaker === 'ai' || rawSpeaker === 'assistant'
        ? 'assistant'
        : rawSpeaker === 'system'
        ? 'system'
        : 'user';

    const role = rawRole || (speaker === 'assistant' ? 'assistant' : 'user');
    const callId = vapi_call_id || `session_${interview_id}`;

    // Monotonic turn order resolution
    let finalTurnOrder = turn_order;
    if (finalTurnOrder === undefined) {
      const existingTurns = await dbService.getTranscriptTurnsByInterviewId(interview_id);
      finalTurnOrder = existingTurns.length + 1;
    }

    const turnPayload: InterviewTranscriptTurn = {
      interview_id,
      vapi_call_id: callId,
      speaker,
      role,
      transcript: transcript.trim(),
      transcript_type: 'final',
      confidence: confidence ?? 1.0,
      turn_order: finalTurnOrder,
    };

    const saved = await dbService.saveTranscriptTurn(turnPayload);

    return NextResponse.json({
      success: true,
      turn: saved,
    });
  } catch (error: any) {
    console.error('[SaveTurn API] Error saving conversation turn:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to save conversation turn' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const interviewId = (searchParams.get('interview_id') || searchParams.get('interviewId') || '').trim();
    const candidateEmail = (searchParams.get('candidateEmail') || '').trim().toLowerCase() || undefined;

    if (!interviewId) {
      return NextResponse.json({ error: 'interview_id parameter is required' }, { status: 400 });
    }

    const validation = GetTurnsQuerySchema.safeParse({
      interview_id: interviewId,
      candidateEmail,
    });
    if (!validation.success) {
      const firstErr = validation.error.issues?.[0]?.message || 'Invalid interview_id parameter';
      return NextResponse.json({ error: firstErr }, { status: 400 });
    }

    const authCheck = await authServer.authorizeInterviewParticipantOrInternal({
      request,
      interviewId: validation.data.interview_id,
      candidateEmail: validation.data.candidateEmail,
      requireInterviewIdForCandidate: true,
      allowCodingSessionToken: true,
      checkExpiry: false,
    });
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const turns = await dbService.getTranscriptTurnsByInterviewId(validation.data.interview_id);

    return NextResponse.json({
      success: true,
      turns,
    });
  } catch (error: any) {
    console.error('[SaveTurn API] Error fetching conversation turns:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to retrieve conversation turns' },
      { status: 500 }
    );
  }
}
