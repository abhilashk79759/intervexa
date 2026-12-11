import { describe, it, expect } from 'vitest';
import { dbService } from '../services/dbService';
import { generateInterviewQuestions, evaluateInterviewTranscript } from '../services/openRouterService';
import { Interview, InterviewResult } from '../types/database';
import { v4 as uuidv4 } from 'uuid';

describe('End-to-End AI Recruitment Workflow Test', () => {
  it('covers full cycle: recruiter onboarding -> AI interview creation & credit deduction -> candidate interview session & transcript -> LLM evaluation report generation -> recruiter review', async () => {
    // 1. Recruiter Onboarding / Login
    const recruiterEmail = `recruiter-e2e-${Date.now()}@company.com`;
    const initialUser = await dbService.createUser({
      email: recruiterEmail,
      credits: 5,
      role: 'recruiter',
    });

    expect(initialUser).toBeDefined();
    expect(initialUser.credits).toBe(5);
    expect(initialUser.role).toBe('recruiter');

    // 2. AI Question Generation for Job Description
    const jobPosition = 'Lead AI Systems Engineer';
    const jobDescription = 'Responsible for integrating LLMs with real-time speech engines and scalable PostgreSQL backends.';

    const questions = await generateInterviewQuestions({
      jobPosition,
      jobDescription,
      duration: '15 mins',
      type: 'Technical',
    });

    expect(questions.length).toBeGreaterThan(0);

    // 3. Interview Creation & Credit Deduction
    const deduction = await dbService.deductCredit(recruiterEmail, 1);
    expect(deduction.success).toBe(true);
    expect(deduction.newCredits).toBe(4);

    const interviewId = uuidv4();
    const createdInterview: Interview = {
      interview_id: interviewId,
      userEmail: recruiterEmail,
      jobPosition,
      jobDescription,
      duration: '15 mins',
      type: 'Technical',
      questionList: questions,
      created_at: new Date().toISOString(),
      link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    };

    await dbService.createInterview(createdInterview);

    // Verify interview exists in recruiter's interview list
    const recruiterInterviews = await dbService.getInterviewsByRecruiter(recruiterEmail);
    expect(recruiterInterviews.length).toBe(1);
    expect(recruiterInterviews[0].interview_id).toBe(interviewId);

    // 4. Candidate Completes Voice Interview Session
    const candidateName = 'Taylor Swift';
    const candidateEmail = 'taylor@example.com';
    const interviewTranscript = `
AI: Welcome Taylor! Could you tell me about your experience architecting AI pipelines?
Candidate: Certainly. Over the last three years, I designed voice streaming pipelines using WebSockets and LLM function calling with sub-500ms latency.
AI: How do you handle error states when an upstream AI service experiences rate limits?
Candidate: We implement exponential backoff with jitter and a fallback lightweight model queue to ensure uninterrupted user conversations.
`;

    // 5. LLM Evaluation & Result Persisting
    const evaluation = await evaluateInterviewTranscript({
      jobPosition: createdInterview.jobPosition,
      jobDescription: createdInterview.jobDescription,
      transcript: interviewTranscript,
    });

    expect(evaluation.scores.overall).toBeGreaterThanOrEqual(1);
    expect(evaluation.recommendations).toBeDefined();
    expect(['selected', 'rejected', 're-evaluate']).toContain(evaluation.decision);

    const candidateResult: InterviewResult = {
      interview_id: interviewId,
      fullname: candidateName,
      email: candidateEmail,
      conversation_transcript: interviewTranscript,
      scores: evaluation.scores,
      recommendations: evaluation.recommendations,
      decision: evaluation.decision,
    };

    const savedResult = await dbService.submitInterviewResult(candidateResult);
    expect(savedResult.id).toBeDefined();

    // 6. Recruiter Views Candidate Report in Dashboard
    const interviewCandidates = await dbService.getResultsByInterviewId(interviewId);
    expect(interviewCandidates.length).toBe(1);

    const candidateReport = interviewCandidates[0];
    expect(candidateReport.fullname).toBe(candidateName);
    expect(candidateReport.scores.overall).toBe(evaluation.scores.overall);
    expect(candidateReport.decision).toBe(evaluation.decision);
    expect(candidateReport.conversation_transcript).toContain('sub-500ms latency');

    // 7. Verify Recruiter Balance Updated
    const finalRecruiterState = await dbService.getUser(recruiterEmail);
    expect(finalRecruiterState?.credits).toBe(4);
  });
});
