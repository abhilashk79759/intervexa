import { describe, it, expect, beforeEach } from 'vitest';
import { dbService } from '../services/dbService';
import { Interview } from '../types/database';
import { v4 as uuidv4 } from 'uuid';

describe('Interview Creation Unit Tests', () => {
  const testEmail = `recruiter-create-${Date.now()}@test.com`;

  beforeEach(async () => {
    await dbService.createUser({
      email: testEmail,
      credits: 5,
      role: 'recruiter',
    });
  });

  it('creates an interview with UUID and valid parameters', async () => {
    const interviewId = uuidv4();
    const interviewData: Interview = {
      interview_id: interviewId,
      userEmail: testEmail,
      jobPosition: 'Staff Systems Architect',
      jobDescription: 'Architect high-throughput microservices using Go and distributed consensus.',
      duration: '30 mins',
      type: 'Technical',
      questionList: [
        {
          question: 'How do you approach distributed consensus and partitioned state?',
          category: 'Technical',
          expectedKeyPoints: ['Raft/Paxos understanding', 'Network partitioning handling'],
        },
      ],
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    };

    const created = await dbService.createInterview(interviewData);

    expect(created).toBeDefined();
    expect(created.interview_id).toBe(interviewId);
    expect(created.jobPosition).toBe('Staff Systems Architect');
    expect(created.type).toBe('Technical');
    expect(created.questionList.length).toBe(1);

    // Verify interview can be retrieved by ID
    const retrieved = await dbService.getInterviewById(interviewId);
    expect(retrieved).not.toBeNull();
    expect(retrieved?.userEmail.toLowerCase()).toBe(testEmail.toLowerCase());
  });

  it('retrieves recruiter interviews correctly', async () => {
    const list = await dbService.getInterviewsByRecruiter(testEmail);
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThanOrEqual(1);
  });
});
