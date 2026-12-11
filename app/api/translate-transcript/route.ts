import { NextRequest, NextResponse } from 'next/server';
import { authServer } from '../../../services/authServer';
import { translateCandidateSpeech } from '../../../services/translationService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const TranslateSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format').optional(),
  candidateEmail: z.string().email().optional(),
  interview_session_token: z.string().optional(),
  text: z.string().optional().default(''),
  jobPosition: z.string().optional().default(''),
});

export async function POST(request: NextRequest) {
  let fallbackText = '';
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = TranslateSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Invalid translation payload.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const { interview_id, candidateEmail, interview_session_token, text, jobPosition } = validation.data;
    fallbackText = text;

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

    if (!text || !text.trim()) {
      return NextResponse.json({ success: true, englishText: '' });
    }

    const englishText = await translateCandidateSpeech(text, { jobPosition });

    return NextResponse.json({
      success: true,
      englishText: englishText || text,
    });
  } catch (error: any) {
    console.error('Error in /api/translate-transcript:', error);
    // Graceful fallback only after authorization succeeded to avoid interrupting active candidate interviews
    return NextResponse.json({
      success: false,
      englishText: fallbackText || '',
      error: error?.message || 'Translation error',
    });
  }
}
