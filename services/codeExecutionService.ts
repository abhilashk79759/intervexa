import axios from 'axios';
import {
  CodingLanguage,
  CodingTestCase,
  ExecutionStatus,
  TestCaseExecutionResult,
} from '../types/coding';

/**
 * Judge0 Language IDs (Judge0 CE Standard)
 * - 71: Python (3.8.1)
 * - 62: Java (OpenJDK 13.0.1)
 * - 54: C++ (GCC 9.2.0)
 */
export const JUDGE0_LANGUAGE_IDS: Record<CodingLanguage, number> = {
  python: 71,
  java: 62,
  cpp: 54,
};

export interface SingleExecutionInput {
  language: CodingLanguage | 'javascript';
  sourceCode: string;
  stdin?: string;
  timeLimitSeconds?: number;
  memoryLimitMb?: number;
}

export interface SingleExecutionOutput {
  success: boolean;
  status: ExecutionStatus | string;
  statusId: number;
  stdout: string;
  stderr: string;
  compileOutput: string;
  executionTimeMs: number;
  memoryUsedKb: number;
  errorMessage?: string;
}

export interface TestSuiteExecutionResult {
  executionStatus: ExecutionStatus;
  passedTestCases: number;
  totalTestCases: number;
  averageTimeMs: number;
  maxMemoryKb: number;
  compileOutput: string | null;
  stderr: string | null;
  results: TestCaseExecutionResult[];
}

// In-memory rate limiting window per IP / user key (server protection)
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkExecutionRateLimit(
  identifier: string,
  maxRequests = 20,
  windowMs = 60_000
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const existing = rateLimitBuckets.get(identifier);

  if (!existing || now >= existing.resetAt) {
    rateLimitBuckets.set(identifier, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, retryAfterSeconds: 0 };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: 0,
  };
}

export function normalizeProgramOutput(output: string | null | undefined): string {
  if (!output) return '';
  return output
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

function encodeBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function decodeBase64(b64: string | null | undefined): string {
  if (!b64) return '';
  try {
    return Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return String(b64);
  }
}

function getJudge0Config() {
  const baseUrl = (process.env.JUDGE0_API_URL || 'https://ce.judge0.com').replace(/\/+$/, '');
  const apiKey = (process.env.JUDGE0_API_KEY || '').trim();
  const apiHost = (process.env.JUDGE0_API_HOST || '').trim();
  const authToken = (process.env.JUDGE0_AUTH_TOKEN || '').trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (apiKey) {
    if (apiHost || baseUrl.includes('rapidapi')) {
      headers['X-RapidAPI-Key'] = apiKey;
      headers['X-RapidAPI-Host'] = apiHost || 'judge0-ce.p.rapidapi.com';
    } else {
      headers['X-Auth-Token'] = apiKey;
    }
  }
  if (authToken) {
    headers['X-Auth-Token'] = authToken;
  }

  return { baseUrl, headers };
}

function mapJudge0Status(statusId: number, description?: string, memoryKb = 0, memoryLimitMb = 256): ExecutionStatus {
  if (memoryKb > memoryLimitMb * 1024) {
    return 'Memory Limit Exceeded';
  }
  switch (statusId) {
    case 3:
      return 'Accepted';
    case 4:
      return 'Wrong Answer';
    case 5:
      return 'Time Limit Exceeded';
    case 6:
      return 'Compilation Error';
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
      return 'Runtime Error';
    case 13:
    case 14:
      return 'Internal Error';
    default:
      if (description?.toLowerCase().includes('time limit')) return 'Time Limit Exceeded';
      if (description?.toLowerCase().includes('compilation')) return 'Compilation Error';
      return 'Runtime Error';
  }
}

/**
 * Executes candidate code inside an external sandboxed Judge0 environment.
 * NEVER executes untrusted candidate code on the Next.js application server.
 */
export async function executeInSandbox(input: SingleExecutionInput): Promise<SingleExecutionOutput> {
  if (typeof window !== 'undefined') {
    throw new Error('Code execution must only be invoked from protected server endpoints.');
  }

  const languageId = input.language === 'javascript' ? 63 : JUDGE0_LANGUAGE_IDS[input.language];
  if (!languageId) {
    return {
      success: false,
      status: 'Internal Error',
      statusId: 0,
      stdout: '',
      stderr: `Unsupported programming language: ${input.language}`,
      compileOutput: '',
      executionTimeMs: 0,
      memoryUsedKb: 0,
      errorMessage: `Unsupported language: ${input.language}`,
    };
  }

  if (!input.sourceCode || !input.sourceCode.trim()) {
    return {
      success: false,
      status: 'Compilation Error',
      statusId: 6,
      stdout: '',
      stderr: '',
      compileOutput: 'Source code cannot be empty.',
      executionTimeMs: 0,
      memoryUsedKb: 0,
      errorMessage: 'Source code cannot be empty.',
    };
  }

  if (input.sourceCode.length > 64 * 1024) {
    return {
      success: false,
      status: 'Compilation Error',
      statusId: 6,
      stdout: '',
      stderr: '',
      compileOutput: 'Source code exceeds maximum 64KB size limit.',
      executionTimeMs: 0,
      memoryUsedKb: 0,
      errorMessage: 'Source code exceeds 64KB limit.',
    };
  }

  const { baseUrl, headers } = getJudge0Config();
  const cpuTimeLimit = Math.min(10, Math.max(1, input.timeLimitSeconds || 2));
  const wallTimeLimit = Math.min(15, cpuTimeLimit * 3);
  const memoryLimitMb = Math.min(512, Math.max(64, input.memoryLimitMb || 256));

  try {
    const payload = {
      language_id: languageId,
      source_code: encodeBase64(input.sourceCode),
      stdin: encodeBase64(input.stdin || ''),
      cpu_time_limit: cpuTimeLimit,
      wall_time_limit: wallTimeLimit,
      memory_limit: memoryLimitMb * 1024,
      enable_network: false,
    };

    const response = await axios.post(
      `${baseUrl}/submissions?base64_encoded=true&wait=true`,
      payload,
      {
        headers,
        timeout: 20000,
      }
    );

    const data = response.data || {};
    const statusId = Number(data?.status?.id || 0);
    const statusDesc = String(data?.status?.description || '');
    const stdout = decodeBase64(data.stdout);
    const stderr = decodeBase64(data.stderr);
    const compileOutput = decodeBase64(data.compile_output);
    const message = decodeBase64(data.message);
    const executionTimeMs = Math.round((Number(data.time) || 0) * 1000);
    const memoryUsedKb = Math.round(Number(data.memory) || 0);

    const mappedStatus = mapJudge0Status(statusId, statusDesc, memoryUsedKb, memoryLimitMb);
    const combinedStderr = [stderr, message].filter(Boolean).join('\n').trim();

    return {
      success: statusId === 3 && mappedStatus === 'Accepted',
      status: mappedStatus,
      statusId,
      stdout,
      stderr: combinedStderr,
      compileOutput,
      executionTimeMs,
      memoryUsedKb,
      errorMessage: statusId !== 3 ? compileOutput || combinedStderr || statusDesc : undefined,
    };
  } catch (err: any) {
    const errMsg =
      err?.response?.data?.error ||
      err?.response?.data?.message ||
      err?.message ||
      'Unable to reach sandboxed code execution service.';

    return {
      success: false,
      status: 'Execution Service Unavailable',
      statusId: -1,
      stdout: '',
      stderr: errMsg,
      compileOutput: '',
      executionTimeMs: 0,
      memoryUsedKb: 0,
      errorMessage: `Sandbox execution unavailable: ${errMsg}`,
    };
  }
}

/**
 * Executes candidate code against all official test cases (sample + hidden).
 * Hidden test case inputs and expected outputs are stripped from the returned results
 * so candidates cannot inspect hidden test cases.
 */
export async function executeTestSuite(params: {
  language: SingleExecutionInput['language'];
  sourceCode: string;
  sampleCases: CodingTestCase[];
  hiddenCases: CodingTestCase[];
  timeLimitSeconds?: number;
  memoryLimitMb?: number;
  includeHiddenDetailsForRecruiter?: boolean;
}): Promise<TestSuiteExecutionResult> {
  const allCases: Array<{ tc: CodingTestCase; isHidden: boolean }> = [
    ...(params.sampleCases || []).map((tc) => ({ tc, isHidden: false })),
    ...(params.hiddenCases || []).map((tc) => ({ tc, isHidden: true })),
  ];

  const results: TestCaseExecutionResult[] = [];
  let passedCount = 0;
  let totalTimeMs = 0;
  let maxMemoryKb = 0;
  let firstCompileOutput: string | null = null;
  let firstStderr: string | null = null;
  let sawTimeout = false;
  let sawMemoryLimit = false;
  let sawRuntimeError = false;
  let sawServiceUnavailable = false;

  for (let i = 0; i < allCases.length; i++) {
    const { tc, isHidden } = allCases[i];

    // If compilation already failed on test case 0, don't waste execution quota repeating compilation
    if (firstCompileOutput) {
      results.push({
        test_case_index: i + 1,
        is_hidden: isHidden,
        passed: false,
        status: 'Compilation Error',
        ...(isHidden && !params.includeHiddenDetailsForRecruiter
          ? {}
          : {
              input: tc.input,
              expected_output: tc.expected_output,
              actual_output: '',
            }),
        execution_time_ms: 0,
        memory_used_kb: 0,
        error_message: 'Compilation failed',
      });
      continue;
    }

    const execRes = await executeInSandbox({
      language: params.language,
      sourceCode: params.sourceCode,
      stdin: tc.input,
      timeLimitSeconds: params.timeLimitSeconds,
      memoryLimitMb: params.memoryLimitMb,
    });

    totalTimeMs += execRes.executionTimeMs;
    maxMemoryKb = Math.max(maxMemoryKb, execRes.memoryUsedKb);

    if (execRes.status === 'Execution Service Unavailable') {
      sawServiceUnavailable = true;
      if (!firstStderr && execRes.stderr) firstStderr = execRes.stderr;
      results.push({
        test_case_index: i + 1,
        is_hidden: isHidden,
        passed: false,
        status: execRes.status,
        error_message: execRes.errorMessage,
      });
      continue;
    }

    if (execRes.status === 'Compilation Error') {
      firstCompileOutput = execRes.compileOutput || execRes.errorMessage || 'Compilation error';
      results.push({
        test_case_index: i + 1,
        is_hidden: isHidden,
        passed: false,
        status: 'Compilation Error',
        ...(isHidden && !params.includeHiddenDetailsForRecruiter
          ? {}
          : {
              input: tc.input,
              expected_output: tc.expected_output,
              actual_output: '',
            }),
        execution_time_ms: execRes.executionTimeMs,
        memory_used_kb: execRes.memoryUsedKb,
        error_message: firstCompileOutput,
      });
      continue;
    }

    if (execRes.status === 'Time Limit Exceeded') sawTimeout = true;
    if (execRes.status === 'Memory Limit Exceeded') sawMemoryLimit = true;
    if (execRes.status === 'Runtime Error') {
      sawRuntimeError = true;
      if (!firstStderr && execRes.stderr) firstStderr = execRes.stderr;
    }

    const normalizedActual = normalizeProgramOutput(execRes.stdout);
    const normalizedExpected = normalizeProgramOutput(tc.expected_output);
    const passed = execRes.success && normalizedActual === normalizedExpected;

    if (passed) {
      passedCount += 1;
    }

    const caseStatus = passed
      ? 'Accepted'
      : execRes.status === 'Accepted'
      ? 'Wrong Answer'
      : execRes.status;

    results.push({
      test_case_index: i + 1,
      is_hidden: isHidden,
      passed,
      status: caseStatus,
      ...(isHidden && !params.includeHiddenDetailsForRecruiter
        ? {}
        : {
            input: tc.input,
            expected_output: tc.expected_output,
            actual_output: execRes.stdout,
          }),
      execution_time_ms: execRes.executionTimeMs,
      memory_used_kb: execRes.memoryUsedKb,
      error_message: !passed && !isHidden ? execRes.errorMessage : !passed && isHidden ? caseStatus : undefined,
    });
  }

  let overallStatus: ExecutionStatus = 'Wrong Answer';
  if (sawServiceUnavailable && passedCount === 0) {
    overallStatus = 'Execution Service Unavailable';
  } else if (firstCompileOutput) {
    overallStatus = 'Compilation Error';
  } else if (allCases.length > 0 && passedCount === allCases.length) {
    overallStatus = 'Accepted';
  } else if (sawTimeout) {
    overallStatus = 'Time Limit Exceeded';
  } else if (sawMemoryLimit) {
    overallStatus = 'Memory Limit Exceeded';
  } else if (sawRuntimeError && passedCount === 0) {
    overallStatus = 'Runtime Error';
  } else if (passedCount > 0) {
    overallStatus = 'Partial Pass';
  }

  return {
    executionStatus: overallStatus,
    passedTestCases: passedCount,
    totalTestCases: allCases.length,
    averageTimeMs: allCases.length > 0 ? Math.round(totalTimeMs / allCases.length) : 0,
    maxMemoryKb,
    compileOutput: firstCompileOutput,
    stderr: firstStderr,
    results,
  };
}
