import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const interviewId = (searchParams.get('interview_id') || '').trim();
    const recruiterEmailParam = (searchParams.get('recruiterEmail') || '').trim().toLowerCase();

    if (!interviewId || !UUID_REGEX.test(interviewId)) {
      return NextResponse.json({ error: 'Valid interview_id UUID is required.' }, { status: 400 });
    }

    const ownership = await authServer.requireRecruiterInterviewOwnership(request, interviewId);
    if (!ownership.ok) {
      return ownership.response;
    }

    if (recruiterEmailParam && recruiterEmailParam !== ownership.profile.email.toLowerCase()) {
      return NextResponse.json(
        { error: 'Unauthorized: Recruiter ownership mismatch for coding submissions.' },
        { status: 403 }
      );
    }

    const { interview } = ownership;

    const round = await dbService.getCodingRoundByInterviewId(interviewId);
    if (!round) {
      return NextResponse.json({
        success: true,
        codingEnabled: Boolean(interview.coding_enabled),
        round: null,
        questions: [],
        submissions: [],
        evaluations: [],
      });
    }

    const [questions, submissions, evaluations] = await Promise.all([
      dbService.getCodingQuestionsByRoundId(round.id),
      dbService.getCodingSubmissionsByRoundId(round.id),
      dbService.getCodingEvaluationsByRoundId(round.id),
    ]);

    return NextResponse.json({
      success: true,
      codingEnabled: true,
      round,
      questions,
      submissions,
      evaluations,
    });
  } catch (err: any) {
    console.error('[API /coding/submissions GET] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch coding submissions.' },
      { status: 500 }
    );
  }
}
