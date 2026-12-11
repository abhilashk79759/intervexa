import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { generateCodingQuestions } from '../../../../services/codingQuestionService';
import { Interview, InterviewType } from '../../../../types/database';
import { CodingRoundConfig, DEFAULT_CODING_EVALUATION_CRITERIA } from '../../../../types/coding';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { normalizeInterviewDuration } from '../../../../types/interviewDuration';

export const dynamic = 'force-dynamic';

const CreateInterviewSchema = z.object({
  // Recruiter identifiers
  userId: z.string().nullish(),
  recruiterId: z.string().nullish(),
  userEmail: z.string().email('Valid email is required').nullish(),
  email: z.string().email('Valid email is required').nullish(),

  // Job metadata (accepts jobPosition or jobTitle, companyName, experienceLevel)
  jobPosition: z.string().nullish(),
  jobTitle: z.string().nullish(),
  companyName: z.string().nullish(),
  experienceLevel: z.string().nullish(),
  jobDescription: z.string().nullish(),

  // Configuration
  duration: z.string().nullish(),
  type: z.enum(['Technical', 'Behavioral', 'Experience', 'Problem-Solving', 'Leadership']).nullish(),
  interviewType: z.enum(['Technical', 'Behavioral', 'Experience', 'Problem-Solving', 'Leadership']).nullish(),

  // Questions (accepts questionList or questions)
  questionList: z.array(z.any()).nullish(),
  questions: z.array(z.any()).nullish(),

  // Resume analysis fields (all optional, can safely be null or undefined)
  resumeFilename: z.string().nullish(),
  resumeUrl: z.string().nullish(),
  resumeAnalysis: z.any().nullish(),
  resumeMatch: z.any().nullish(),

  // Optional client-specified UUID / Idempotency Key
  interviewId: z.string().uuid('Invalid interview UUID format').nullish(),
  interview_id: z.string().uuid('Invalid interview UUID format').nullish(),
  idempotencyKey: z.string().nullish(),

  // Optional Coding Interview Module Configuration
  codingEnabled: z.boolean().nullish(),
  coding_enabled: z.boolean().nullish(),
  codingConfig: z.any().nullish(),
  coding_config: z.any().nullish(),
});

export async function POST(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = CreateInterviewSchema.safeParse(rawBody);
    if (!validation.success) {
      const firstIssue = validation.error.issues?.[0];
      const fieldPath = firstIssue?.path?.join('.') || 'input';
      const firstError = firstIssue?.message || `Invalid value for ${fieldPath}`;
      return NextResponse.json({ error: firstError, details: validation.error.format() }, { status: 400 });
    }

    const data = validation.data;

    // 1. Validate recruiter identity against verified server session (never trust spoofed email/userId)
    const suppliedEmail = (data.userEmail || data.email || '').trim().toLowerCase();
    const userEmail = authRes.profile.email.trim().toLowerCase();
    if (suppliedEmail && suppliedEmail !== userEmail) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied userEmail does not match authenticated recruiter.' },
        { status: 403 }
      );
    }

    const suppliedUserId = (data.userId || data.recruiterId || '').trim();
    if (suppliedUserId && suppliedUserId !== authRes.profile.id) {
      return NextResponse.json(
        { error: 'Forbidden: Supplied userId does not match authenticated recruiter.' },
        { status: 403 }
      );
    }

    // 2. Validate & normalize job position / title
    const jobPosition = (data.jobPosition || data.jobTitle || '').trim();
    if (!jobPosition || jobPosition.length < 2) {
      return NextResponse.json({ error: 'Job position must be at least 2 characters.' }, { status: 400 });
    }

    // 3. Validate & normalize job description
    const jobDescription = (data.jobDescription || '').trim();
    if (!jobDescription || jobDescription.length < 10) {
      return NextResponse.json({ error: 'Job description must be at least 10 characters.' }, { status: 400 });
    }

    // 4. Validate & normalize questions
    const questionList = data.questionList || data.questions || [];
    if (!Array.isArray(questionList) || questionList.length === 0) {
      return NextResponse.json({ error: 'At least one interview question is required.' }, { status: 400 });
    }

    // 5. Normalize optional configuration & resume fields
    const duration = normalizeInterviewDuration(data.duration);
    if (duration === null) {
      return NextResponse.json({ error: 'Interview time must be 30, 45, 60, 90, or 120 minutes.' }, { status: 400 });
    }
    const type = (data.type || data.interviewType || 'Technical') as InterviewType;
    const userId = data.userId || data.recruiterId || undefined;
    const resumeFilename = data.resumeFilename || undefined;
    const resumeUrl = data.resumeUrl || undefined;
    const resumeAnalysis = data.resumeAnalysis || undefined;
    const resumeMatch = data.resumeMatch || undefined;
    const companyName = data.companyName || undefined;
    const experienceLevel = data.experienceLevel || undefined;
    const rawCodingConfig = (data.codingConfig || data.coding_config || null) as CodingRoundConfig | null;
    const codingEnabled = Boolean(data.codingEnabled ?? data.coding_enabled ?? rawCodingConfig?.enabled);
    if (codingEnabled && !rawCodingConfig) {
      return NextResponse.json(
        { error: 'codingConfig is required when codingEnabled is true.' },
        { status: 400 }
      );
    }
    const codingConfig: CodingRoundConfig | null = codingEnabled
      ? {
          enabled: true,
          languages:
            Array.isArray(rawCodingConfig?.languages) && rawCodingConfig.languages.length > 0
              ? rawCodingConfig.languages
              : ['python', 'java', 'cpp'],
          difficulty: rawCodingConfig?.difficulty || 'Medium',
          questionCount: Math.max(1, Math.min(3, Number(rawCodingConfig?.questionCount) || 1)),
          durationMinutes: Math.max(10, Math.min(120, Number(rawCodingConfig?.durationMinutes) || 30)),
          topics:
            Array.isArray(rawCodingConfig?.topics) && rawCodingConfig.topics.length > 0
              ? rawCodingConfig.topics
              : ['Arrays', 'Hashing'],
          triggerMode: rawCodingConfig?.triggerMode || 'after_technical',
          triggerAfterQuestions: rawCodingConfig?.triggerAfterQuestions || undefined,
          customTestCases: Array.isArray(rawCodingConfig?.customTestCases)
            ? rawCodingConfig.customTestCases
            : undefined,
          evaluationCriteria:
            rawCodingConfig?.evaluationCriteria || DEFAULT_CODING_EVALUATION_CRITERIA,
          finalWeights: rawCodingConfig?.finalWeights,
          questions: Array.isArray(rawCodingConfig?.questions) ? rawCodingConfig.questions : undefined,
        }
      : null;

    // 6. Verify existing authenticated recruiter profile (never auto-provision 5 free credits)
    const userProfile =
      (await dbService.findExistingUserReadOnly({ id: authRes.profile.id, email: userEmail })) ||
      authRes.profile;
    if (!userProfile) {
      return NextResponse.json(
        { error: 'Recruiter profile not found in public.users.' },
        { status: 404 }
      );
    }

    // 7. Verify recruiter has at least 1 credit available before pipeline creation
    if (userProfile.credits < 1) {
      return NextResponse.json(
        {
          error: 'Insufficient credits. 1 credit required to create an interview pipeline.',
          credits: userProfile.credits,
        },
        { status: 402 }
      );
    }

    // 8. Generate genuine RFC 4122 v4 UUID for interview_id
    const generatedId = data.interviewId || data.interview_id || crypto.randomUUID();
    const idempotencyKey = data.idempotencyKey || request.headers.get('x-idempotency-key') || `create_iv_${generatedId}`;

    // 9. Prepare coding round & DSA questions BEFORE database write or credit deduction
    let preparedCodingRound: any = null;
    let preparedCodingQuestions: any[] = [];
    if (codingEnabled && codingConfig) {
      const roundId = uuidv4();
      preparedCodingRound = {
        id: roundId,
        interview_id: generatedId,
        status: 'pending' as const,
        difficulty: codingConfig.difficulty,
        languages: codingConfig.languages,
        topics: codingConfig.topics,
        duration: codingConfig.durationMinutes,
        trigger_mode: codingConfig.triggerMode || 'after_technical',
        trigger_after_questions: codingConfig.triggerAfterQuestions || 3,
        evaluation_criteria: codingConfig.evaluationCriteria,
        final_weights: codingConfig.finalWeights,
        created_at: new Date().toISOString(),
      };

      let questionsToSave =
        codingConfig.questions && codingConfig.questions.length > 0 ? codingConfig.questions : null;
      if (!questionsToSave) {
        const generated = await generateCodingQuestions({
          jobPosition,
          jobDescription,
          experienceLevel,
          difficulty: codingConfig.difficulty,
          topics: codingConfig.topics,
          languages: codingConfig.languages,
          questionCount: codingConfig.questionCount,
          customTestCases: codingConfig.customTestCases,
        });
        questionsToSave = generated.questions;
      }

      preparedCodingQuestions = questionsToSave.map((q, idx) => ({
        ...q,
        id: q.id || uuidv4(),
        coding_round_id: roundId,
        interview_id: generatedId,
        order_index: idx,
      }));
    }

    // 10. Persist interview + coding_rounds + coding_questions FIRST, verify persistence,
    // and deduct 1 credit ONLY after successful persistence (transactional / idempotent)
    const result = await dbService.createInterviewAndDeductCreditAtomic({
      interview: {
        interview_id: generatedId,
        userEmail,
        jobPosition,
        jobDescription,
        duration,
        type,
        questionList,
        credit_deducted: true,
        resume_filename: resumeFilename,
        resume_url: resumeUrl,
        resume_analysis: resumeAnalysis,
        resume_match: resumeMatch,
        company_name: companyName,
        experience_level: experienceLevel,
        coding_enabled: codingEnabled,
        coding_config: codingConfig,
        interview_stage: 'INTRODUCTION',
      },
      codingRound: preparedCodingRound,
      codingQuestions: preparedCodingQuestions,
      idempotencyKey,
      userId: userProfile.id,
    });

    if (!result.success || !result.interview) {
      const errMsg = result.error || 'Failed to create interview.';
      const isCreditIssue = errMsg.toLowerCase().includes('credit') && !errMsg.toLowerCase().includes('rolled back');
      const isDbSchemaOrServerErr =
        errMsg.toLowerCase().includes('database') ||
        errMsg.toLowerCase().includes('coding_rounds') ||
        errMsg.toLowerCase().includes('schema') ||
        errMsg.toLowerCase().includes('persist');
      return NextResponse.json(
        {
          error: errMsg,
          credits: result.remainingCredits,
        },
        { status: isCreditIssue ? 402 : isDbSchemaOrServerErr ? 500 : 400 }
      );
    }

    const created = result.interview;
    const actualInterviewId = created.interview_id || generatedId;
    const codingRound = result.codingRound || preparedCodingRound;

    // 11. Construct shareable public link using actual database UUID
    const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const forwardedProto = request.headers.get('x-forwarded-proto') || 'https';
    const requestOrigin = request.headers.get('origin') || (forwardedHost ? `${forwardedProto}://${forwardedHost}` : '');
    const origin =
      requestOrigin ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'http://localhost:3000';
    const interviewLink = `${origin}/interview/${actualInterviewId}`;

    return NextResponse.json({
      success: true,
      interview: created,
      interviewLink,
      remainingCredits: result.remainingCredits,
      codingEnabled,
      codingRound,
    });
  } catch (error: any) {
    console.error('Error in /api/interview/create:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
