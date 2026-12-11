import { GoogleGenAI } from '@google/genai';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import {
  CodingDifficulty,
  CodingLanguage,
  CodingQuestion,
  CodingTestCase,
  PublicCodingQuestion,
  CODING_TOPICS,
} from '../types/coding';
import { extractTechnicalSkills } from './mlService';

export interface GenerateCodingQuestionsParams {
  jobPosition: string;
  jobDescription: string;
  requiredSkills?: string[];
  experienceLevel?: string;
  difficulty: CodingDifficulty;
  topics: string[];
  languages: CodingLanguage[];
  questionCount: number;
  customTestCases?: CodingTestCase[];
}

function getGeminiApiKey(): string {
  if (process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY.trim();
  }
  return '';
}

function getPreferredGeminiModel(): string {
  return (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite-preview').trim();
}

export function sanitizeQuestionForCandidate(question: CodingQuestion): PublicCodingQuestion {
  const { hidden_test_cases, expected_behavior: _expectedBehavior, ...rest } = question;
  return {
    ...rest,
    sample_cases: (question.sample_cases || []).map((tc) => ({
      ...tc,
      is_hidden: false,
    })),
    hidden_test_case_count: Array.isArray(hidden_test_cases) ? hidden_test_cases.length : 0,
  };
}

export function buildDefaultStarterCode(title: string, inputFormat: string): Record<CodingLanguage, string> {
  return {
    python: `import sys

def solve():
    # Problem: ${title}
    # Read input from stdin and print the exact expected output
    data = sys.stdin.read().strip().splitlines()
    if not data:
        return
    # TODO: Implement your solution here
    pass

if __name__ == "__main__":
    solve()
`,
    java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        // Problem: ${title}
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        // TODO: Read from br and print the exact expected output to System.out
    }
}
`,
    cpp: `#include <iostream>
#include <vector>
#include <string>
#include <algorithm>
#include <unordered_map>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    // Problem: ${title}
    // TODO: Read from cin and print the exact expected output to cout
    return 0;
}
`,
  };
}

async function callGeminiForCodingQuestions(prompt: string): Promise<string | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey || apiKey.includes('your-gemini-api-key')) {
    return null;
  }

  const client = new GoogleGenAI({ apiKey });
  const modelsToTry = Array.from(
    new Set([
      getPreferredGeminiModel(),
      'gemini-3.1-flash-lite-preview',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ])
  );

  for (const model of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await client.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.4,
          },
        });
        const text = response.text?.trim();
        if (text) return text;
      } catch (err: any) {
        const status = err?.status || err?.code;
        if (status === 503 || status === 429) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        break;
      }
    }
  }
  return null;
}

async function callOpenRouterForCodingQuestions(prompt: string): Promise<string | null> {
  const apiKey = process.env.OPENROUTER_API_KEY || '';
  if (!apiKey || apiKey.includes('your-openrouter')) return null;

  try {
    const res = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: 'You are a senior technical interview problem author. Return strictly valid JSON with no markdown backticks.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.4,
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 25000,
      }
    );
    const text = res.data?.choices?.[0]?.message?.content?.trim();
    return text ? text.replace(/```json/g, '').replace(/```/g, '').trim() : null;
  } catch {
    return null;
  }
}

function normalizeQuestionPayload(
  raw: any,
  index: number,
  fallbackDifficulty: CodingDifficulty,
  fallbackTopic: string,
  customTestCases?: CodingTestCase[]
): CodingQuestion {
  const title = String(raw?.title || `Coding Challenge ${index + 1}`).trim();
  const description = String(raw?.description || '').trim();
  const input_format = String(raw?.input_format || 'Standard input (stdin).').trim();
  const output_format = String(raw?.output_format || 'Standard output (stdout).').trim();
  const constraints = String(raw?.constraints || '1 <= N <= 10^5').trim();
  const difficulty: CodingDifficulty = ['Easy', 'Medium', 'Hard'].includes(raw?.difficulty)
    ? raw.difficulty
    : fallbackDifficulty;
  const topic = String(raw?.topic || fallbackTopic || 'Arrays').trim();

  const rawSamples = Array.isArray(raw?.sample_cases)
    ? raw.sample_cases
    : raw?.sample_input !== undefined
    ? [
        {
          input: String(raw.sample_input),
          expected_output: String(raw.sample_output ?? ''),
          explanation: String(raw.explanation || ''),
        },
      ]
    : [];

  const sample_cases: CodingTestCase[] = rawSamples.slice(0, 3).map((tc: any, i: number) => ({
    id: tc.id || `sample-${index + 1}-${i + 1}`,
    input: String(tc.input ?? ''),
    expected_output: String(tc.expected_output ?? tc.output ?? ''),
    explanation: tc.explanation ? String(tc.explanation) : undefined,
    is_hidden: false,
  }));

  const rawHidden = Array.isArray(raw?.hidden_test_cases) ? raw.hidden_test_cases : [];
  const hidden_test_cases: CodingTestCase[] = rawHidden.map((tc: any, i: number) => ({
    id: tc.id || `hidden-${index + 1}-${i + 1}`,
    input: String(tc.input ?? ''),
    expected_output: String(tc.expected_output ?? tc.output ?? ''),
    is_hidden: true,
  }));

  if (index === 0 && Array.isArray(customTestCases) && customTestCases.length > 0) {
    customTestCases.forEach((ctc, idx) => {
      hidden_test_cases.push({
        id: ctc.id || `custom-tc-${idx + 1}`,
        input: String(ctc.input ?? ''),
        expected_output: String(ctc.expected_output ?? ''),
        explanation: ctc.explanation,
        is_hidden: ctc.is_hidden !== false,
      });
    });
  }

  const defaultStarter = buildDefaultStarterCode(title, input_format);
  const starter_code: Record<CodingLanguage, string> = {
    python: raw?.starter_code?.python ? String(raw.starter_code.python) : defaultStarter.python,
    java: raw?.starter_code?.java ? String(raw.starter_code.java) : defaultStarter.java,
    cpp: raw?.starter_code?.cpp ? String(raw.starter_code.cpp) : defaultStarter.cpp,
  };

  return {
    id: raw?.id || uuidv4(),
    order_index: index,
    title,
    description,
    difficulty,
    topic,
    input_format,
    output_format,
    constraints,
    sample_cases: sample_cases.length > 0 ? sample_cases : [{ id: `sample-${index + 1}-1`, input: '', expected_output: '', is_hidden: false }],
    hidden_test_cases,
    starter_code,
    expected_behavior: String(raw?.expected_behavior || 'Optimal algorithmic solution handling all edge cases within time/memory limits.').trim(),
    time_limit_seconds: Number(raw?.time_limit_seconds) > 0 ? Number(raw.time_limit_seconds) : 2.0,
    memory_limit_mb: Number(raw?.memory_limit_mb) > 0 ? Number(raw.memory_limit_mb) : 256,
    created_at: new Date().toISOString(),
  };
}

/**
 * Generates deterministic, technically verified coding problems as a guaranteed fallback
 * if external LLM providers are unavailable or rate-limited.
 */
export function buildDeterministicCodingQuestions(params: GenerateCodingQuestionsParams): CodingQuestion[] {
  const { difficulty, topics, questionCount, jobPosition, customTestCases } = params;
  const activeTopics = topics.length > 0 ? topics : ['Arrays', 'Hashing', 'Strings'];

  const bank: Array<Omit<CodingQuestion, 'id' | 'order_index' | 'created_at'>> = [
    {
      title: 'Two Sum Pair Indices',
      topic: 'Hashing',
      difficulty: 'Easy',
      description: `Relevant to ${jobPosition} data processing pipelines: Given an integer array of size N and a target integer T, find the 0-based indices (i < j) of the two numbers such that nums[i] + nums[j] == T. Assume a unique valid pair exists or print "-1 -1" if none exists.`,
      input_format: 'Line 1: Two space-separated integers N and T.\nLine 2: N space-separated integers representing the array.',
      output_format: 'Two space-separated 0-based indices i and j (i < j), or "-1 -1" if no pair exists.',
      constraints: '2 <= N <= 10^5\n-10^9 <= nums[i], T <= 10^9',
      sample_cases: [
        {
          id: 's-twosum-1',
          input: '4 9\n2 7 11 15',
          expected_output: '0 1',
          explanation: 'nums[0] + nums[1] = 2 + 7 = 9.',
          is_hidden: false,
        },
        {
          id: 's-twosum-2',
          input: '3 6\n3 2 4',
          expected_output: '1 2',
          explanation: 'nums[1] + nums[2] = 2 + 4 = 6.',
          is_hidden: false,
        },
      ],
      hidden_test_cases: [
        { id: 'h-twosum-1', input: '2 6\n3 3', expected_output: '0 1', is_hidden: true },
        { id: 'h-twosum-2', input: '5 -8\n-1 -2 -3 -4 -5', expected_output: '2 4', is_hidden: true },
        { id: 'h-twosum-3', input: '4 100\n1 2 3 4', expected_output: '-1 -1', is_hidden: true },
        { id: 'h-twosum-4', input: '5 0\n-3 4 3 90 1', expected_output: '0 2', is_hidden: true },
      ],
      starter_code: {
        python: `import sys

def solve():
    tokens = sys.stdin.read().strip().split()
    if len(tokens) < 2:
        return
    n = int(tokens[0])
    target = int(tokens[1])
    nums = list(map(int, tokens[2:2 + n]))
    # Write your O(n) hash map solution and print "i j" or "-1 -1"
    print("-1 -1")

if __name__ == "__main__":
    solve()
`,
        java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        Scanner sc = new Scanner(System.in);
        if (!sc.hasNextInt()) return;
        int n = sc.nextInt();
        long target = sc.nextLong();
        long[] nums = new long[n];
        for (int i = 0; i < n; i++) nums[i] = sc.nextLong();
        // TODO: Find pair indices and print "i j" or "-1 -1"
        System.out.println("-1 -1");
    }
}
`,
        cpp: `#include <iostream>
#include <vector>
#include <unordered_map>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    long long target;
    if (!(cin >> n >> target)) return 0;
    vector<long long> nums(n);
    for (int i = 0; i < n; i++) cin >> nums[i];
    // TODO: Find pair indices and print "i j" or "-1 -1"
    cout << "-1 -1\\n";
    return 0;
}
`,
      },
      expected_behavior: 'Single-pass hash map lookup achieving O(N) time and O(N) auxiliary space, handling negative integers, duplicates, and no-solution edge cases.',
      time_limit_seconds: 2.0,
      memory_limit_mb: 256,
    },
    {
      title: 'Longest Substring Without Repeating Characters',
      topic: 'Strings',
      difficulty: 'Medium',
      description: `Relevant to ${jobPosition} log & stream parsing: Given a string S (which may be empty or contain ASCII characters), find the length of the longest contiguous substring without any duplicate characters.`,
      input_format: 'A single line containing the string S (may be empty).',
      output_format: 'A single integer representing the maximum length of a substring with all unique characters.',
      constraints: '0 <= |S| <= 10^5',
      sample_cases: [
        {
          id: 's-lswrc-1',
          input: 'abcabcbb',
          expected_output: '3',
          explanation: 'The longest substring without repeating characters is "abc", with length 3.',
          is_hidden: false,
        },
        {
          id: 's-lswrc-2',
          input: 'bbbbb',
          expected_output: '1',
          explanation: 'The answer is "b", with length 1.',
          is_hidden: false,
        },
      ],
      hidden_test_cases: [
        { id: 'h-lswrc-1', input: 'pwwkew', expected_output: '3', is_hidden: true },
        { id: 'h-lswrc-2', input: '', expected_output: '0', is_hidden: true },
        { id: 'h-lswrc-3', input: 'abcdefg', expected_output: '7', is_hidden: true },
        { id: 'h-lswrc-4', input: 'dvdf', expected_output: '3', is_hidden: true },
      ],
      starter_code: {
        python: `import sys

def solve():
    s = sys.stdin.readline().rstrip('\\r\\n')
    # TODO: Implement O(N) sliding window
    print(0)

if __name__ == "__main__":
    solve()
`,
        java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String s = br.readLine();
        if (s == null) s = "";
        // TODO: Implement O(N) sliding window
        System.out.println(0);
    }
}
`,
        cpp: `#include <iostream>
#include <string>
#include <vector>
using namespace std;

int main() {
    string s;
    if (!getline(cin, s)) s = "";
    if (!s.empty() && s.back() == '\\r') s.pop_back();
    // TODO: Implement O(N) sliding window
    cout << 0 << "\\n";
    return 0;
}
`,
      },
      expected_behavior: 'Sliding window with last-seen character index map running in O(N) time and O(min(N, charset)) space.',
      time_limit_seconds: 2.0,
      memory_limit_mb: 256,
    },
    {
      title: 'Maximum Subarray Sum (Kadane / Streaming Window)',
      topic: 'Dynamic Programming',
      difficulty: 'Medium',
      description: `Relevant to ${jobPosition} time-series & telemetry analytics: Given an array of N integers (including negative numbers), find the contiguous non-empty subarray with the largest sum and print that maximum sum.`,
      input_format: 'Line 1: Integer N (1 <= N <= 10^5).\nLine 2: N space-separated integers.',
      output_format: 'A single integer representing the maximum contiguous subarray sum.',
      constraints: '1 <= N <= 10^5\n-10^6 <= arr[i] <= 10^6',
      sample_cases: [
        {
          id: 's-kadane-1',
          input: '9\n-2 1 -3 4 -1 2 1 -5 4',
          expected_output: '6',
          explanation: 'The subarray [4, -1, 2, 1] has the largest sum = 6.',
          is_hidden: false,
        },
        {
          id: 's-kadane-2',
          input: '1\n5',
          expected_output: '5',
          explanation: 'Single element array returns 5.',
          is_hidden: false,
        },
      ],
      hidden_test_cases: [
        { id: 'h-kadane-1', input: '5\n-5 -2 -9 -1 -4', expected_output: '-1', is_hidden: true },
        { id: 'h-kadane-2', input: '5\n5 4 -1 7 8', expected_output: '23', is_hidden: true },
        { id: 'h-kadane-3', input: '4\n0 0 0 0', expected_output: '0', is_hidden: true },
        { id: 'h-kadane-4', input: '6\n10 -3 4 -12 8 9', expected_output: '17', is_hidden: true },
      ],
      starter_code: buildDefaultStarterCode('Maximum Subarray Sum', 'Line 1: N\nLine 2: N integers'),
      expected_behavior: 'Kadane algorithm in O(N) time and O(1) space, correctly handling all-negative arrays.',
      time_limit_seconds: 2.0,
      memory_limit_mb: 256,
    },
    {
      title: 'Binary Search in Rotated Sorted Array',
      topic: 'Searching',
      difficulty: 'Hard',
      description: `Relevant to ${jobPosition} distributed indexing: Given a strictly increasing array of N distinct integers that has been rotated at an unknown pivot, and a target value T, find the 0-based index of T in O(log N) time, or print -1 if T is not present.`,
      input_format: 'Line 1: Two space-separated integers N and T.\nLine 2: N space-separated integers.',
      output_format: 'Single integer: 0-based index of T, or -1 if not found.',
      constraints: '1 <= N <= 10^5\n-10^9 <= nums[i], T <= 10^9',
      sample_cases: [
        {
          id: 's-rot-1',
          input: '7 0\n4 5 6 7 0 1 2',
          expected_output: '4',
          explanation: '0 appears at index 4.',
          is_hidden: false,
        },
        {
          id: 's-rot-2',
          input: '7 3\n4 5 6 7 0 1 2',
          expected_output: '-1',
          explanation: '3 is not in the array.',
          is_hidden: false,
        },
      ],
      hidden_test_cases: [
        { id: 'h-rot-1', input: '1 5\n5', expected_output: '0', is_hidden: true },
        { id: 'h-rot-2', input: '1 1\n5', expected_output: '-1', is_hidden: true },
        { id: 'h-rot-3', input: '5 1\n3 4 5 1 2', expected_output: '3', is_hidden: true },
        { id: 'h-rot-4', input: '6 6\n1 2 3 4 5 6', expected_output: '5', is_hidden: true },
      ],
      starter_code: buildDefaultStarterCode('Binary Search in Rotated Sorted Array', 'Line 1: N T\nLine 2: N integers'),
      expected_behavior: 'Modified binary search identifying the sorted half at each step in O(log N) time and O(1) space.',
      time_limit_seconds: 2.0,
      memory_limit_mb: 256,
    },
  ];

  // Prioritize questions matching selected difficulty or topics
  const scoredBank = bank
    .map((item, idx) => {
      let relevance = 0;
      if (item.difficulty === difficulty) relevance += 3;
      if (activeTopics.some((t) => t.toLowerCase() === item.topic.toLowerCase())) relevance += 4;
      return { item, idx, relevance };
    })
    .sort((a, b) => b.relevance - a.relevance || a.idx - b.idx);

  const count = Math.max(1, Math.min(3, questionCount || 1));
  return scoredBank.slice(0, count).map((entry, idx) => {
    const q = normalizeQuestionPayload(
      {
        ...entry.item,
        difficulty: difficulty || entry.item.difficulty,
        topic: activeTopics[idx % activeTopics.length] || entry.item.topic,
      },
      idx,
      difficulty,
      activeTopics[idx % activeTopics.length] || entry.item.topic,
      customTestCases
    );
    return q;
  });
}

export async function generateCodingQuestions(
  params: GenerateCodingQuestionsParams
): Promise<{ questions: CodingQuestion[]; provider: 'gemini' | 'openrouter' | 'deterministic_fallback' }> {
  const count = Math.max(1, Math.min(3, Number(params.questionCount) || 1));
  const topicsList = params.topics && params.topics.length > 0 ? params.topics : ['Arrays', 'Hashing'];
  const extractedSkills = params.requiredSkills && params.requiredSkills.length > 0
    ? params.requiredSkills
    : extractTechnicalSkills(`${params.jobPosition} ${params.jobDescription}`);

  const prompt = `You are a Principal Technical Interview Architect designing real-time coding interview problems (LeetCode / HackerRank standard) for a candidate assessment.

ROLE CONTEXT:
- Job Position: ${params.jobPosition}
- Experience Level: ${params.experienceLevel || 'Mid to Senior'}
- Required Skills: ${extractedSkills.join(', ') || 'Data Structures & Algorithms'}
- Job Description: ${params.jobDescription}
- Target Difficulty: ${params.difficulty}
- Required Topics: ${topicsList.join(', ')}
- Allowed Languages: ${params.languages.join(', ')}
- Number of Questions to Generate: ${count}

STRICT REQUIREMENTS FOR EVERY QUESTION:
1. Problems must read cleanly from standard input (stdin) and write cleanly to standard output (stdout) so they compile and execute identically across Python 3, Java (public class Main), and C++.
2. Every question MUST be self-contained, unambiguous, mathematically accurate, and relevant to real engineering scenarios for the job role.
3. Provide at least 2 sample_cases (with clear explanations) AND at least 4 hidden_test_cases covering edge cases (empty/minimum input, negative/duplicate values, boundary conditions, larger inputs).
4. Double-check every single test case's expected_output by hand to guarantee 100% accuracy!
5. Provide clean, compilable starter_code templates for "python", "java" (MUST use "public class Main"), and "cpp" that parse stdin cleanly and leave a clear TODO for the candidate.

OUTPUT SCHEMA:
Respond strictly with a valid JSON array of ${count} object(s) (NO markdown backticks):
[
  {
    "title": "<concise problem title>",
    "difficulty": "${params.difficulty}",
    "topic": "<one of: ${topicsList.join(', ')}>",
    "description": "<clear problem statement>",
    "input_format": "<exact stdin format>",
    "output_format": "<exact stdout format>",
    "constraints": "<constraints>",
    "sample_cases": [
      {
        "input": "<stdin string>",
        "expected_output": "<exact stdout string>",
        "explanation": "<why this is the output>"
      }
    ],
    "hidden_test_cases": [
      {
        "input": "<stdin string>",
        "expected_output": "<exact stdout string>"
      }
    ],
    "starter_code": {
      "python": "<python 3 stdin/stdout template>",
      "java": "<java public class Main stdin/stdout template>",
      "cpp": "<c++ stdin/stdout template>"
    },
    "expected_behavior": "<reference algorithm, time complexity, space complexity, and edge cases>",
    "time_limit_seconds": 2.0,
    "memory_limit_mb": 256
  }
]`;

  // 1. Try Gemini first (Primary requirement)
  try {
    const geminiRaw = await callGeminiForCodingQuestions(prompt);
    if (geminiRaw) {
      const cleaned = geminiRaw.replace(/```json/g, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
      if (list.length > 0) {
        const normalized = list.slice(0, count).map((item: any, idx: number) =>
          normalizeQuestionPayload(
            item,
            idx,
            params.difficulty,
            topicsList[idx % topicsList.length] || CODING_TOPICS[0],
            params.customTestCases
          )
        );
        return { questions: normalized, provider: 'gemini' };
      }
    }
  } catch (err) {
    console.warn('[CodingQuestionService] Gemini generation fallback triggered:', err);
  }

  // 2. Try OpenRouter secondary fallback
  try {
    const openRouterRaw = await callOpenRouterForCodingQuestions(prompt);
    if (openRouterRaw) {
      const parsed = JSON.parse(openRouterRaw);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.questions) ? parsed.questions : [];
      if (list.length > 0) {
        const normalized = list.slice(0, count).map((item: any, idx: number) =>
          normalizeQuestionPayload(
            item,
            idx,
            params.difficulty,
            topicsList[idx % topicsList.length] || CODING_TOPICS[0],
            params.customTestCases
          )
        );
        return { questions: normalized, provider: 'openrouter' };
      }
    }
  } catch (err) {
    console.warn('[CodingQuestionService] OpenRouter generation fallback triggered:', err);
  }

  // 3. Deterministic curated algorithmic bank fallback
  return {
    questions: buildDeterministicCodingQuestions(params),
    provider: 'deterministic_fallback',
  };
}
