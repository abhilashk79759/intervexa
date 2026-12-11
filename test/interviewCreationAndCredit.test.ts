import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { POST } from '../app/api/interview/create/route';
import { GET } from '../app/api/interview/[interview_id]/route';
import { dbService } from '../services/dbService';
import { authServer } from '../services/authServer';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';

describe('POST /api/interview/create - Validation, Atomic Credit Deduction & Link Tests', () => {
  let testEmail: string;
  let authSpy: ReturnType<typeof vi.spyOn>;

  async function authenticateAs(email: string) {
    const profile = await dbService.findExistingUserReadOnly({ email });
    if (!profile) {
      throw new Error(`Test setup error: ${email} does not exist in store`);
    }
    authSpy.mockResolvedValue({
      ok: true,
      authUser: { id: profile.id, email: profile.email, role: profile.role },
      profile,
    });
    return profile;
  }

  beforeEach(async () => {
    dbService.resetStore();
    testEmail = `recruiter-${Date.now()}-${Math.random().toString(36).substring(2, 7)}@example.com`;
    const created = await dbService.createUser({
      email: testEmail,
      credits: 3,
      role: 'recruiter',
    });
    authSpy = vi.spyOn(authServer, 'requireAuthenticatedUser').mockResolvedValue({
      ok: true,
      authUser: { id: created.id, email: created.email, role: 'recruiter' },
      profile: created,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [undefined, '30 mins'], ['30 mins', '30 mins'], ['45 Minutes', '45 mins'],
    ['60', '60 mins'], ['90 mins', '90 mins'], ['120 mins', '120 mins'],
    ['15 mins', null], ['20 mins', null], ['75 mins', null], ['120 minutes extra', null],
  ])('validates requested interview time %s and persists canonical time %s', async (requested, expected) => {
    const response = await POST(new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobPosition: 'Robotics Platform Developer', jobDescription: 'Build a robotics platform.',
        duration: requested, questionList: [{ question: 'How would you validate sensor data?' }],
      }),
    }));
    expect(response.status).toBe(expected === null ? 400 : 200);
    if (expected === null) {
      expect((await dbService.getUser(testEmail))?.credits).toBe(3);
      return;
    }
    const { interview } = await response.json();
    const saved = await dbService.getInterviewById(interview.interview_id);
    expect(saved?.duration).toBe(expected);
    expect(saved?.jobPosition).toBe('Robotics Platform Developer');
  });

  it('CRITICAL: successfully creates interview and does NOT throw "expected string, received null" when optional fields are null', async () => {
    const payload = {
      userId: null,
      userEmail: testEmail,
      jobPosition: 'Senior Frontend Developer',
      jobDescription: 'Build high performance Next.js and TypeScript user interfaces with Tailwind CSS.',
      duration: '30 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'How do Next.js Server Components differ from Client Components?',
          expectedKeyPoints: ['Zero-bundle size', 'Server rendering'],
        },
      ],
      // The exact fields that were causing "Invalid input: expected string, received null"
      resumeFilename: null,
      resumeUrl: null,
      resumeAnalysis: null,
      resumeMatch: null,
      companyName: null,
      experienceLevel: null,
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.interview).toBeDefined();
    expect(data.interview.interview_id).toBeDefined();
    // Verify genuine UUID format
    expect(data.interview.interview_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(data.interview.jobPosition).toBe('Senior Frontend Developer');
    expect(data.interview.credit_deducted).toBe(true);

    // Verify candidate link was generated properly using the actual interview UUID
    expect(data.interviewLink).toBe(`http://localhost:3000/interview/${data.interview.interview_id}`);

    // Verify exactly 1 credit was deducted (3 - 1 = 2)
    expect(data.remainingCredits).toBe(2);

    const user = await dbService.getUser(testEmail);
    expect(user?.credits).toBe(2);
  });

  it('supports alias fields: jobTitle, questions, interviewType, and recruiterId', async () => {
    const payload = {
      recruiterId: null,
      email: testEmail,
      jobTitle: 'Backend Go Specialist',
      jobDescription: 'Design scalable distributed systems and gRPC microservices with Postgres.',
      duration: '45 mins',
      interviewType: 'Problem-Solving',
      questions: [
        {
          question: 'How do you prevent goroutine leaks under heavy network latency?',
          expectedKeyPoints: ['Context cancellation', 'Timeout channels'],
        },
      ],
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.interview.jobPosition).toBe('Backend Go Specialist');
    expect(data.interview.type).toBe('Problem-Solving');
    expect(data.interview.questionList.length).toBe(1);
    expect(data.remainingCredits).toBe(2);
  });

  it('fails with meaningful validation messages for required fields', async () => {
    // 1. Missing job position
    const req1 = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userEmail: testEmail,
        jobPosition: 'A', // too short
        jobDescription: 'A valid description of sufficient length.',
        questionList: [{ question: 'Sample question?' }],
      }),
    });
    const res1 = await POST(req1);
    const data1 = await res1.json();
    expect(res1.status).toBe(400);
    expect(data1.error).toContain('Job position must be at least 2 characters');

    // 2. Missing/short job description
    const req2 = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userEmail: testEmail,
        jobPosition: 'Valid Position',
        jobDescription: 'Too short',
        questionList: [{ question: 'Sample question?' }],
      }),
    });
    const res2 = await POST(req2);
    const data2 = await res2.json();
    expect(res2.status).toBe(400);
    expect(data2.error).toContain('Job description must be at least 10 characters');

    // 3. Empty question list
    const req3 = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userEmail: testEmail,
        jobPosition: 'Valid Position',
        jobDescription: 'A valid description of sufficient length.',
        questionList: [],
      }),
    });
    const res3 = await POST(req3);
    const data3 = await res3.json();
    expect(res3.status).toBe(400);
    expect(data3.error).toContain('At least one interview question is required');
  });

  it('rejects interview creation with 402 when recruiter balance is 0 and does NOT deduct credits', async () => {
    // Create zero credit recruiter
    const brokeEmail = `broke-${Date.now()}@example.com`;
    await dbService.createUser({
      email: brokeEmail,
      credits: 0,
      role: 'recruiter',
    });
    await authenticateAs(brokeEmail);

    const payload = {
      userEmail: brokeEmail,
      jobPosition: 'DevOps Engineer',
      jobDescription: 'Maintain Kubernetes clusters and Terraform infrastructure.',
      questionList: [{ question: 'How do you handle zero-downtime database migrations?' }],
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(402);
    expect(data.error).toContain('Insufficient credits');

    // Verify balance is still 0
    const user = await dbService.getUser(brokeEmail);
    expect(user?.credits).toBe(0);
  });

  it('prevents double credit deduction when multiple identical requests are submitted (idempotency)', async () => {
    const interviewId = uuidv4();
    const idempotencyKey = `test_idem_${interviewId}`;

    const payload = {
      interviewId,
      idempotencyKey,
      userEmail: testEmail,
      jobPosition: 'Staff Security Engineer',
      jobDescription: 'Conduct threat modeling, penetration testing, and security code reviews.',
      questionList: [{ question: 'How do you secure OAuth 2.0 PKCE against authorization code injection?' }],
    };

    // First submission
    const req1 = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const res1 = await POST(req1);
    const data1 = await res1.json();

    expect(res1.status).toBe(200);
    expect(data1.success).toBe(true);
    expect(data1.remainingCredits).toBe(2);

    // Duplicate submission with same idempotencyKey & interviewId
    const req2 = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const res2 = await POST(req2);
    const data2 = await res2.json();

    expect(res2.status).toBe(200);
    expect(data2.success).toBe(true);
    // Balance must NOT be deducted again (still 2, not 1)
    expect(data2.remainingCredits).toBe(2);

    const user = await dbService.getUser(testEmail);
    expect(user?.credits).toBe(2);
  });

  it('ensures candidate can load the created interview link without zero-credit errors because credit was already deducted', async () => {
    // 1. Recruiter with exactly 1 credit creates an interview
    const singleCreditEmail = `single-${Date.now()}@example.com`;
    await dbService.createUser({
      email: singleCreditEmail,
      credits: 1,
      role: 'recruiter',
    });
    await authenticateAs(singleCreditEmail);

    const payload = {
      userEmail: singleCreditEmail,
      jobPosition: 'Full Stack Engineer',
      jobDescription: 'Full stack development with Next.js, Node.js, and Supabase Postgres.',
      questionList: [{ question: 'Explain SQL indexing.' }],
    };

    const createReq = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const createRes = await POST(createReq);
    const createData = await createRes.json();

    expect(createRes.status).toBe(200);
    expect(createData.remainingCredits).toBe(0); // Recruiter now has 0 credits remaining
    const interviewId = createData.interview.interview_id;

    // 2. Candidate loads the interview via GET /api/interview/[interview_id]
    const getReq = new NextRequest(`http://localhost:3000/api/interview/${interviewId}`);
    const getRes = await GET(getReq, { params: { interview_id: interviewId } });
    const getData = await getRes.json();

    // Since credit was already deducted at creation, candidate access is NOT blocked!
    expect(getRes.status).toBe(200);
    expect(getData.interview).toBeDefined();
    expect(getData.interview.interview_id).toBe(interviewId);
    expect(getData.interview.jobPosition).toBe('Full Stack Engineer');
  });

  it('Scenario 2: Never auto-provisions missing recruiter accounts with 5 free credits', async () => {
    const missingProfileEmail = `brand-new-recruiter-${Date.now()}@example.com`;
    const missingAuthId = uuidv4();

    // Verify user profile does NOT exist prior to request
    const beforeUser = await dbService.findExistingUserReadOnly({ email: missingProfileEmail });
    expect(beforeUser).toBeNull();

    // Without an existing DB profile, authServer rejects instead of provisioning 5 free credits
    authSpy.mockRestore();

    const payload = {
      userId: missingAuthId,
      userEmail: missingProfileEmail,
      jobPosition: 'Data Platform Engineer',
      jobDescription: 'Build event-driven data streaming pipelines with Apache Kafka, Spark, and Postgres.',
      duration: '30 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'How do you handle consumer group rebalancing in Kafka?',
          expectedKeyPoints: ['Cooperative sticky assignor', 'Static group membership'],
        },
      ],
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);

    const afterUser = await dbService.findExistingUserReadOnly({ email: missingProfileEmail });
    expect(afterUser).toBeNull();
  });

  it('Scenario 3: Rejects supplied userId mismatch against verified recruiter session with 403', async () => {
    const divergedEmail = `diverged-${Date.now()}@example.com`;
    const legacyDbId = uuidv4();
    const spoofedAuthId = uuidv4();

    await dbService.createUser({
      id: legacyDbId,
      email: divergedEmail,
      credits: 4,
      role: 'recruiter',
    });
    await authenticateAs(divergedEmail);

    const payload = {
      userId: spoofedAuthId,
      userEmail: divergedEmail,
      jobPosition: 'Site Reliability Engineer',
      jobDescription: 'Manage multi-region Kubernetes clusters and high-availability PostgreSQL deployments.',
      duration: '45 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'Explain the difference between RPO and RTO in disaster recovery planning.',
        },
      ],
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);

    const unchangedUser = await dbService.findExistingUserReadOnly({ email: divergedEmail });
    expect(unchangedUser?.id).toBe(legacyDbId);
    expect(unchangedUser?.credits).toBe(4);
  });

  it('Scenario 5: Rejects request with 401 Unauthorized when authenticated session is missing', async () => {
    authSpy.mockRestore();
    const payload = {
      // No auth session cookies or bearer token
      jobPosition: 'Product Designer',
      jobDescription: 'Lead product design and design systems for enterprise SaaS applications.',
      duration: '45 mins',
      type: 'Technical',
      questionList: [{ question: 'Describe your design process.' }],
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(401);
    expect(data.error).toContain('Authentication required');
  });

  it('Scenario 7: Does NOT deduct credit when interview validation or creation fails', async () => {
    const user = await dbService.getUser(testEmail);
    const initialCredits = user?.credits ?? 3;

    // Send invalid payload (missing questions)
    const invalidPayload = {
      userEmail: testEmail,
      jobPosition: 'QA Engineer',
      jobDescription: 'Build automated test suites with Vitest, Playwright, and Cypress.',
      questionList: [], // Invalid: empty questions
    };

    const req = new NextRequest('http://localhost:3000/api/interview/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invalidPayload),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);

    // Verify that credit balance was NOT touched
    const refreshedUser = await dbService.getUser(testEmail);
    expect(refreshedUser?.credits).toBe(initialCredits);
  });
});
