import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { GET as getInterviewRoute } from '../app/api/interview/[interview_id]/route';
import { POST as createInterviewRoute } from '../app/api/interview/create/route';
import { GET as practiceRoute } from '../app/api/interview/practice/route';
import { NextRequest } from 'next/server';

describe('Comprehensive Interview ID Generation & Retrieval Fixes', () => {
  const recruiterEmail = `recruiter-e2e-${Date.now()}@example.com`;
  let recruiterUser: any;

  beforeEach(async () => {
    recruiterUser = await dbService.createUser({
      email: recruiterEmail,
      credits: 10,
      role: 'recruiter',
    });
    vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: recruiterUser.id, email: recruiterEmail.toLowerCase(), role: 'recruiter' },
      profile: recruiterUser,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Generates genuine RFC 4122 v4 UUID using crypto.randomUUID() and saves to Supabase/dbService', async () => {
    const interviewId = crypto.randomUUID();
    // Validate that generated ID strictly matches UUID regex
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(uuidRegex.test(interviewId)).toBe(true);

    const created = await dbService.createInterview({
      interview_id: interviewId,
      userEmail: recruiterEmail,
      jobPosition: 'Principal Cloud Architect',
      jobDescription: 'Architecting high-availability Kubernetes infrastructure and event-driven microservices.',
      duration: '20 mins',
      type: 'Technical',
      questionList: [
        {
          id: 'q-1',
          question: 'How do you design zero-downtime rolling deployments across multi-region Kubernetes clusters?',
          category: 'Cloud Architecture',
          expectedKeyPoints: ['Traffic shifting', 'Health probes', 'Canary deployments'],
        },
      ],
    });

    expect(created).toBeDefined();
    expect(created.interview_id).toBe(interviewId);
    expect(created.jobPosition).toBe('Principal Cloud Architect');

    // Retrieve by ID to verify database persistence
    const retrieved = await dbService.getInterviewById(interviewId);
    expect(retrieved).not.toBeNull();
    expect(retrieved?.interview_id).toBe(interviewId);
    expect(retrieved?.userEmail.toLowerCase()).toBe(recruiterEmail.toLowerCase());
  });

  it('2. API route /api/interview/create generates genuine UUID and returns candidate link with actual database UUID', async () => {
    const createReq = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'host': 'localhost:3000',
        'x-forwarded-proto': 'http',
      },
      body: JSON.stringify({
        userId: recruiterUser.id,
        userEmail: recruiterEmail,
        jobPosition: 'Senior TypeScript Developer',
        jobDescription: 'Building resilient full-stack systems with Next.js App Router and PostgreSQL.',
        duration: '15 mins',
        type: 'Technical',
        questionList: [
          {
            id: 'q-1',
            question: 'Explain TypeScript strict type narrowing and discrimination unions.',
          },
        ],
      }),
    });

    const createRes = await createInterviewRoute(createReq);
    expect(createRes.status).toBe(200);

    const createData = await createRes.json();
    expect(createData.success).toBe(true);
    expect(createData.interview).toBeDefined();

    const actualId = createData.interview.interview_id;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(uuidRegex.test(actualId)).toBe(true);
    expect(actualId).not.toBe('11111111-2222-3333-4444-555555555555');

    // Verify interviewLink uses the actual database UUID
    expect(createData.interviewLink).toBe(`http://localhost:3000/interview/${actualId}`);
  });

  it('3. GET /api/interview/[interview_id] properly validates UUID format before querying', async () => {
    // Malformed non-UUID format
    const badReq = new NextRequest('http://localhost:3000/api/interview/not-a-valid-uuid');
    const badRes = await getInterviewRoute(badReq, { params: { interview_id: 'not-a-valid-uuid' } });

    expect(badRes.status).toBe(400);
    const badData = await badRes.json();
    expect(badData.error).toBe('Invalid interview ID format. Must be a valid UUID.');
  });

  it('4. GET /api/interview/[interview_id] returns 404 with proper error message when interview is missing', async () => {
    const missingUuid = crypto.randomUUID();
    const missingReq = new NextRequest(`http://localhost:3000/api/interview/${missingUuid}`);
    const missingRes = await getInterviewRoute(missingReq, { params: { interview_id: missingUuid } });

    expect(missingRes.status).toBe(404);
    const missingData = await missingRes.json();
    expect(missingData.error).toBe('Interview not found');
  });

  it('5. Candidate can retrieve existing interview details by valid UUID without recruiter auth', async () => {
    const interviewId = crypto.randomUUID();
    await dbService.createInterview({
      interview_id: interviewId,
      userEmail: recruiterEmail,
      jobPosition: 'AI Infrastructure Engineer',
      jobDescription: 'Managing LLM fine-tuning clusters and low-latency inference pipelines.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [{ question: 'How do you optimize vLLM batching for throughput?' }],
    });

    // Candidate request from external client (no credentials, no recruiter token)
    const candidateReq = new NextRequest(`http://localhost:3000/api/interview/${interviewId}`);
    const candidateRes = await getInterviewRoute(candidateReq, { params: { interview_id: interviewId } });

    expect(candidateRes.status).toBe(200);
    const data = await candidateRes.json();
    expect(data.interview).toBeDefined();
    expect(data.interview.interview_id).toBe(interviewId);
    expect(data.interview.jobPosition).toBe('AI Infrastructure Engineer');
  });

  it('6. Practice route /api/interview/practice returns genuine UUID and never a hardcoded dummy', async () => {
    const practiceReq = new NextRequest('http://localhost:3000/api/interview/practice');
    const practiceRes = await practiceRoute(practiceReq);

    expect(practiceRes.status).toBe(200);
    const practiceData = await practiceRes.json();
    expect(practiceData.success).toBe(true);
    expect(practiceData.interviewId).toBeDefined();

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(uuidRegex.test(practiceData.interviewId)).toBe(true);
    expect(practiceData.interviewId).not.toBe('11111111-2222-3333-4444-555555555555');
  });

  it('7. Recruiter dashboard retrieves all interview records with their genuine IDs', async () => {
    const iv1 = crypto.randomUUID();
    const iv2 = crypto.randomUUID();

    await dbService.createInterview({
      interview_id: iv1,
      userEmail: recruiterEmail,
      jobPosition: 'Frontend Architect',
      jobDescription: 'React and Web Performance.',
      questionList: [{ question: 'Core Web Vitals?' }],
    });

    await dbService.createInterview({
      interview_id: iv2,
      userEmail: recruiterEmail,
      jobPosition: 'Backend Architect',
      jobDescription: 'Go and distributed databases.',
      questionList: [{ question: 'Consensus mechanisms?' }],
    });

    const recruiterInterviews = await dbService.getInterviewsByRecruiter(recruiterEmail);
    expect(recruiterInterviews.length).toBeGreaterThanOrEqual(2);

    const ids = recruiterInterviews.map((i) => i.interview_id);
    expect(ids).toContain(iv1);
    expect(ids).toContain(iv2);
  });
});
