import { DEFAULT_INTERVIEW_DURATION } from '../../../types/interviewDuration';
import { NextRequest, NextResponse } from 'next/server';
import { authServer } from '../../../services/authServer';
import { generateInterviewQuestions } from '../../../services/openRouterService';
import { generatePersonalizedInterviewQuestions, matchJobAndResume } from '../../../services/resumeService';
import { extractKeywordsTFIDF, extractTechnicalSkills, extractJobContext } from '../../../services/mlService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const AIModelSchema = z.object({
  interview_id: z.string().uuid('Invalid interview UUID format').optional(),
  userEmail: z.string().email().optional(),
  userId: z.string().optional(),
  recruiterId: z.string().optional(),
  jobPosition: z.string().min(1, 'Job position is required'),
  jobDescription: z.string().min(1, 'Job description is required'),
  duration: z.string().optional().default(DEFAULT_INTERVIEW_DURATION),
  type: z.string().optional().default('Technical'),
  candidateProfile: z.any().optional(),
  jobResumeMatch: z.any().optional(),
  questionCount: z.union([z.number(), z.string()]).optional(),
});

/**
 * AI Question Generation Engine (IntelliInterview)
 * Restricted to authenticated recruiters/admins (and owning recruiter when interview_id is specified).
 */
export async function POST(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Job position and description are required.' }, { status: 400 });
    }

    const validation = AIModelSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Job position and description are required.' },
        { status: 400 }
      );
    }

    const {
      interview_id,
      userEmail,
      userId,
      recruiterId,
      jobPosition,
      jobDescription,
      duration,
      type,
      candidateProfile,
      jobResumeMatch,
      questionCount,
    } = validation.data;

    if (userEmail && userEmail.trim().toLowerCase() !== authRes.profile.email.trim().toLowerCase()) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied userEmail does not match authenticated recruiter.' },
        { status: 403 }
      );
    }

    const suppliedId = (userId || recruiterId || '').trim();
    if (suppliedId && suppliedId !== authRes.profile.id) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied userId does not match authenticated recruiter.' },
        { status: 403 }
      );
    }

    if (interview_id) {
      const ownership = await authServer.requireRecruiterInterviewOwnership(request, interview_id);
      if (!ownership.ok) {
        return ownership.response;
      }
    }

    // Phase 1: NLP Feature Mining & Context Extraction
    const extractedKeywords = extractKeywordsTFIDF(jobDescription, 8);
    const extractedSkills = extractTechnicalSkills(`${jobPosition} ${jobDescription}`);
    const jobContext = extractJobContext(jobDescription);

    let questions;
    let isPersonalized = false;
    let finalJobResumeMatch = jobResumeMatch;

    // OPTION 2: Resume-based personalized flow
    if (candidateProfile) {
      if (!finalJobResumeMatch) {
        finalJobResumeMatch = matchJobAndResume(candidateProfile, jobDescription);
      }
      questions = await generatePersonalizedInterviewQuestions({
        jobPosition,
        jobDescription,
        duration: duration || DEFAULT_INTERVIEW_DURATION,
        type: type || 'Technical',
        questionCount: questionCount ? Number(questionCount) : undefined,
        candidateProfile,
        jobResumeMatch: finalJobResumeMatch,
      });
      isPersonalized = true;
    } else {
      // OPTION 1: Standard flow with NLP job extraction
      questions = await generateInterviewQuestions({
        jobPosition,
        jobDescription,
        duration: duration || DEFAULT_INTERVIEW_DURATION,
        type: type || 'Technical',
      });
    }

    return NextResponse.json({
      success: true,
      questions,
      isPersonalized,
      jobResumeMatch: finalJobResumeMatch || null,
      nlpAnalysis: {
        extractedKeywords,
        extractedSkills,
        responsibilities: jobContext.responsibilities,
        requiredSkills: jobContext.requiredSkills,
        preferredSkills: jobContext.preferredSkills,
        taxonomy: jobContext.taxonomy,
        totalTokensAnalyzed: jobDescription.split(/\s+/).length,
        algorithm: isPersonalized
          ? 'Intelligent Resume + Job Description Fusion'
          : 'TF-IDF Salience + OpenRouter LLM Synthesis',
      },
    });
  } catch (error: any) {
    console.error('Error generating questions in ML Based Mock Interview System:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to generate questions' },
      { status: 500 }
    );
  }
}
