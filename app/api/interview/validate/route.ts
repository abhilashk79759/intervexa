import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import {
  getInterviewSessionCookieName,
  signInterviewSessionToken,
} from '../../../../services/interviewSessionTokenService';
import { z } from 'zod';
import { getCandidateAttempt, getCodingCandidate } from '../../../../services/candidateCodingEligibility';
import { CODING_PASS_PERCENT, passesCodingRound } from '../../../../types/codingEligibility';

export const dynamic = 'force-dynamic';

const ValidateInterviewSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format'),
  candidate_email: z.string().email('Valid candidate email is required').optional(),
  candidate_name: z.string().max(150).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ valid: false, error: 'Request body must be valid JSON.' }, { status: 400 });
    }

    const validation = ValidateInterviewSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Invalid interview ID';
      return NextResponse.json({ valid: false, error: msg }, { status: 400 });
    }

    const { interview_id, candidate_email } = validation.data;
    const candidate = await getCodingCandidate(request, interview_id);
    if (!candidate) return NextResponse.json({ valid: false, error: 'This account does not have access to this interview.' }, { status: 403 });
    if (!candidate.ok) return candidate.response;
    const email = candidate.authUser.email.toLowerCase();
    if (candidate_email && candidate_email.toLowerCase() !== email) {
      return NextResponse.json({ valid: false, error: 'Candidate identity does not match the signed-in account.' }, { status: 403 });
    }
    const attempt = await getCandidateAttempt(interview_id, candidate.authUser.id);
    if (attempt?.status !== 'passed' || !passesCodingRound(attempt.score)) {
      return NextResponse.json({ valid: false, error: `A Coding Round score of at least ${CODING_PASS_PERCENT}% is required.` }, { status: 403 });
    }
    const result = await dbService.validateInterviewForCall(interview_id);

    if (!result.valid) {
      return NextResponse.json(
        { valid: false, error: result.error },
        { status: result.statusCode || 400 }
      );
    }

    const interview = result.interview!;
    const sessionToken = signInterviewSessionToken({
      interviewId: interview.interview_id,
      candidateEmail: email,
    });

    const response = NextResponse.json({
      valid: true,
      sessionToken,
      interview: {
        interview_id: interview.interview_id,
        jobPosition: interview.jobPosition,
        jobDescription: interview.jobDescription,
        duration: interview.duration,
        type: interview.type,
        questionList: interview.questionList,
        status: interview.status || 'created',
        link_expiry: interview.link_expiry,
      },
    });

    response.cookies.set(getInterviewSessionCookieName(interview.interview_id), sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 12 * 60 * 60,
    });

    return response;
  } catch (err: any) {
    console.error('Error in /api/interview/validate:', err);
    return NextResponse.json(
      { valid: false, error: err.message || 'Internal server error validating interview session.' },
      { status: 500 }
    );
  }
}
