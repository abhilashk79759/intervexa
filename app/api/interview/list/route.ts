import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const ListQuerySchema = z.object({
  userEmail: z.string().email('userEmail query parameter is required').optional(),
});

export async function GET(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const { searchParams } = new URL(request.url);
    const userEmailParam = searchParams.get('userEmail');

    if (userEmailParam !== null) {
      const validation = ListQuerySchema.safeParse({ userEmail: userEmailParam });
      if (!validation.success) {
        return NextResponse.json({ error: 'userEmail query parameter is invalid' }, { status: 400 });
      }
      if (validation.data.userEmail && validation.data.userEmail.trim().toLowerCase() !== authRes.profile.email.toLowerCase()) {
        return NextResponse.json(
          { error: 'Forbidden: Cannot list interviews for another recruiter account.' },
          { status: 403 }
        );
      }
    }

    const cleanEmail = authRes.profile.email.trim().toLowerCase();
    const interviews = await dbService.getInterviewsByRecruiter(cleanEmail);

    // Attach candidate submission & coding round stats
    const enriched = await Promise.all(
      interviews.map(async (interview) => {
        const interviewId = interview.interview_id;
        const results = interviewId ? await dbService.getResultsByInterviewId(interviewId) : [];
        const selectedCount = results.filter((r) => r.decision?.toLowerCase() === 'selected').length;
        const codingRound = interviewId
          ? await dbService.getCodingRoundByInterviewId(interviewId)
          : null;
        return {
          ...interview,
          candidatesCount: results.length,
          selectedCount,
          codingRoundStatus: codingRound?.status || null,
        };
      })
    );

    const userProfile = (await dbService.findExistingUserReadOnly({ email: cleanEmail })) || authRes.profile;
    if (!userProfile) {
      return NextResponse.json({ error: 'Recruiter profile not found.' }, { status: 404 });
    }

    const totalCandidates = enriched.reduce((acc, curr) => acc + (curr.candidatesCount || 0), 0);
    const totalSelected = enriched.reduce((acc, curr) => acc + (curr.selectedCount || 0), 0);

    const stats = {
      activeBalance: userProfile ? userProfile.credits : 0,
      interviewsCreated: enriched.length,
      candidatesScreened: totalCandidates,
      selectedByAi: totalSelected,
    };

    return NextResponse.json(
      {
        success: true,
        interviews: enriched,
        stats,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching interviews in /api/interview/list:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
