import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { dbService } from '../../../../services/dbService';
import {
  extractCandidateTokenFromRequest,
  validateCandidateCodingSessionAccess,
} from '../../../../services/codingSessionTokenService';
import {
  checkExecutionRateLimit,
  executeInSandbox,
  normalizeProgramOutput,
} from '../../../../services/codeExecutionService';
import { CodingLanguage, TestCaseExecutionResult } from '../../../../types/coding';

export const dynamic = 'force-dynamic';

const RunCodeSchema = z.object({
  interview_id: z.string().uuid('Invalid interview ID'),
  session_id: z.string().uuid().optional(),
  session_token: z.string().min(10).optional(),
  question_id: z.string().min(1, 'Question ID is required'),
  language: z.enum(['python', 'java', 'cpp']),
  source_code: z.string().min(1, 'Source code cannot be empty').max(65536, 'Code exceeds 64KB limit'),
  custom_input: z.string().max(16384).optional(),
  candidate_email: z.string().email().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = RunCodeSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Invalid run payload.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const {
      interview_id,
      session_id,
      session_token,
      question_id,
      language,
      source_code,
      custom_input,
      candidate_email,
    } = validation.data;

    const rawToken = extractCandidateTokenFromRequest(request, session_token);
    const access = await validateCandidateCodingSessionAccess({
      sessionId: session_id,
      interviewId: interview_id,
      rawToken,
      candidateEmail: candidate_email,
      requireActiveForMutation: true,
    });
    if (!access.ok) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const { round } = access;
    if (!round) {
      return NextResponse.json({ error: 'Coding round not found for this interview.' }, { status: 404 });
    }

    // Rate limiting
    const forwardedIp = request.headers.get('x-forwarded-for') || 'local';
    const rateKey = `run:${access.session.id}:${candidate_email || forwardedIp}:${interview_id}`;
    const rate = checkExecutionRateLimit(rateKey, 25, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Rate limit exceeded. Please wait ${rate.retryAfterSeconds}s before running again.` },
        { status: 429 }
      );
    }

    if (round.status === 'expired' || (round.expires_at && new Date(round.expires_at).getTime() < Date.now())) {
      return NextResponse.json({ error: 'Coding round timer has expired.' }, { status: 403 });
    }
    if (round.languages && !round.languages.includes(language as CodingLanguage)) {
      return NextResponse.json(
        { error: `Language "${language}" is not permitted for this interview.` },
        { status: 403 }
      );
    }

    const question = await dbService.getCodingQuestionById(question_id);
    if (!question || question.interview_id !== interview_id || question.coding_round_id !== round.id) {
      return NextResponse.json({ error: 'Coding question not found.' }, { status: 404 });
    }

    // Mode A: Custom stdin input execution
    if (custom_input !== undefined) {
      const execOut = await executeInSandbox({
        language,
        sourceCode: source_code,
        stdin: custom_input,
        timeLimitSeconds: question.time_limit_seconds,
        memoryLimitMb: question.memory_limit_mb,
      });

      return NextResponse.json({
        success: true,
        mode: 'custom_input',
        execution: execOut,
        sampleResults: [],
      });
    }

    // Mode B: Sample test cases execution ONLY (never exposes hidden test cases)
    const samples = question.sample_cases || [];
    const sampleResults: TestCaseExecutionResult[] = [];

    for (let i = 0; i < samples.length; i++) {
      const tc = samples[i];
      const execOut = await executeInSandbox({
        language,
        sourceCode: source_code,
        stdin: tc.input,
        timeLimitSeconds: question.time_limit_seconds,
        memoryLimitMb: question.memory_limit_mb,
      });

      const passed =
        execOut.success &&
        normalizeProgramOutput(execOut.stdout) === normalizeProgramOutput(tc.expected_output);

      sampleResults.push({
        test_case_index: i + 1,
        is_hidden: false,
        passed,
        status: passed ? 'Accepted' : execOut.status === 'Accepted' ? 'Wrong Answer' : execOut.status,
        input: tc.input,
        expected_output: tc.expected_output,
        actual_output: execOut.stdout,
        execution_time_ms: execOut.executionTimeMs,
        memory_used_kb: execOut.memoryUsedKb,
        error_message: execOut.compileOutput || execOut.stderr || execOut.errorMessage,
      });

      if (execOut.status === 'Compilation Error' || execOut.status === 'Execution Service Unavailable') {
        break;
      }
    }

    const first = sampleResults[0];
    return NextResponse.json({
      success: true,
      mode: 'sample_cases',
      sampleResults,
      passedSamples: sampleResults.filter((r) => r.passed).length,
      totalSamples: samples.length,
      compileOutput: first?.status === 'Compilation Error' ? first.error_message : null,
    });
  } catch (err: any) {
    console.error('[API /coding/run] Error:', err);
    return NextResponse.json({ error: err?.message || 'Code execution failed.' }, { status: 500 });
  }
}
