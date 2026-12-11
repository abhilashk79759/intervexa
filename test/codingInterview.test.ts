import { describe, it, expect, beforeEach, vi } from 'vitest';
import axios from 'axios';
import { NextRequest } from 'next/server';
import {
  buildDeterministicCodingQuestions,
  sanitizeQuestionForCandidate,
} from '../services/codingQuestionService';
import {
  checkExecutionRateLimit,
  executeInSandbox,
  executeTestSuite,
  normalizeProgramOutput,
} from '../services/codeExecutionService';
import { evaluateCodingSubmission } from '../services/codingEvaluationService';
import { buildCombinedFinalReport } from '../services/finalEvaluationService';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';

// Helper to create NextRequest for route handler tests
function makeJsonRequest(url: string, method: string, body?: any, extraHeaders: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function mockAuthUser(email: string, id = 'recruiter-test-id', role: 'recruiter' | 'candidate' | 'admin' = 'recruiter') {
  const clean = email.toLowerCase();
  return vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
    ok: true,
    authUser: { id, email: clean, role },
    profile: { id, email: clean, role, credits: 5, created_at: new Date().toISOString() },
  });
}

function b64(str: string): string {
  return Buffer.from(str, 'utf8').toString('base64');
}

describe('AI-Powered Coding Interview Module', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    dbService.resetStore();
  });

  describe('1. Coding Question Generation & Hidden Test Case Sanitization', () => {
    it('generates deterministic coding questions with sample cases, hidden test cases, and starter code for Python, Java, C++', () => {
      const questions = buildDeterministicCodingQuestions({
        jobPosition: 'Senior Backend Engineer',
        jobDescription: 'Build scalable Python and Java microservices with strong DSA skills.',
        difficulty: 'Medium',
        topics: ['Hashing', 'Strings'],
        languages: ['python', 'java', 'cpp'],
        questionCount: 2,
      });

      expect(questions).toHaveLength(2);
      for (const q of questions) {
        expect(q.title).toBeTruthy();
        expect(q.description).toBeTruthy();
        expect(q.input_format).toBeTruthy();
        expect(q.output_format).toBeTruthy();
        expect(q.constraints).toBeTruthy();
        expect(q.sample_cases.length).toBeGreaterThanOrEqual(2);
        expect(q.hidden_test_cases.length).toBeGreaterThanOrEqual(4);
        expect(q.starter_code.python).toContain('def solve');
        expect(q.starter_code.java).toContain('public class Main');
        expect(q.starter_code.cpp).toContain('int main()');
      }
    });

    it('strips hidden_test_cases when sanitizing question for candidates', () => {
      const [q] = buildDeterministicCodingQuestions({
        jobPosition: 'Software Engineer',
        jobDescription: 'Full stack engineering role.',
        difficulty: 'Easy',
        topics: ['Arrays'],
        languages: ['python'],
        questionCount: 1,
      });

      const sanitized = sanitizeQuestionForCandidate(q);
      expect((sanitized as any).hidden_test_cases).toBeUndefined();
      expect(sanitized.hidden_test_case_count).toBe(q.hidden_test_cases.length);
      expect(sanitized.sample_cases.length).toBe(q.sample_cases.length);
    });
  });

  describe('2. Sandboxed Code Execution Service (Judge0)', () => {
    it('normalizes CRLF and trailing whitespace accurately', () => {
      expect(normalizeProgramOutput('0 1  \r\n')).toBe('0 1');
      expect(normalizeProgramOutput('line1 \nline2  \n\n')).toBe('line1\nline2');
    });

    it('enforces sliding-window rate limiting', () => {
      const key = `test-rate-${Date.now()}`;
      expect(checkExecutionRateLimit(key, 2, 60_000).allowed).toBe(true);
      expect(checkExecutionRateLimit(key, 2, 60_000).allowed).toBe(true);
      const blocked = checkExecutionRateLimit(key, 2, 60_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
    });

    it('handles Accepted, Wrong Answer, Compilation Error, Time Limit Exceeded, Runtime Error, and Network Failure', async () => {
      const spy = vi.spyOn(axios, 'post');

      // 1. Accepted
      spy.mockResolvedValueOnce({
        data: {
          status: { id: 3, description: 'Accepted' },
          stdout: b64('0 1\n'),
          time: '0.025',
          memory: 9120,
        },
      });
      const okRes = await executeInSandbox({
        language: 'python',
        sourceCode: 'print("0 1")',
        stdin: '4 9\n2 7 11 15',
      });
      expect(okRes.success).toBe(true);
      expect(okRes.status).toBe('Accepted');
      expect(okRes.executionTimeMs).toBe(25);
      expect(okRes.memoryUsedKb).toBe(9120);

      // 2. Compilation Error
      spy.mockResolvedValueOnce({
        data: {
          status: { id: 6, description: 'Compilation Error' },
          compile_output: b64('Main.java:5: error: ";" expected'),
          time: '0',
          memory: 0,
        },
      });
      const compErr = await executeInSandbox({
        language: 'java',
        sourceCode: 'public class Main { broken }',
      });
      expect(compErr.success).toBe(false);
      expect(compErr.status).toBe('Compilation Error');
      expect(compErr.compileOutput).toContain('error:');

      // 3. Time Limit Exceeded (Infinite Loop)
      spy.mockResolvedValueOnce({
        data: {
          status: { id: 5, description: 'Time Limit Exceeded' },
          time: '2.001',
          memory: 10240,
        },
      });
      const tle = await executeInSandbox({
        language: 'cpp',
        sourceCode: 'int main(){while(1){}}',
      });
      expect(tle.success).toBe(false);
      expect(tle.status).toBe('Time Limit Exceeded');

      // 4. Runtime Error
      spy.mockResolvedValueOnce({
        data: {
          status: { id: 11, description: 'Runtime Error (NZEC)' },
          stderr: b64('ZeroDivisionError: division by zero'),
          time: '0.02',
          memory: 8000,
        },
      });
      const rte = await executeInSandbox({
        language: 'python',
        sourceCode: 'print(1/0)',
      });
      expect(rte.success).toBe(false);
      expect(rte.status).toBe('Runtime Error');
      expect(rte.stderr).toContain('ZeroDivisionError');

      // 5. Network Failure
      spy.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const netFail = await executeInSandbox({
        language: 'python',
        sourceCode: 'print(1)',
      });
      expect(netFail.success).toBe(false);
      expect(netFail.status).toBe('Execution Service Unavailable');
    });

    it('runs official test suite and masks hidden test case inputs/expected outputs', async () => {
      const [q] = buildDeterministicCodingQuestions({
        jobPosition: 'Backend Developer',
        jobDescription: 'Python API developer',
        difficulty: 'Easy',
        topics: ['Hashing'],
        languages: ['python'],
        questionCount: 1,
      });

      const spy = vi.spyOn(axios, 'post');
      const total = q.sample_cases.length + q.hidden_test_cases.length;
      for (const tc of [...q.sample_cases, ...q.hidden_test_cases]) {
        spy.mockResolvedValueOnce({
          data: {
            status: { id: 3, description: 'Accepted' },
            stdout: b64(tc.expected_output),
            time: '0.03',
            memory: 9000,
          },
        });
      }

      const suite = await executeTestSuite({
        language: 'python',
        sourceCode: 'print("valid")',
        sampleCases: q.sample_cases,
        hiddenCases: q.hidden_test_cases,
        includeHiddenDetailsForRecruiter: false,
      });

      expect(suite.executionStatus).toBe('Accepted');
      expect(suite.passedTestCases).toBe(total);
      expect(suite.totalTestCases).toBe(total);

      const hiddenResults = suite.results.filter((r) => r.is_hidden);
      expect(hiddenResults.length).toBe(q.hidden_test_cases.length);
      for (const hr of hiddenResults) {
        expect(hr.input).toBeUndefined();
        expect(hr.expected_output).toBeUndefined();
        expect(hr.actual_output).toBeUndefined();
      }
    });
  });

  describe('3. Automatic Coding Evaluation & Combined Final Report', () => {
    it('anchors evaluation score on execution results so 0 passed tests caps score <= 25', async () => {
      const [q] = buildDeterministicCodingQuestions({
        jobPosition: 'Software Engineer',
        jobDescription: 'Algorithms and APIs',
        difficulty: 'Medium',
        topics: ['Hashing'],
        languages: ['python'],
        questionCount: 1,
      });

      const evalBroken = await evaluateCodingSubmission({
        question: q,
        submission: {
          id: 'sub-broken',
          coding_round_id: 'round-1',
          question_id: q.id,
          language: 'python',
          source_code: 'def solve():\n    syntax error here',
          execution_status: 'Compilation Error',
          passed_test_cases: 0,
          total_test_cases: 6,
          execution_time: 0,
          memory_used: 0,
          compile_output: 'SyntaxError: invalid syntax',
          submitted_at: new Date().toISOString(),
        },
      });

      expect(evalBroken.measured_correctness_score).toBe(0);
      expect(evalBroken.score).toBeLessThanOrEqual(25);
      expect(evalBroken.follow_up_questions.length).toBeGreaterThan(0);

      const evalPassing = await evaluateCodingSubmission({
        question: q,
        submission: {
          id: 'sub-pass',
          coding_round_id: 'round-1',
          question_id: q.id,
          language: 'python',
          source_code: 'seen = {}\nfor i, x in enumerate(nums): pass',
          execution_status: 'Accepted',
          passed_test_cases: 6,
          total_test_cases: 6,
          execution_time: 22,
          memory_used: 9200,
          submitted_at: new Date().toISOString(),
        },
      });

      expect(evalPassing.measured_correctness_score).toBe(100);
      expect(evalPassing.score).toBeGreaterThanOrEqual(75);
    });

    it('builds combined final report separating measured results from AI assessments', () => {
      const report = buildCombinedFinalReport({
        voiceScores: {
          technical: 8,
          communication: 9,
          problem_solving: 8,
          experience: 8,
          overall: 8,
          ml_similarity_score: 84,
        },
        submissions: [
          {
            id: 's1',
            coding_round_id: 'r1',
            question_id: 'q1',
            language: 'python',
            source_code: 'print("0 1")',
            execution_status: 'Accepted',
            passed_test_cases: 6,
            total_test_cases: 6,
            execution_time: 24,
            memory_used: 9400,
            submitted_at: new Date().toISOString(),
          },
        ],
        evaluations: [
          {
            id: 'e1',
            submission_id: 's1',
            coding_round_id: 'r1',
            score: 95,
            measured_correctness_score: 100,
            ai_quality_score: 90,
            correctness_feedback: 'Passed 6/6',
            algorithm_identified: 'Hash Map',
            time_complexity: 'O(N)',
            space_complexity: 'O(N)',
            complexity_analysis: 'Optimal single-pass hash map',
            code_quality_feedback: 'Clean and modular',
            strengths: ['O(N) lookup'],
            weaknesses: [],
            improvement_suggestions: [],
            follow_up_questions: ['Why use a hash map?'],
            code_explanation: 'Tracks seen complements.',
            created_at: new Date().toISOString(),
          },
        ],
        randomForestPrediction: {
          predicted_score: 8.5,
          confidence_interval: [7.9, 9.1],
          model_version: 'random_forest_v1',
          source: 'ml_microservice',
        },
        codingEnabled: true,
      });

      expect(report.measuredMetrics.codingPassedTestCases).toBe(6);
      expect(report.measuredMetrics.codingTotalTestCases).toBe(6);
      expect(report.measuredMetrics.codingAccuracyPercent).toBe(100);
      expect(report.measuredMetrics.randomForestPredictedScore).toBe(8.5);
      expect(report.aiAssessments.algorithmKnowledgeSummary).toContain('Hash Map');
      expect(report.overallWeightedScore).toBeGreaterThanOrEqual(8);
    });
  });

  describe('4. End-to-End API Workflow (Create -> Round -> Run -> Submit -> Final Report)', () => {
    it('executes full coding interview workflow and enforces security boundaries', async () => {
      // Ensure clean demo recruiter has 5 credits and authenticated session
      await dbService.createUser({
        id: 'recruiter-test-id',
        email: 'recruiter@demo.com',
        role: 'recruiter',
        credits: 5,
      });
      const authSpy = mockAuthUser('recruiter@demo.com', 'recruiter-test-id');

      // Mock Judge0 responses for Run (2 samples) and Submit (all 6 test cases)
      const spy = vi.spyOn(axios, 'post');

      // 1. Create interview with coding enabled via /api/interview/create
      const { POST: createInterviewPOST } = await import('../app/api/interview/create/route');
      const [seededCodingQ] = buildDeterministicCodingQuestions({
        jobPosition: 'Backend Engineer',
        jobDescription: 'Python & Distributed Systems',
        difficulty: 'Easy',
        topics: ['Hashing'],
        languages: ['python', 'java', 'cpp'],
        questionCount: 1,
      });

      const createReq = makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
        userEmail: 'recruiter@demo.com',
        jobPosition: 'Backend Engineer',
        jobDescription: 'Build scalable Python services and REST APIs with strong algorithms.',
        duration: '30 mins',
        type: 'Technical',
        questionList: [
          {
            question: 'How do you scale a Python REST API under heavy concurrency?',
            expectedKeyPoints: ['Async I/O', 'Caching', 'Load balancing'],
          },
        ],
        codingEnabled: true,
        codingConfig: {
          enabled: true,
          languages: ['python', 'java', 'cpp'],
          difficulty: 'Easy',
          questionCount: 1,
          durationMinutes: 30,
          topics: ['Hashing'],
          evaluationCriteria: {
            correctnessWeight: 50,
            efficiencyWeight: 20,
            codeQualityWeight: 15,
            edgeCaseWeight: 15,
            showFeedbackToCandidate: true,
          },
          questions: [seededCodingQ],
        },
        idempotencyKey: `test-create-${Date.now()}`,
      });

      const createRes = await createInterviewPOST(createReq);
      const createData = await createRes.json();
      authSpy.mockRestore();
      expect(createRes.status).toBe(200);
      expect(createData.success).toBe(true);
      expect(createData.codingEnabled).toBe(true);
      const interviewId = createData.interview.interview_id;

      // Issue candidate interview session token via /api/interview/validate, then coding session via orchestrator
      const { POST: validatePOST } = await import('../app/api/interview/validate/route');
      const valRes = await validatePOST(
        makeJsonRequest('http://localhost:3000/api/interview/validate', 'POST', {
          interview_id: interviewId,
          candidate_email: 'candidate@demo.com',
        })
      );
      const valData = await valRes.json();
      expect(valRes.status).toBe(200);
      const ivToken = valData.sessionToken as string;

      const { POST: orchestratePOST } = await import('../app/api/interview/orchestrate/route');
      const orchRes = await orchestratePOST(
        makeJsonRequest(
          'http://localhost:3000/api/interview/orchestrate',
          'POST',
          {
            interview_id: interviewId,
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: 1,
            totalTechnicalQuestions: 1,
            candidateEmail: 'candidate@demo.com',
            forceTrigger: true,
          },
          { 'x-interview-session-token': ivToken }
        )
      );
      const orchData = await orchRes.json();
      expect(orchRes.status).toBe(200);
      const sessionToken = new URL(orchData.codingUrl, 'http://localhost:3000').searchParams.get('token')!;
      expect(sessionToken).toBeTruthy();

      // 2. Candidate fetches coding round -> hidden_test_cases MUST NOT be exposed
      const { GET: getRoundGET, POST: startRoundPOST } = await import('../app/api/coding/round/route');
      const startRes = await startRoundPOST(
        makeJsonRequest(
          'http://localhost:3000/api/coding/round',
          'POST',
          {
            interview_id: interviewId,
            session_id: orchData.codingSession.sessionId,
            candidateEmail: 'candidate@demo.com',
          },
          { 'x-coding-session-token': sessionToken }
        )
      );
      expect(startRes.status).toBe(200);

      const getRes = await getRoundGET(
        new NextRequest(`http://localhost:3000/api/coding/round?interview_id=${interviewId}`, {
          headers: { 'x-coding-session-token': sessionToken },
        })
      );
      const roundData = await getRes.json();
      expect(getRes.status).toBe(200);
      expect(roundData.round.status).toBe('active');
      expect(roundData.questions).toHaveLength(1);
      expect(roundData.questions[0].hidden_test_cases).toBeUndefined();
      expect(roundData.questions[0].hidden_test_case_count).toBe(seededCodingQ.hidden_test_cases.length);

      const questionId = roundData.questions[0].id;

      // 3. Candidate runs sample test cases via /api/coding/run
      for (const tc of seededCodingQ.sample_cases) {
        spy.mockResolvedValueOnce({
          data: {
            status: { id: 3, description: 'Accepted' },
            stdout: b64(tc.expected_output),
            time: '0.02',
            memory: 8500,
          },
        });
      }

      const { POST: runCodePOST } = await import('../app/api/coding/run/route');
      const runRes = await runCodePOST(
        makeJsonRequest(
          'http://localhost:3000/api/coding/run',
          'POST',
          {
            interview_id: interviewId,
            session_id: orchData.codingSession.sessionId,
            question_id: questionId,
            language: 'python',
            source_code: 'print("sample")',
            candidate_email: 'candidate@demo.com',
          },
          { 'x-coding-session-token': sessionToken }
        )
      );
      const runData = await runRes.json();
      expect(runRes.status).toBe(200);
      expect(runData.passedSamples).toBe(seededCodingQ.sample_cases.length);

      // 4. Candidate submits solution via /api/coding/submit -> executes all sample + hidden test cases
      for (const tc of [...seededCodingQ.sample_cases, ...seededCodingQ.hidden_test_cases]) {
        spy.mockResolvedValueOnce({
          data: {
            status: { id: 3, description: 'Accepted' },
            stdout: b64(tc.expected_output),
            time: '0.025',
            memory: 9100,
          },
        });
      }

      const { POST: submitCodePOST } = await import('../app/api/coding/submit/route');
      const submitRes = await submitCodePOST(
        makeJsonRequest(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: orchData.codingSession.sessionId,
            question_id: questionId,
            language: 'python',
            source_code: 'seen = {}\n# valid solution',
            candidate_email: 'candidate@demo.com',
            finalize_round: true,
          },
          { 'x-coding-session-token': sessionToken }
        )
      );
      const submitData = await submitRes.json();
      expect(submitRes.status).toBe(200);
      expect(submitData.success).toBe(true);
      expect(submitData.submission.passed_test_cases).toBe(
        seededCodingQ.sample_cases.length + seededCodingQ.hidden_test_cases.length
      );
      expect(submitData.evaluation.score).toBeGreaterThanOrEqual(75);
      expect(submitData.followUpSummary.followUpQuestions.length).toBeGreaterThan(0);

      // Duplicate submission for finalized round is prevented (401 revoked or 409 conflict)
      const dupSubmitRes = await submitCodePOST(
        makeJsonRequest(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: orchData.codingSession.sessionId,
            question_id: questionId,
            language: 'python',
            source_code: 'print(1)',
            candidate_email: 'candidate@demo.com',
            finalize_round: true,
          },
          { 'x-coding-session-token': sessionToken }
        )
      );
      expect([401, 409]).toContain(dupSubmitRes.status);

      // 5. Unauthorized candidate cannot fetch recruiter submissions endpoint (403)
      const { GET: recruiterSubsGET } = await import('../app/api/coding/submissions/route');
      const intruderSpy = mockAuthUser('intruder@example.com', 'intruder-id');
      const unauthRes = await recruiterSubsGET(
        new NextRequest(
          `http://localhost:3000/api/coding/submissions?interview_id=${interviewId}&recruiterEmail=intruder@example.com`
        )
      );
      expect(unauthRes.status).toBe(403);
      intruderSpy.mockRestore();

      // Authorized recruiter CAN fetch submissions & code
      const ownerSpy = mockAuthUser('recruiter@demo.com', 'recruiter-test-id');
      const authSubsRes = await recruiterSubsGET(
        new NextRequest(
          `http://localhost:3000/api/coding/submissions?interview_id=${interviewId}&recruiterEmail=recruiter@demo.com`
        )
      );
      const authSubsData = await authSubsRes.json();
      expect(authSubsRes.status).toBe(200);
      expect(authSubsData.submissions).toHaveLength(1);
      ownerSpy.mockRestore();

      // 6. Final candidate submission combines voice + coding + ML into final_report
      const { POST: candidateSubmitPOST } = await import('../app/api/candidate/submit/route');
      const finalRes = await candidateSubmitPOST(
        new NextRequest('http://localhost:3000/api/candidate/submit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-interview-session-token': ivToken,
          },
          body: JSON.stringify({
            interview_id: interviewId,
            fullname: 'Test Candidate',
            email: 'candidate@demo.com',
            conversation_transcript:
              'AI: How do you scale Python APIs?\nCandidate: I use FastAPI async endpoints, Redis caching, and load balancers.\nAI: Why did you choose a hash map?\nCandidate: Hash maps give O(1) average lookup so total runtime is O(N).',
            question_evaluations: [
              {
                question: 'How do you scale Python APIs?',
                answer: 'I use async endpoints and Redis caching.',
                classification: 'RELEVANT',
                relevance_score: 3,
                correctness_score: 3,
                completeness_score: 2,
                reasoning_score: 2,
                final_score: 9,
                is_valid_answer: true,
              },
            ],
          }),
        })
      );
      const finalData = await finalRes.json();
      expect(finalRes.status).toBe(200);
      expect(finalData.success).toBe(true);
      expect(finalData.result.scores.coding_accuracy).toBe(100);
      expect(finalData.result.scores.final_report).toBeDefined();
      expect(finalData.result.scores.final_report.measuredMetrics.codingPassedTestCases).toBe(
        seededCodingQ.sample_cases.length + seededCodingQ.hidden_test_cases.length
      );
    }, 15000);
  });

  describe('5. Automatic DSA Trigger & Dynamic Coding Session Link Orchestration', () => {
    it('triggers DSA at configured question threshold, generates idempotent /candidate/coding/[sessionId], validates ownership, and transitions to DSA_FOLLOW_UP', async () => {
      await dbService.createUser({
        id: 'recruiter-orch-id',
        email: 'recruiter@demo.com',
        role: 'recruiter',
        credits: 5,
      });
      const orchAuthSpy = mockAuthUser('recruiter@demo.com', 'recruiter-orch-id');

      const [seededCodingQ] = buildDeterministicCodingQuestions({
        jobPosition: 'Full Stack Engineer',
        jobDescription: 'React, Node.js, and DSA problem solving.',
        difficulty: 'Medium',
        topics: ['Arrays'],
        languages: ['python', 'cpp'],
        questionCount: 1,
      });

      // 1. Create interview configured to trigger DSA after 2 technical questions (out of 3)
      const { POST: createInterviewPOST } = await import('../app/api/interview/create/route');
      const createRes = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: 'recruiter@demo.com',
          jobPosition: 'Full Stack Engineer',
          jobDescription: 'React, Node.js, TypeScript, and Algorithms.',
          duration: '30 mins',
          type: 'Technical',
          questionList: [
            { question: 'Q1: React rendering?' },
            { question: 'Q2: Node event loop?' },
            { question: 'Q3: Database sharding?' },
          ],
          codingEnabled: true,
          codingConfig: {
            enabled: true,
            languages: ['python', 'cpp'],
            difficulty: 'Medium',
            questionCount: 1,
            durationMinutes: 30,
            topics: ['Arrays'],
            triggerMode: 'after_n_questions',
            triggerAfterQuestions: 2,
            evaluationCriteria: {
              correctnessWeight: 50,
              efficiencyWeight: 20,
              codeQualityWeight: 15,
              edgeCaseWeight: 15,
              showFeedbackToCandidate: true,
            },
            questions: [seededCodingQ],
          },
          idempotencyKey: `test-orch-${Date.now()}`,
        })
      );
      const createData = await createRes.json();
      orchAuthSpy.mockRestore();
      expect(createRes.status).toBe(200);
      const interviewId = createData.interview.interview_id;

      const { POST: validatePOST } = await import('../app/api/interview/validate/route');
      const valRes = await validatePOST(
        makeJsonRequest('http://localhost:3000/api/interview/validate', 'POST', {
          interview_id: interviewId,
          candidate_email: 'candidate@demo.com',
        })
      );
      const valData = await valRes.json();
      expect(valRes.status).toBe(200);
      const ivSessionToken = valData.sessionToken as string;

      const { POST: orchestratePOST, GET: orchestrateGET } = await import(
        '../app/api/interview/orchestrate/route'
      );

      // 2. After Q1 (askedTechnicalCount = 1), should NOT trigger DSA yet
      const step1Res = await orchestratePOST(
        makeJsonRequest(
          'http://localhost:3000/api/interview/orchestrate',
          'POST',
          {
            interview_id: interviewId,
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: 1,
            totalTechnicalQuestions: 3,
            candidateEmail: 'candidate@demo.com',
            candidateName: 'Alice Candidate',
          },
          { 'x-interview-session-token': ivSessionToken }
        )
      );
      const step1Data = await step1Res.json();
      expect(step1Res.status).toBe(200);
      expect(step1Data.shouldTriggerDSA).toBe(false);
      expect(step1Data.questionsRemainingBeforeDSA).toBe(1);

      // 3. After Q2 (askedTechnicalCount = 2), backend triggers DSA_TRANSITION_PENDING -> DSA_SESSION_CREATING -> DSA_ROUND_ACTIVE
      const step2Res = await orchestratePOST(
        makeJsonRequest(
          'http://localhost:3000/api/interview/orchestrate',
          'POST',
          {
            interview_id: interviewId,
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: 2,
            totalTechnicalQuestions: 3,
            candidateEmail: 'candidate@demo.com',
            candidateName: 'Alice Candidate',
          },
          { 'x-interview-session-token': ivSessionToken }
        )
      );
      const step2Data = await step2Res.json();
      expect(step2Res.status).toBe(200);
      expect(step2Data.shouldTriggerDSA).toBe(true);
      expect(step2Data.stage).toBe('DSA_ROUND_ACTIVE');
      expect(step2Data.announcement).toBe(
        "Now let's move on to your coding assessment. I have prepared your coding challenges. Please open the coding workspace displayed on your screen."
      );
      expect(step2Data.codingUrl).toMatch(/^\/candidate\/coding\/[0-9a-f-]{36}\?token=.+/i);
      const sessionId = step2Data.codingSession.sessionId;
      const issuedToken = new URL(step2Data.codingUrl, 'http://localhost:3000').searchParams.get('token')!;

      // 4. Duplicate trigger call is idempotent and returns same sessionId (never creates duplicate session)
      const dupTriggerRes = await orchestratePOST(
        makeJsonRequest(
          'http://localhost:3000/api/interview/orchestrate',
          'POST',
          {
            interview_id: interviewId,
            currentStage: 'TECHNICAL_INTERVIEW',
            askedTechnicalCount: 2,
            totalTechnicalQuestions: 3,
            candidateEmail: 'candidate@demo.com',
          },
          { 'x-interview-session-token': ivSessionToken }
        )
      );
      const dupTriggerData = await dupTriggerRes.json();
      expect(dupTriggerData.alreadyTriggered).toBe(true);
      expect(dupTriggerData.codingSession.sessionId).toBe(sessionId);
      const latestToken = new URL(dupTriggerData.codingUrl, 'http://localhost:3000').searchParams.get('token') || issuedToken;

      // 5. Page reload hydration via GET /api/interview/orchestrate preserves stage and sanitized codingUrl (no token leak)
      const reloadRes = await orchestrateGET(
        new NextRequest(
          `http://localhost:3000/api/interview/orchestrate?interview_id=${interviewId}&candidateEmail=candidate@demo.com`,
          { headers: { 'x-interview-session-token': ivSessionToken } }
        )
      );
      const reloadData = await reloadRes.json();
      expect(reloadRes.status).toBe(200);
      expect(reloadData.stage).toBe('DSA_ROUND_ACTIVE');
      expect(reloadData.codingUrl).toBe(`/candidate/coding/${sessionId}`);

      // 6. Session endpoint enforces token + email ownership & hides hidden_test_cases
      const { GET: sessionGET } = await import('../app/api/coding/session/[sessionId]/route');
      const unauthSessionRes = await sessionGET(
        new NextRequest(
          `http://localhost:3000/api/coding/session/${sessionId}?candidateEmail=other@example.com`,
          { headers: { 'x-coding-session-token': latestToken } }
        ),
        { params: Promise.resolve({ sessionId }) }
      );
      expect(unauthSessionRes.status).toBe(403);

      const authSessionRes = await sessionGET(
        new NextRequest(
          `http://localhost:3000/api/coding/session/${sessionId}?candidateEmail=candidate@demo.com`,
          { headers: { 'x-coding-session-token': latestToken } }
        ),
        { params: Promise.resolve({ sessionId }) }
      );
      const authSessionData = await authSessionRes.json();
      expect(authSessionRes.status).toBe(200);
      expect(authSessionData.interview.interview_id).toBe(interviewId);
      expect(authSessionData.questions).toHaveLength(1);
      expect(authSessionData.questions[0].title).toBe(seededCodingQ.title);
      expect(authSessionData.questions[0].hidden_test_cases).toBeUndefined();

      // 7. Submit solution via /api/coding/submit with session_id -> transitions to DSA_FOLLOW_UP
      const spy = vi.spyOn(axios, 'post');
      for (const tc of [...seededCodingQ.sample_cases, ...seededCodingQ.hidden_test_cases]) {
        spy.mockResolvedValueOnce({
          data: {
            status: { id: 3, description: 'Accepted' },
            stdout: b64(tc.expected_output),
            time: '0.02',
            memory: 8800,
          },
        });
      }

      const { POST: submitCodePOST } = await import('../app/api/coding/submit/route');
      const submitRes = await submitCodePOST(
        makeJsonRequest(
          'http://localhost:3000/api/coding/submit',
          'POST',
          {
            interview_id: interviewId,
            session_id: sessionId,
            question_id: authSessionData.questions[0].id,
            language: 'python',
            source_code: 'print("ok")',
            candidate_email: 'candidate@demo.com',
            finalize_round: true,
          },
          { 'x-coding-session-token': latestToken }
        )
      );
      expect(submitRes.status).toBe(200);

      // 8. Orchestrator now reports DSA_FOLLOW_UP with followUpSummary
      const afterSubmitOrch = await orchestrateGET(
        new NextRequest(
          `http://localhost:3000/api/interview/orchestrate?interview_id=${interviewId}&candidateEmail=candidate@demo.com`,
          { headers: { 'x-interview-session-token': ivSessionToken } }
        )
      );
      const afterSubmitData = await afterSubmitOrch.json();
      expect(afterSubmitData.stage).toBe('DSA_FOLLOW_UP');
      expect(afterSubmitData.followUpSummary).toBeDefined();
      expect(afterSubmitData.followUpSummary.questionTitle).toBe(seededCodingQ.title);
    });

    it('handles Vapi tool-calls webhook to trigger DSA session creation deterministically and rejects illegal state transitions', async () => {
      await dbService.createUser({
        id: 'recruiter-vapi-tool-id',
        email: 'recruiter@demo.com',
        role: 'recruiter',
        credits: 5,
      });
      const vapiAuthSpy = mockAuthUser('recruiter@demo.com', 'recruiter-vapi-tool-id');

      const [seededCodingQ] = buildDeterministicCodingQuestions({
        jobPosition: 'Backend Engineer',
        jobDescription: 'Node.js, PostgreSQL, and Data Structures.',
        difficulty: 'Medium',
        topics: ['Arrays'],
        languages: ['python'],
        questionCount: 1,
      });

      const { POST: createInterviewPOST } = await import('../app/api/interview/create/route');
      const createRes = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: 'recruiter@demo.com',
          jobPosition: 'Backend Engineer',
          jobDescription: 'Node.js, PostgreSQL, and Data Structures.',
          duration: '30 mins',
          type: 'Technical',
          questionList: [{ question: 'Explain event loop phases in Node.js.' }],
          codingEnabled: true,
          codingConfig: {
            enabled: true,
            languages: ['python'],
            difficulty: 'Medium',
            questionCount: 1,
            durationMinutes: 30,
            topics: ['Arrays'],
            triggerMode: 'after_technical',
            evaluationCriteria: {
              correctnessWeight: 50,
              efficiencyWeight: 20,
              codeQualityWeight: 15,
              edgeCaseWeight: 15,
              showFeedbackToCandidate: true,
            },
            questions: [seededCodingQ],
          },
          idempotencyKey: `test-vapi-tool-${Date.now()}`,
        })
      );
      const createData = await createRes.json();
      vapiAuthSpy.mockRestore();
      expect(createRes.status).toBe(200);
      const interviewId = createData.interview.interview_id;

      // Simulate authenticated Vapi server tool-calls webhook
      const { POST: vapiWebhookPOST } = await import('../app/api/webhook/vapi/route');
      const prevSecret = process.env.VAPI_WEBHOOK_SECRET;
      const prevPriv = process.env.VAPI_PRIVATE_KEY;
      process.env.VAPI_WEBHOOK_SECRET = 'test-vapi-tool-secret';

      try {
        const webhookRes = await vapiWebhookPOST(
          makeJsonRequest(
            `http://localhost:3000/api/webhook/vapi?interview_id=${interviewId}`,
            'POST',
            {
              message: {
                type: 'tool-calls',
                call: {
                  id: 'vapi-call-tool-1',
                  metadata: {
                    interview_id: interviewId,
                    candidateEmail: 'candidate@demo.com',
                    candidateName: 'Bob Candidate',
                  },
                },
                toolCallList: [
                  {
                    id: 'tc-1',
                    function: {
                      name: 'trigger_dsa_coding_round',
                      arguments: JSON.stringify({
                        currentStage: 'TECHNICAL_INTERVIEW',
                        askedTechnicalCount: 1,
                      }),
                    },
                  },
                ],
              },
            },
            { 'x-vapi-secret': 'test-vapi-tool-secret' }
          )
        );
        const webhookData = await webhookRes.json();
        expect(webhookRes.status).toBe(200);
        expect(webhookData.results).toHaveLength(1);
        const parsedToolResult = JSON.parse(webhookData.results[0].result);
        expect(parsedToolResult.shouldTriggerDSA).toBe(true);
        expect(parsedToolResult.stage).toBe('DSA_ROUND_ACTIVE');
        expect(parsedToolResult.codingUrl).toMatch(/^\/candidate\/coding\/[0-9a-f-]{36}\?token=.+/i);
        expect(parsedToolResult.announcement).toBe(
          "Now let's move on to your coding assessment. I have prepared your coding challenges. Please open the coding workspace displayed on your screen."
        );

        const { canTransitionStage } = await import('../services/interviewOrchestrator');
        expect(canTransitionStage('TECHNICAL_INTERVIEW', 'DSA_TRANSITION_PENDING')).toBe(true);
        expect(canTransitionStage('INTERVIEW_COMPLETED', 'DSA_ROUND_ACTIVE')).toBe(false);
      } finally {
        if (prevSecret !== undefined) process.env.VAPI_WEBHOOK_SECRET = prevSecret;
        else delete process.env.VAPI_WEBHOOK_SECRET;
        if (prevPriv !== undefined) process.env.VAPI_PRIVATE_KEY = prevPriv;
      }
    });
  });

  describe('6. Atomic Interview Creation, coding_rounds Persistence, Rollback & Credit Protection', () => {
    it('deducts credit once on idempotent retry, rolls back on coding_rounds failure, and preserves non-DSA flow', async () => {
      await dbService.createUser({
        id: 'recruiter-atomic-test-id',
        email: 'atomic.recruiter@demo.com',
        role: 'recruiter',
        credits: 5,
      });
      mockAuthUser('atomic.recruiter@demo.com', 'recruiter-atomic-test-id');

      const { POST: createInterviewPOST } = await import('../app/api/interview/create/route');
      const [seededCodingQ] = buildDeterministicCodingQuestions({
        jobPosition: 'Backend Engineer',
        jobDescription: 'Python and SQL systems.',
        difficulty: 'Easy',
        topics: ['Arrays'],
        languages: ['python'],
        questionCount: 1,
      });

      // 1. Create DSA-enabled interview with explicit idempotencyKey
      const dsaIdemKey = `atomic-dsa-${Date.now()}`;
      const dsaRes1 = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: 'atomic.recruiter@demo.com',
          jobPosition: 'Backend Engineer',
          jobDescription: 'Build scalable Python services and solve DSA problems.',
          duration: '30 mins',
          type: 'Technical',
          questionList: [{ question: 'Explain indexing in PostgreSQL.' }],
          codingEnabled: true,
          codingConfig: {
            enabled: true,
            languages: ['python'],
            difficulty: 'Easy',
            questionCount: 1,
            durationMinutes: 30,
            topics: ['Arrays'],
            evaluationCriteria: {
              correctnessWeight: 50,
              efficiencyWeight: 20,
              codeQualityWeight: 15,
              edgeCaseWeight: 15,
              showFeedbackToCandidate: true,
            },
            questions: [seededCodingQ],
          },
          idempotencyKey: dsaIdemKey,
        })
      );
      const dsaData1 = await dsaRes1.json();
      expect(dsaRes1.status).toBe(200);
      expect(dsaData1.success).toBe(true);
      expect(dsaData1.remainingCredits).toBe(4);
      expect(dsaData1.codingRound).toBeTruthy();
      expect(dsaData1.codingRound.interview_id).toBe(dsaData1.interview.interview_id);
      expect(dsaData1.interviewLink).toContain(`/interview/${dsaData1.interview.interview_id}`);

      // 2. Duplicate retry with same idempotencyKey must NOT deduct another credit
      const dsaRes2 = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: 'atomic.recruiter@demo.com',
          jobPosition: 'Backend Engineer',
          jobDescription: 'Build scalable Python services and solve DSA problems.',
          duration: '30 mins',
          type: 'Technical',
          questionList: [{ question: 'Explain indexing in PostgreSQL.' }],
          codingEnabled: true,
          codingConfig: {
            enabled: true,
            languages: ['python'],
            difficulty: 'Easy',
            questionCount: 1,
            durationMinutes: 30,
            topics: ['Arrays'],
            evaluationCriteria: {
              correctnessWeight: 50,
              efficiencyWeight: 20,
              codeQualityWeight: 15,
              edgeCaseWeight: 15,
              showFeedbackToCandidate: true,
            },
            questions: [seededCodingQ],
          },
          idempotencyKey: dsaIdemKey,
        })
      );
      const dsaData2 = await dsaRes2.json();
      expect(dsaRes2.status).toBe(200);
      expect(dsaData2.remainingCredits).toBe(4);
      const recruiterAfterRetry = await dbService.getUser('atomic.recruiter@demo.com');
      expect(recruiterAfterRetry?.credits).toBe(4);

      // 3. Non-DSA interview still works cleanly and deducts 1 credit (4 -> 3)
      const nonDsaRes = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          userEmail: 'atomic.recruiter@demo.com',
          jobPosition: 'Product Manager',
          jobDescription: 'Lead product discovery, roadmaps, and execution.',
          duration: '20 mins',
          type: 'Problem-Solving',
          questionList: [{ question: 'How do you prioritize roadmap items?' }],
          codingEnabled: false,
          idempotencyKey: `atomic-nondsa-${Date.now()}`,
        })
      );
      const nonDsaData = await nonDsaRes.json();
      expect(nonDsaRes.status).toBe(200);
      expect(nonDsaData.success).toBe(true);
      expect(nonDsaData.codingEnabled).toBe(false);
      expect(nonDsaData.codingRound).toBeNull();
      expect(nonDsaData.remainingCredits).toBe(3);

      // 4. Failed DB persistence must NOT deduct credits or leave incomplete interview records
      const failInterviewId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const origSpy = vi
        .spyOn(dbService, 'createInterviewAndDeductCreditAtomic')
        .mockResolvedValueOnce({
          success: false,
          error: "Failed to persist coding_rounds record: Could not find the table 'public.coding_rounds' in the schema cache",
          remainingCredits: 3,
        });

      const failedRes = await createInterviewPOST(
        makeJsonRequest('http://localhost:3000/api/interview/create', 'POST', {
          interviewId: failInterviewId,
          userEmail: 'atomic.recruiter@demo.com',
          jobPosition: 'Backend Engineer',
          jobDescription: 'Build scalable Python services and solve DSA problems.',
          duration: '30 mins',
          type: 'Technical',
          questionList: [{ question: 'Explain caching.' }],
          codingEnabled: true,
          codingConfig: {
            enabled: true,
            languages: ['python'],
            difficulty: 'Easy',
            questionCount: 1,
            durationMinutes: 30,
            topics: ['Arrays'],
            evaluationCriteria: {
              correctnessWeight: 50,
              efficiencyWeight: 20,
              codeQualityWeight: 15,
              edgeCaseWeight: 15,
              showFeedbackToCandidate: true,
            },
            questions: [seededCodingQ],
          },
          idempotencyKey: `atomic-fail-${Date.now()}`,
        })
      );
      origSpy.mockRestore();

      expect(failedRes.status).toBe(500);
      const recruiterAfterFail = await dbService.getUser('atomic.recruiter@demo.com');
      expect(recruiterAfterFail?.credits).toBe(3);
      const orphanInterview = await dbService.getInterviewById(failInterviewId);
      expect(orphanInterview).toBeNull();
    });
  });
});
