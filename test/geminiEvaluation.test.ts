import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { evaluateAnswerWithGemini, isGeminiConfigured } from '../services/geminiEvaluationService';
import { POST as evaluateRoute } from '../app/api/evaluate/route';
import { POST as submitRoute } from '../app/api/candidate/submit/route';
import { dbService } from '../services/dbService';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';

beforeAll(() => {
  if (!process.env.GEMINI_API_KEY) {
    const envPath = path.resolve(__dirname, '../.env.local');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      content.split('\n').forEach((line) => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const idx = trimmed.indexOf('=');
          const key = trimmed.substring(0, idx).trim();
          const val = trimmed.substring(idx + 1).trim();
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      });
    }
  }
});

describe('Gemini AI Interview Answer Evaluation Integration', () => {
  it('confirms Gemini is configured on the server without client-side exposure', () => {
    expect(isGeminiConfigured()).toBe(true);
    expect(process.env.GEMINI_API_KEY).toBeDefined();
    // Verify NEXT_PUBLIC_GEMINI_API_KEY is not defined (Security rule)
    expect(process.env.NEXT_PUBLIC_GEMINI_API_KEY).toBeUndefined();
  });

  it('MUST give a very low score for the normalization misconception test case', async () => {
    // Exact Test Case from requirements:
    // Question: "What is normalization in DBMS?"
    // Candidate answer: "Normalization is used to make websites load faster."
    const result = await evaluateAnswerWithGemini({
      question: 'What is normalization in DBMS?',
      answer: 'Normalization is used to make websites load faster.',
      jobPosition: 'Database Administrator',
      jobDescription: 'Relational database schema design and optimization.',
      expectedKeyPoints: [
        'Minimizing data redundancy',
        'Preventing insertion, update, and deletion anomalies',
        'Normal forms (1NF, 2NF, 3NF, BCNF)',
      ],
    });

    // 1. Verify all required structured fields exist
    expect(result).toHaveProperty('score');
    expect(result).toHaveProperty('technical_correctness');
    expect(result).toHaveProperty('relevance');
    expect(result).toHaveProperty('completeness');
    expect(result).toHaveProperty('depth');
    expect(result).toHaveProperty('communication');
    expect(result).toHaveProperty('reason');
    expect(result).toHaveProperty('correct_concepts');
    expect(result).toHaveProperty('missing_concepts');
    expect(result).toHaveProperty('incorrect_claims');
    expect(result).toHaveProperty('strengths');
    expect(result).toHaveProperty('weaknesses');

    // 2. Strict Scoring Rules: Incorrect or unrelated answers MUST receive a very low score
    expect(result.score).toBeLessThanOrEqual(3);
    expect(result.technical_correctness).toBeLessThanOrEqual(3);
    expect(result.depth).toBeLessThanOrEqual(3);

    // 3. Check that the incorrect claim is captured
    const incorrectJoined = result.incorrect_claims.join(' ').toLowerCase();
    const reasonText = result.reason.toLowerCase();
    const flagsMisconception =
      incorrectJoined.includes('website') ||
      incorrectJoined.includes('fast') ||
      incorrectJoined.includes('load') ||
      reasonText.includes('website') ||
      reasonText.includes('fast') ||
      reasonText.includes('incorrect');

    expect(flagsMisconception).toBe(true);
  }, 35000);

  it('awards high scores when candidate provides a technically sound, thorough answer', async () => {
    const result = await evaluateAnswerWithGemini({
      question: 'What is normalization in DBMS?',
      answer:
        'Normalization is a database design technique used to organize tables in a relational database to minimize data redundancy and dependency. It divides large tables into smaller, well-structured tables and establishes relationships between them to prevent data anomalies such as insert, update, and delete anomalies. Common normal forms include 1NF for atomic values, 2NF to eliminate partial dependency on candidate keys, 3NF to eliminate transitive dependencies, and BCNF for stricter functional dependency compliance.',
      jobPosition: 'Senior Backend Engineer',
      jobDescription: 'Designing relational database schemas and data architectures.',
      expectedKeyPoints: [
        'Minimizing data redundancy',
        'Eliminating anomalies',
        'Normal forms 1NF, 2NF, 3NF, BCNF',
      ],
    });

    expect(result.score).toBeGreaterThanOrEqual(8);
    expect(result.technical_correctness).toBeGreaterThanOrEqual(8);
    expect(result.incorrect_claims.length).toBe(0);
    expect(result.correct_concepts.length).toBeGreaterThan(0);
  }, 35000);

  it('processes evaluation requests through POST /api/evaluate route', async () => {
    const req = new NextRequest('http://localhost:3000/api/evaluate', {
      method: 'POST',
      body: JSON.stringify({
        question: 'What is normalization in DBMS?',
        answer: 'Normalization is used to make websites load faster.',
        jobPosition: 'Backend Engineer',
        expectedKeyPoints: ['Data redundancy', 'Normal forms', 'Anomalies'],
      }),
    });

    const res = await evaluateRoute(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.evaluation).toBeDefined();
    expect(data.evaluation.score).toBeLessThanOrEqual(3);
    expect(data.evaluation.technical_correctness).toBeLessThanOrEqual(3);
  }, 35000);

  it('evaluates candidate submission through POST /api/candidate/submit using Gemini and stores results', async () => {
    const interviewId = uuidv4();
    const ownerEmail = 'gemini-recruiter@example.com';
    const candidateEmail = 'candidate-test@example.com';

    // 1. Create interview in database
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: ownerEmail,
      jobPosition: 'Database Systems Engineer',
      jobDescription: 'Designing robust database architectures and schemas.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'What is normalization in DBMS?',
          expectedKeyPoints: ['Data redundancy', 'Anomalies (insert, update, delete)', '1NF, 2NF, 3NF'],
        },
      ],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    });

    // 2. Submit candidate interview with incorrect answer
    const submitReq = new NextRequest('http://localhost:3000/api/candidate/submit', {
      method: 'POST',
      body: JSON.stringify({
        interview_id: interviewId,
        fullname: 'Misconception Candidate',
        email: candidateEmail,
        conversation_transcript: 'AI: What is normalization in DBMS?\nCandidate: Normalization is used to make websites load faster.',
      }),
    });

    const submitRes = await submitRoute(submitReq);
    expect(submitRes.status).toBe(200);

    const submitData = await submitRes.json();
    expect(submitData.success).toBe(true);
    expect(submitData.result).toBeDefined();
    expect(submitData.result.scores.technical).toBeLessThanOrEqual(3);
    expect(submitData.result.scores.overall).toBeLessThanOrEqual(3);
    expect(submitData.result.decision).toBe('rejected');
    expect(submitData.result.recommendations).toContain('Gemini AI Evaluation Engine');

    // Clean up test interview
    await dbService.deleteInterview(interviewId, ownerEmail);
  }, 35000);
});
