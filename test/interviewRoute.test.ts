import { describe, it, expect } from 'vitest';
import { GET } from '../app/api/interview/[interview_id]/route';
import { dbService } from '../services/dbService';
import { NextRequest } from 'next/server';
import { v4 as uuidv4 } from 'uuid';

describe('GET /api/interview/[interview_id] Route Tests', () => {
  it('returns 404 with { "error": "Interview not found" } when interview does not exist', async () => {
    const randomId = uuidv4();
    const req = new NextRequest(`http://localhost:3000/api/interview/${randomId}`);
    const response = await GET(req, { params: { interview_id: randomId } });
    
    expect(response.status).toBe(404);
    const data = await response.json();
    expect(data).toEqual({ error: 'Interview not found' });
  });

  it('returns 200 with exact { "interview": <record> } format when interview exists', async () => {
    const interviewId = uuidv4();
    const created = await dbService.createInterview({
      interview_id: interviewId,
      userEmail: 'recruiter-test@company.com',
      jobPosition: 'AI Prompt Engineer',
      jobDescription: 'Design few-shot prompts and evaluate hallucination rates.',
      duration: '15 mins',
      type: 'Technical',
      questionList: [{ question: 'How do you mitigate LLM hallucination?' }],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    });

    const req = new NextRequest(`http://localhost:3000/api/interview/${interviewId}`);
    const response = await GET(req, { params: { interview_id: interviewId } });

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.interview).toBeDefined();
    expect(data.interview.interview_id).toBe(interviewId);
    expect(data.interview.jobPosition).toBe('AI Prompt Engineer');
    // Ensure exact format { interview: ... } without extra top-level keys
    expect(Object.keys(data)).toEqual(['interview']);

    // Clean up
    await dbService.deleteInterview(interviewId, 'recruiter-test@company.com');
  });

  it('returns 400 for malformed non-UUID interview_id with proper error format', async () => {
    const req = new NextRequest('http://localhost:3000/api/interview/invalid-id-xyz');
    const response = await GET(req, { params: { interview_id: 'invalid-id-xyz' } });

    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toBe('Invalid interview ID format. Must be a valid UUID.');
  });
});
