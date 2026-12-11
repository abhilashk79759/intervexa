import { describe, it, expect, beforeEach } from 'vitest';
import { FallbackStore } from '../services/dbService';

describe('Interview History Resolution for Recruiters and Candidates', () => {
  let store: FallbackStore;

  beforeEach(() => {
    store = new FallbackStore();
  });

  it('returns both candidate results and recruiter created interviews for a recruiter user', async () => {
    const recruiterEmail = 'recruiter@intellinterview.com';
    const candidateEmail = 'candidate@gmail.com';

    // 1. Recruiter creates an interview
    const createdInterview = await store.createInterview({
      useremail: recruiterEmail,
      jobposition: 'Machine Learning Engineer',
      jobdescription: 'Develop and evaluate deep learning pipelines.',
      duration: '30 mins',
      type: 'Technical',
      questionlist: ['What is gradient descent?', 'Explain transformers.'],
    });

    expect(createdInterview.interview_id).toBeDefined();

    // 2. Candidate attends and submits result for that interview
    await store.submitResult({
      interview_id: createdInterview.interview_id,
      fullname: 'Jane Doe',
      email: candidateEmail,
      conversation_transcript: 'AI: What is gradient descent?\nCandidate: It optimizes loss.',
      scores: {
        technical: 9,
        communication: 8,
        problem_solving: 9,
        experience: 8,
        overall: 8.5,
      },
      recommendations: 'Exceptional machine learning intuition.',
      decision: 'selected',
    });

    // Query history for recruiter: should find the candidate result linked to their interview!
    const recruiterHistory = await store.getResultsByCandidate(recruiterEmail);
    expect(recruiterHistory.length).toBe(1);
    expect(recruiterHistory[0].interview_id).toBe(createdInterview.interview_id);
    expect(recruiterHistory[0].jobPosition).toBe('Machine Learning Engineer');
    expect(recruiterHistory[0].decision).toBe('selected');
    expect(recruiterHistory[0].scores.overall).toBe(8.5);

    // Query history for candidate: should also find their submitted result!
    const candidateHistory = await store.getResultsByCandidate(candidateEmail);
    expect(candidateHistory.length).toBe(1);
    expect(candidateHistory[0].interview_id).toBe(createdInterview.interview_id);
    expect(candidateHistory[0].fullname).toBe('Jane Doe');
  });

  it('synthesizes pending interview record when an interview is created but not yet taken by candidates', async () => {
    const recruiterEmail = 'hiring.manager@company.org';

    // Recruiter creates interview with no submissions yet
    const interview = await store.createInterview({
      useremail: recruiterEmail,
      jobposition: 'Senior Backend Architect',
      jobdescription: 'Design distributed event streams with Kafka.',
      duration: '45 mins',
      type: 'System Design',
      questionlist: ['How to handle partition rebalancing?'],
    });

    // Query history
    const history = await store.getResultsByCandidate(recruiterEmail);
    expect(history.length).toBe(1);
    expect(history[0].interview_id).toBe(interview.interview_id);
    expect(history[0].jobPosition).toBe('Senior Backend Architect');
    expect(history[0].decision).toBe('pending');
    expect(history[0].scores.overall).toBe(0);
    expect(history[0].recommendations).toContain('Candidate evaluation pending');
  });

  it('does not duplicate results when both interview and result match user email', async () => {
    const userEmail = 'self.practice@intellinterview.com';

    const interview = await store.createInterview({
      useremail: userEmail,
      jobposition: 'Data Analyst',
      jobdescription: 'SQL and dashboarding.',
      duration: '15 mins',
      type: 'Technical',
      questionlist: ['Write a window function query.'],
    });

    await store.submitResult({
      interview_id: interview.interview_id,
      fullname: 'Self Practice User',
      email: userEmail,
      conversation_transcript: 'Full transcript here',
      scores: {
        technical: 7,
        communication: 7,
        problem_solving: 7,
        experience: 7,
        overall: 7,
      },
      recommendations: 'Solid performance.',
      decision: 're-evaluate',
    });

    const results = await store.getResultsByCandidate(userEmail);
    expect(results.length).toBe(1);
    expect(results[0].decision).toBe('re-evaluate');
  });
});
