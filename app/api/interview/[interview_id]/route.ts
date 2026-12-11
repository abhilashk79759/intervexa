import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured, getServiceSupabase } from '../../../../services/supabaseClient';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { Interview } from '../../../../types/database';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DeleteQuerySchema = z.object({
  userEmail: z.string().email('Valid userEmail is required').optional(),
});

export async function GET(
  request: NextRequest,
  props: { params: Promise<{ interview_id?: string; id?: string }> | { interview_id?: string; id?: string } }
) {
  try {
    const rawParams = await props.params;
    const interview_id = (rawParams?.interview_id || rawParams?.id || '')?.trim();

    if (!interview_id || !UUID_REGEX.test(interview_id)) {
      return NextResponse.json(
        { error: 'Invalid interview ID format. Must be a valid UUID.' },
        { status: 400 }
      );
    }

    let interview: Interview | null = null;

    if (isSupabaseConfigured()) {
      const client = getServiceSupabase();
      if (!client) {
        return NextResponse.json(
          { error: 'Supabase service role client is not configured.' },
          { status: 500 }
        );
      }

      // Query the existing Supabase 'interviews' table using the 'interview_id' column
      const { data, error } = await client
        .from('interviews')
        .select('*')
        .eq('interview_id', interview_id)
        .maybeSingle();

      if (error) {
        // PostgreSQL error code 22P02 denotes invalid UUID syntax (e.g. malformed ID in URL)
        if (error.code === '22P02') {
          interview = null;
        } else {
          const msg = `${error.message || ''}`.toLowerCase();
          const isTransportErr =
            msg.includes('fetch failed') ||
            msg.includes('enotfound') ||
            msg.includes('econnrefused') ||
            msg.includes('network');
          if (!isTransportErr) {
            console.error('Database query error fetching interview:', error);
            return NextResponse.json(
              { error: error.message || 'Failed to query interview from database' },
              { status: 500 }
            );
          }
        }
      } else if (data) {
        interview = {
          ...data,
          userEmail: data.useremail || data.userEmail,
          jobPosition: data.jobposition || data.jobPosition,
          jobDescription: data.jobdescription || data.jobDescription,
          questionList: data.questionlist || data.questionList,
          coding_enabled: Boolean(data.coding_enabled),
          coding_config: data.coding_config || null,
          interview_stage: data.interview_stage || 'INTRODUCTION',
        } as Interview;
      }
    }

    // Fallback if Supabase is not configured or in dev fallback store
    if (!interview) {
      interview = await dbService.getInterviewById(interview_id);
    }

    // Return HTTP 404 when no matching interview exists
    if (!interview) {
      return NextResponse.json(
        { error: 'Interview not found' },
        { status: 404 }
      );
    }

    // Check recruiter credit balance if candidate is loading the interview
    const { searchParams } = new URL(request.url);
    const isCandidateAccess = searchParams.get('includeResults') !== 'true';
    if (isCandidateAccess && !interview.credit_deducted && interview.status !== 'completed') {
      const recruiter = await dbService.findExistingUserReadOnly({ email: interview.userEmail });
      if (recruiter && recruiter.credits < 1) {
        return NextResponse.json(
          {
            error: 'This interview is not available right now.',
            unavailableReason: 'zero_credits',
          },
          { status: 402 }
        );
      }
    }

    // If recruiter details view requested candidate results alongside the interview
    if (searchParams.get('includeResults') === 'true') {
      const ownership = await authServer.requireRecruiterInterviewOwnership(request, interview_id);
      if (!ownership.ok) {
        return ownership.response;
      }

      const results = await dbService.getResultsByInterviewId(interview_id);
      const codingRound = await dbService.getCodingRoundByInterviewId(interview_id);
      const codingQuestions = codingRound
        ? await dbService.getCodingQuestionsByRoundId(codingRound.id)
        : [];
      const codingSubmissions = codingRound
        ? await dbService.getCodingSubmissionsByRoundId(codingRound.id)
        : [];
      const codingEvaluations = codingRound
        ? await dbService.getCodingEvaluationsByRoundId(codingRound.id)
        : [];
      return NextResponse.json({
        interview,
        results,
        codingData: codingRound
          ? {
              round: codingRound,
              questions: codingQuestions,
              submissions: codingSubmissions,
              evaluations: codingEvaluations,
            }
          : null,
      });
    }

    const codingRound = await dbService.getCodingRoundByInterviewId(interview_id);
    const effectiveCodingEnabled = Boolean(
      interview.coding_enabled || interview.coding_config?.enabled || codingRound
    );

    // Security: strip hidden test cases and internal coding questions before returning interview to candidate
    const sanitizedInterview = {
      ...interview,
      coding_enabled: effectiveCodingEnabled,
      coding_config: interview.coding_config
        ? {
            ...interview.coding_config,
            customTestCases: undefined,
            questions: undefined,
          }
        : codingRound
        ? {
            enabled: true,
            languages: codingRound.languages,
            difficulty: codingRound.difficulty,
            questionCount: 1,
            durationMinutes: codingRound.duration,
            topics: codingRound.topics,
            evaluationCriteria: codingRound.evaluation_criteria,
          }
        : null,
    };

    // Return the interview in this exact format when found:
    // { "interview": <interview record> }
    return NextResponse.json({
      interview: sanitizedInterview,
      codingRoundStatus: codingRound?.status || null,
    });
  } catch (error: any) {
    console.error('Error fetching interview details:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch interview' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ interview_id?: string; id?: string }> | { interview_id?: string; id?: string } }
) {
  try {
    const rawParams = await props.params;
    const interview_id = (rawParams?.interview_id || rawParams?.id || '')?.trim();
    if (!interview_id || !UUID_REGEX.test(interview_id)) {
      return NextResponse.json({ error: 'Invalid interview ID format' }, { status: 400 });
    }

    const ownership = await authServer.requireRecruiterInterviewOwnership(request, interview_id);
    if (!ownership.ok) {
      return ownership.response;
    }

    const { searchParams } = new URL(request.url);
    const userEmailParam = searchParams.get('userEmail');
    if (userEmailParam !== null) {
      const validatedQuery = DeleteQuerySchema.safeParse({ userEmail: userEmailParam });
      if (!validatedQuery.success) {
        return NextResponse.json(
          { error: 'Invalid userEmail query parameter' },
          { status: 400 }
        );
      }
      if (validatedQuery.data.userEmail && validatedQuery.data.userEmail.trim().toLowerCase() !== ownership.profile.email.toLowerCase()) {
        return NextResponse.json(
          { error: 'Forbidden: Supplied userEmail does not match authenticated recruiter.' },
          { status: 403 }
        );
      }
    }

    const cleanEmail = ownership.profile.email.trim().toLowerCase();

    // Execute deletion with strict server-side ownership verification
    const result = await dbService.deleteInterview(interview_id, cleanEmail);

    if (!result.success) {
      if (result.notFound) {
        return NextResponse.json(
          { error: 'Interview not found' },
          { status: 404 }
        );
      }
      if (result.unauthorized) {
        return NextResponse.json(
          { error: result.error || 'Unauthorized: You do not have permission to delete this interview.' },
          { status: 403 }
        );
      }
      return NextResponse.json(
        { error: result.error || 'Failed to delete interview' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, message: 'Interview deleted successfully.' });
  } catch (error: any) {
    console.error('Error deleting interview:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to delete interview' },
      { status: 500 }
    );
  }
}
