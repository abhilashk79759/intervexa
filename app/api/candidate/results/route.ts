import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import {
  PRACTICE_INTERVIEW_ID,
  PRACTICE_OWNER_EMAIL,
} from '../../../../services/interviewSessionTokenService';
import { z } from 'zod';
import { getCodingStore } from '../../../../services/candidateCodingEligibility';
import { buildCompletionEvaluation } from '../../../../services/completionEvaluation';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const CandidateResultsQuerySchema = z.object({
  email: z.string().email('Valid email is required').optional(),
});

export async function GET(request: NextRequest) {
  try {
    const authRes = await authServer.requireAuthenticatedUser(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const { searchParams } = new URL(request.url);
    const emailParam = searchParams.get('email');

    if (emailParam !== null) {
      const validation = CandidateResultsQuerySchema.safeParse({ email: emailParam });
      if (!validation.success) {
        return NextResponse.json({ error: 'Valid email parameter is required' }, { status: 400 });
      }
      if (validation.data.email && validation.data.email.trim().toLowerCase() !== authRes.profile.email.toLowerCase()) {
        return NextResponse.json(
          { error: 'Forbidden: You can only access your own interview results.' },
          { status: 403 }
        );
      }
    }

    const cleanEmail = authRes.profile.email.trim().toLowerCase();
    const results = await dbService.getResultsByCandidateEmail(cleanEmail);
    const interviewIds = [...new Set(results.map(result => result.interview_id).filter(Boolean))];
    const loadEligibility = async () => {
      const eligibility = new Map<string, { status: string; score: number | null }>();
      if (!interviewIds.length) return eligibility;
      try {
        const { data } = await getCodingStore().select('interview_id,status,score')
          .eq('candidate_id', authRes.authUser.id).in('interview_id', interviewIds);
        for (const row of data || []) eligibility.set(row.interview_id, { status: row.status, score: row.score });
      } catch {
        // Historical voice reports remain available independently of the eligibility store.
      }
      return eligibility;
    };

    const loadLegacyCoding = async (interviewId: string) => {
      const round = await dbService.getCodingRoundByInterviewId(interviewId);
      if (!round) return null;
      const [submissions, evaluations, session] = await Promise.all([
        dbService.getCodingSubmissionsByRoundId(round.id),
        dbService.getCodingEvaluationsByRoundId(round.id),
        dbService.getCodingSessionByInterview(interviewId, cleanEmail),
      ]);
      return { round, submissionsCount: submissions.length, score: evaluations[0]?.score ?? null, session };
    };

    const [eligibilityByInterview, legacyCodingByInterview] = await Promise.all([
      loadEligibility(),
      Promise.all(interviewIds.map(async id => [id, await loadLegacyCoding(id)] as const)).then(entries => new Map(entries)),
    ]);

    // Enrich with coding round status & respect score privacy
    const sanitizedResults = results.map((r) => {
        const isCandidateRecord = (r.email || '').toLowerCase() === cleanEmail;
        const isRecruiterOwner = (r.userEmail || '').toLowerCase() === cleanEmail;
        const isPracticeInterview =
          r.interview_id === PRACTICE_INTERVIEW_ID ||
          (r.userEmail || '').trim().toLowerCase() === PRACTICE_OWNER_EMAIL;
        const hasDecision = r.decision === 'selected' || r.decision === 'rejected';
        const codingEligibility = eligibilityByInterview.get(r.interview_id);

        const legacyCoding = legacyCodingByInterview.get(r.interview_id);
        const codingRound = legacyCoding?.round;
        const codingSession = legacyCoding?.session;

        const codingMeta = legacyCoding && codingRound
          ? {
              enabled: true,
              roundId: codingRound.id,
              sessionId: codingSession?.id || null,
              codingUrl: codingSession?.coding_url || null,
              status: codingRound.status,
              difficulty: codingRound.difficulty,
              durationMinutes: codingRound.duration,
              languages: codingRound.languages,
              remainingSeconds:
                codingRound.status === 'active' && codingRound.expires_at
                  ? Math.max(0, Math.floor((new Date(codingRound.expires_at).getTime() - Date.now()) / 1000))
                  : codingRound.status === 'pending'
                  ? codingRound.duration * 60
                  : 0,
              submissionsCount: legacyCoding.submissionsCount,
              codingScore:
                isRecruiterOwner || hasDecision || codingRound.evaluation_criteria?.showFeedbackToCandidate
                  ? legacyCoding.score
                  : null,
            }
          : null;

        if (isCandidateRecord && !isRecruiterOwner && !hasDecision && !isPracticeInterview) {
          return {
            ...r,
            codingEligibility,
            scores: {
              overall: 0,
              technical: 0,
              communication: 0,
              problem_solving: 0,
              experience: 0,
              completion_evaluation: buildCompletionEvaluation(codingEligibility?.score ?? null, null, 'technical_error', 'legacy_unavailable'),
            },
            recommendations:
              'A verified score is unavailable for this interview.',
            recruiter_notes: undefined,
            isUnderReview: true,
            codingMeta,
          };
        }
        return {
          ...r,
          codingEligibility,
          codingMeta,
        };
    });

    return NextResponse.json(
      {
        success: true,
        results: sanitizedResults,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching candidate results:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to fetch candidate results' },
      { status: 500 }
    );
  }
}
