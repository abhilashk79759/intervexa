import { GoogleGenAI } from '@google/genai';
import { v4 as uuidv4 } from 'uuid';
import {
  CodingEvaluation,
  CodingEvaluationCriteria,
  CodingLanguage,
  CodingQuestion,
  CodingSubmission,
  DEFAULT_CODING_EVALUATION_CRITERIA,
} from '../types/coding';

export interface EvaluateCodingSubmissionParams {
  question: CodingQuestion;
  submission: CodingSubmission;
  criteria?: CodingEvaluationCriteria;
  jobPosition?: string;
}

function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function getPreferredModel(): string {
  return (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite-preview').trim();
}

interface GeminiCodeAnalysis {
  algorithm_identified: string;
  time_complexity: string;
  space_complexity: string;
  complexity_analysis: string;
  code_explanation: string;
  code_quality_feedback: string;
  ai_quality_score: number;
  strengths: string[];
  weaknesses: string[];
  improvement_suggestions: string[];
  follow_up_questions: string[];
}

async function analyzeCodeWithGemini(params: {
  question: CodingQuestion;
  submission: CodingSubmission;
  jobPosition: string;
}): Promise<GeminiCodeAnalysis | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey || apiKey.includes('your-gemini-api-key')) return null;

  const { question, submission, jobPosition } = params;
  const passRate =
    submission.total_test_cases > 0
      ? Math.round((submission.passed_test_cases / submission.total_test_cases) * 100)
      : 0;

  const prompt = `You are a Senior Staff Engineer conducting a coding evaluation for a ${jobPosition} candidate.

IMPORTANT GROUND TRUTH RULE:
The code HAS ALREADY BEEN EXECUTED inside a secure sandboxed execution engine.
You MUST treat the execution results below as objective fact. Do NOT claim the solution passed if test cases failed, and do NOT invent execution metrics.

PROBLEM:
Title: ${question.title}
Topic: ${question.topic}
Difficulty: ${question.difficulty}
Description: ${question.description}
Constraints: ${question.constraints}
Expected Optimal Behavior: ${question.expected_behavior}

CANDIDATE SUBMISSION:
Language: ${submission.language}
Source Code:
${submission.source_code}

MEASURED SANDBOX EXECUTION RESULTS (GROUND TRUTH):
- Execution Status: ${submission.execution_status}
- Passed Test Cases: ${submission.passed_test_cases} / ${submission.total_test_cases} (${passRate}%)
- Measured Average Execution Time: ${submission.execution_time} ms
- Measured Peak Memory: ${submission.memory_used} KB
${submission.compile_output ? `- Compiler Output: ${submission.compile_output}` : ''}
${submission.stderr ? `- Runtime Stderr: ${submission.stderr}` : ''}

YOUR TASK:
Analyze the candidate's submitted code (not test correctness, which is already measured) and return:
1. algorithm_identified: What algorithm / data structure approach the code uses (or "Incomplete / Non-compiling" if invalid).
2. time_complexity: Actual Big-O time complexity of the submitted code (e.g., "O(n)", "O(n^2)", "N/A (Compilation Error)").
3. space_complexity: Actual Big-O auxiliary space complexity (e.g., "O(n)", "O(1)").
4. complexity_analysis: Clear technical explanation of why the code has that time & space complexity and whether it meets constraints.
5. code_explanation: Concise summary of how the candidate's implementation works.
6. code_quality_feedback: Assessment of readability, naming, modularity, and edge-case handling.
7. ai_quality_score: Integer 0-100 reflecting code quality, algorithm efficiency, and edge-case design (must stay proportional to actual working logic).
8. strengths: 2-4 concrete observations.
9. weaknesses: 1-4 concrete gaps or bugs observed in the code.
10. improvement_suggestions: 2-4 actionable recommendations.
11. follow_up_questions: 3 specific voice-interview follow-up questions grounded directly in this candidate's submitted code (e.g., why they chose this data structure, complexity trade-offs, edge case handling, or debugging if it failed).

Respond strictly with valid JSON matching this schema with NO markdown backticks:
{
  "algorithm_identified": "...",
  "time_complexity": "...",
  "space_complexity": "...",
  "complexity_analysis": "...",
  "code_explanation": "...",
  "code_quality_feedback": "...",
  "ai_quality_score": 75,
  "strengths": ["..."],
  "weaknesses": ["..."],
  "improvement_suggestions": ["..."],
  "follow_up_questions": ["..."]
}`;

  const client = new GoogleGenAI({ apiKey });
  const modelsToTry = Array.from(
    new Set([
      getPreferredModel(),
      'gemini-3.1-flash-lite-preview',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ])
  );

  for (const model of modelsToTry) {
    try {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.15,
        },
      });
      const text = response.text?.trim();
      if (text) {
        const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        return {
          algorithm_identified: String(parsed.algorithm_identified || 'Standard Iterative Approach'),
          time_complexity: String(parsed.time_complexity || 'Not determined'),
          space_complexity: String(parsed.space_complexity || 'Not determined'),
          complexity_analysis: String(parsed.complexity_analysis || ''),
          code_explanation: String(parsed.code_explanation || ''),
          code_quality_feedback: String(parsed.code_quality_feedback || ''),
          ai_quality_score: Math.max(0, Math.min(100, Math.round(Number(parsed.ai_quality_score) || 50))),
          strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
          weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses.map(String) : [],
          improvement_suggestions: Array.isArray(parsed.improvement_suggestions)
            ? parsed.improvement_suggestions.map(String)
            : [],
          follow_up_questions: Array.isArray(parsed.follow_up_questions)
            ? parsed.follow_up_questions.map(String)
            : [],
        };
      }
    } catch (err) {
      console.warn(`[CodingEvaluationService] Gemini analysis failed on ${model}:`, err);
    }
  }

  return null;
}

function buildFallbackCodeAnalysis(
  question: CodingQuestion,
  submission: CodingSubmission
): GeminiCodeAnalysis {
  const code = submission.source_code || '';
  const passed = submission.passed_test_cases;
  const total = Math.max(1, submission.total_test_cases);
  const passRatio = passed / total;

  const isCompileErr = submission.execution_status === 'Compilation Error';
  const isTimeout = submission.execution_status === 'Time Limit Exceeded';
  const isRuntimeErr = submission.execution_status === 'Runtime Error';

  let algorithm = 'Iterative / Standard Control Flow';
  if (/dict|unordered_map|HashMap|Map|set\(|HashSet/i.test(code)) {
    algorithm = 'Hash-based Lookup / Set Indexing';
  } else if (/dp\[|memo|cache/i.test(code)) {
    algorithm = 'Dynamic Programming / Memoization';
  } else if (/mid\s*=|binary/i.test(code)) {
    algorithm = 'Binary Search / Divide & Conquer';
  } else if (/while\s+.*<|left.*right/i.test(code)) {
    algorithm = 'Two Pointers / Sliding Window';
  }

  const timeComplexity = isCompileErr
    ? 'N/A (Compilation Error)'
    : isTimeout
    ? 'Exceeded Time Limit (likely quadratic or unoptimized loop)'
    : 'Estimated from measured runtime — verify asymptotically';

  const spaceComplexity = /dict|HashMap|unordered_map|vector|ArrayList|\[\s*0\s*\]\s*\*/i.test(code)
    ? 'O(N) auxiliary storage detected'
    : 'O(1) - O(N) depending on input buffers';

  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const suggestions: string[] = [];

  if (passed === total && total > 0) {
    strengths.push(`Passed all ${total}/${total} official test cases cleanly.`);
  } else if (passed > 0) {
    strengths.push(`Passed ${passed} out of ${total} test cases.`);
  }

  if (code.split('\n').length >= 5 && !isCompileErr) {
    strengths.push(`Submitted structured ${submission.language.toUpperCase()} implementation.`);
  }

  if (isCompileErr) {
    weaknesses.push(`Compilation failed: ${submission.compile_output || 'Syntax/type error.'}`);
    suggestions.push('Fix syntax or type compilation errors and verify with sample test cases before submitting.');
  } else if (isTimeout) {
    weaknesses.push('Solution exceeded the sandbox CPU time limit on larger or edge test cases.');
    suggestions.push(`Optimize asymptotic complexity toward ${question.expected_behavior}.`);
  } else if (isRuntimeErr) {
    weaknesses.push(`Runtime error encountered: ${submission.stderr || 'Check bounds and null handling.'}`);
    suggestions.push('Add explicit bounds checking and guard against empty or malformed stdin.');
  } else if (passed < total) {
    weaknesses.push(`Failed ${total - passed} test case(s), likely edge cases or boundary conditions.`);
    suggestions.push('Test empty inputs, duplicate values, negative numbers, and maximum constraint bounds.');
  }

  if (suggestions.length === 0) {
    suggestions.push('Consider discussing space-time trade-offs and alternative approaches during follow-up.');
  }

  const followUps: string[] = isCompileErr
    ? [
        `Your ${submission.language} submission for "${question.title}" encountered a compilation error. Can you walk me through the approach you intended to implement?`,
        `How would you handle the input parsing and core algorithm for ${question.title} if you had a few more minutes?`,
      ]
    : [
        `In your solution for "${question.title}", why did you choose this ${algorithm} approach over alternative data structures?`,
        `What is the exact time and space complexity of your submitted solution, and how would it behave if the input size scaled 100x?`,
        passed < total
          ? `Your solution passed ${passed} of ${total} test cases. Which edge cases do you think might have caused the remaining cases to fail?`
          : `What edge cases did you explicitly guard against—for example, empty inputs or boundary values—and could you solve this with a different trade-off?`,
      ];

  return {
    algorithm_identified: isCompileErr ? 'Incomplete (Compilation Error)' : algorithm,
    time_complexity: timeComplexity,
    space_complexity: spaceComplexity,
    complexity_analysis: `Measured sandbox runtime: ${submission.execution_time} ms, peak memory: ${submission.memory_used} KB across ${total} test cases.`,
    code_explanation: `Submitted ${submission.language} solution with ${code.split('\n').length} lines targeting "${question.title}".`,
    code_quality_feedback: `Measured functional pass rate is ${Math.round(passRatio * 100)}%.`,
    ai_quality_score: Math.round(passRatio * 85 + (code.trim().length > 40 ? 15 : 0)),
    strengths,
    weaknesses,
    improvement_suggestions: suggestions,
    follow_up_questions: followUps,
  };
}

/**
 * Evaluates a coding submission strictly anchoring correctness on real sandbox execution
 * while using Gemini AI for qualitative explanation, complexity analysis, and follow-up prompts.
 */
export async function evaluateCodingSubmission(
  params: EvaluateCodingSubmissionParams
): Promise<CodingEvaluation> {
  const {
    question,
    submission,
    criteria = DEFAULT_CODING_EVALUATION_CRITERIA,
    jobPosition = 'Software Engineer',
  } = params;

  const total = Math.max(1, submission.total_test_cases);
  const passed = Math.max(0, Math.min(total, submission.passed_test_cases));
  const measuredCorrectnessScore = Math.round((passed / total) * 100);

  const geminiAnalysis =
    (await analyzeCodeWithGemini({ question, submission, jobPosition })) ||
    buildFallbackCodeAnalysis(question, submission);

  // Anchor final score to actual execution results so broken/non-compiling code cannot score high
  const correctnessRatio = (criteria.correctnessWeight || 50) / 100;
  const remainingRatio = Math.max(0, 1 - correctnessRatio);

  let rawWeighted =
    measuredCorrectnessScore * correctnessRatio +
    geminiAnalysis.ai_quality_score * remainingRatio;

  // Hard correctness guard: if 0 test cases passed, cap total score at 25/100
  if (passed === 0) {
    rawWeighted = Math.min(25, rawWeighted);
  } else if (passed < total) {
    // Partial pass cannot exceed pass-rate + 15 points
    rawWeighted = Math.min(measuredCorrectnessScore + 15, rawWeighted);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(rawWeighted)));

  const correctnessFeedback =
    submission.execution_status === 'Execution Service Unavailable'
      ? 'Sandbox execution service could not be reached; no test cases were verified.'
      : submission.execution_status === 'Compilation Error'
      ? `Compilation Error: ${submission.compile_output || 'Code failed to compile.'}`
      : `Passed ${passed} of ${total} official test cases (${measuredCorrectnessScore}%). Status: ${submission.execution_status}.`;

  return {
    id: uuidv4(),
    submission_id: submission.id,
    coding_round_id: submission.coding_round_id,
    question_id: question.id,
    score: finalScore,
    measured_correctness_score: measuredCorrectnessScore,
    ai_quality_score: geminiAnalysis.ai_quality_score,
    correctness_feedback: correctnessFeedback,
    algorithm_identified: geminiAnalysis.algorithm_identified,
    time_complexity: geminiAnalysis.time_complexity,
    space_complexity: geminiAnalysis.space_complexity,
    complexity_analysis: geminiAnalysis.complexity_analysis,
    code_quality_feedback: geminiAnalysis.code_quality_feedback,
    strengths: geminiAnalysis.strengths,
    weaknesses: geminiAnalysis.weaknesses,
    improvement_suggestions: geminiAnalysis.improvement_suggestions,
    follow_up_questions: geminiAnalysis.follow_up_questions,
    code_explanation: geminiAnalysis.code_explanation,
    created_at: new Date().toISOString(),
  };
}
