import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { generateCodingQuestions } from '../../../../services/codingQuestionService';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { CODING_TOPICS, CodingLanguage } from '../../../../types/coding';

export const dynamic = 'force-dynamic';

const GenerateCodingSchema = z.object({
  jobPosition: z.string().min(2, 'Job position is required'),
  jobDescription: z.string().min(10, 'Job description is required'),
  requiredSkills: z.array(z.string()).optional().default([]),
  experienceLevel: z.string().optional().default('Mid-Level'),
  difficulty: z.enum(['Easy', 'Medium', 'Hard']).default('Medium'),
  topics: z.array(z.string()).optional().default(['Arrays', 'Hashing']),
  languages: z.array(z.enum(['python', 'java', 'cpp'])).min(1).default(['python', 'java', 'cpp']),
  questionCount: z.number().int().min(1).max(3).default(1),
  customTestCases: z
    .array(
      z.object({
        id: z.string().optional(),
        input: z.string(),
        expected_output: z.string(),
        explanation: z.string().optional(),
        is_hidden: z.boolean().optional(),
      })
    )
    .optional()
    .default([]),
  interview_id: z.string().uuid().optional(),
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

    const validation = GenerateCodingSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Validation failed';
      return NextResponse.json({ error: msg, details: validation.error.format() }, { status: 400 });
    }

    const data = validation.data;
    if (data.interview_id) {
      const ownership = await authServer.requireRecruiterInterviewOwnership(request, data.interview_id);
      if (!ownership.ok) {
        return ownership.response;
      }
    }
    const customCases = (data.customTestCases || []).map((tc, idx) => ({
      id: tc.id || `custom-${idx + 1}`,
      input: tc.input,
      expected_output: tc.expected_output,
      explanation: tc.explanation,
      is_hidden: tc.is_hidden !== false,
    }));

    const { questions, provider } = await generateCodingQuestions({
      jobPosition: data.jobPosition,
      jobDescription: data.jobDescription,
      requiredSkills: data.requiredSkills,
      experienceLevel: data.experienceLevel,
      difficulty: data.difficulty,
      topics: data.topics.length > 0 ? data.topics : [CODING_TOPICS[0]],
      languages: data.languages as CodingLanguage[],
      questionCount: data.questionCount,
      customTestCases: customCases,
    });

    if (data.interview_id) {
      const round = await dbService.getCodingRoundByInterviewId(data.interview_id);
      if (round) {
        const attached = questions.map((q, idx) => ({
          ...q,
          coding_round_id: round.id,
          interview_id: data.interview_id!,
          order_index: idx,
        }));
        await dbService.saveCodingQuestions(attached);
      }
    }

    return NextResponse.json({
      success: true,
      provider,
      questions,
    });
  } catch (err: any) {
    console.error('[API /coding/generate] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to generate coding questions.' },
      { status: 500 }
    );
  }
}
