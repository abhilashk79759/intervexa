import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured, getServiceSupabase } from '../../../../services/supabaseClient';
import {
  PRACTICE_INTERVIEW_ID,
  PRACTICE_OWNER_EMAIL,
} from '../../../../services/interviewSessionTokenService';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest) {
  try {
    let interviewId: string | null = null;

    if (isSupabaseConfigured()) {
      const client = getServiceSupabase();
      if (client) {
        // Look up ONLY an existing designated read-only practice template (never expose recruiter interviews
        // and never create demo recruiter accounts or mutate database rows on unauthenticated GET).
        const { data, error } = await client
          .from('interviews')
          .select('interview_id')
          .eq('useremail', PRACTICE_OWNER_EMAIL)
          .eq('jobposition', 'Full Stack Engineer (Practice)')
          .order('created_at', { ascending: false })
          .limit(1);

        if (!error && data && data.length > 0 && data[0].interview_id) {
          interviewId = data[0].interview_id;
        }
      }
    }

    return NextResponse.json({
      success: true,
      interviewId: interviewId || PRACTICE_INTERVIEW_ID,
    });
  } catch (error: any) {
    console.error('Error getting practice interview:', error);
    return NextResponse.json({
      success: true,
      interviewId: PRACTICE_INTERVIEW_ID,
    });
  }
}
