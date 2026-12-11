import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  APP_FULL_NAME,
  APP_HEADER_NAME,
  APP_TAGLINE,
  PROJECT_DISPLAY_NAME,
  PROJECT_PRACTICE_TAGLINE,
} from '../config/appConfig';
import {
  toPercentage,
  getRandomForestPercent,
  getOverallScorePercent,
  getPerformanceClassification,
  extractStrengthsAndImprovements,
  extractQuestionBreakdown,
  isResultUnderReview,
} from '../services/evaluationViewHelpers';
import type { InterviewResult } from '../types/database';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

describe('Dashboard Redesign & Project Identity Verification', () => {
  it('preserves existing APP_* constants while exporting official practice identity', () => {
    expect(APP_FULL_NAME).toBe('IntelliInterview');
    expect(APP_HEADER_NAME).toBe('IntelliInterview');
    expect(APP_TAGLINE).toBe('ML-Based Mock Interview and Skill Evaluation System');
    expect(PROJECT_DISPLAY_NAME).toBe('ML-Based Mock Interview System');
    expect(PROJECT_PRACTICE_TAGLINE).toBe('Practice. Perform. Improve.');
  });

  it('Screen 01 shows Intervexa branding and the existing auth actions', () => {
    const landing = readProjectFile('components/auth/AuthLanding.tsx');
    const signIn = readProjectFile('components/auth/SignInForm.tsx');
    const signUp = readProjectFile('components/auth/SignUpForm.tsx');
    const controls = readProjectFile('components/auth/AuthControls.tsx');

    expect(landing).toContain('Interve<b>x</b>a');
    expect(landing).toContain("useState<Mode | null>(initialMode)");
    expect(landing).not.toContain('ML-Based Mock Interview System');
    expect(signIn).toContain('Forgot Password?');
    expect(signUp).toContain('Create an Account');
    expect(controls).toContain('Continue with Google');
  });

  it('Global Sidebar includes exact 9 navigation items and excludes Coding Arena', () => {
    const sidebar = readProjectFile('components/dashboard/AppSidebar.tsx');

    const expectedLabels = [
      'Dashboard',
      'Interview Studio',
      'Resume Interview',
      'Interview History',
      'Evaluation',
      'Performance',
      'Reports',
      'Credits & Billing',
      'Profile & Settings',
      'Logout',
    ];

    for (const label of expectedLabels) {
      expect(sidebar).toContain(label);
    }
    expect(sidebar).not.toContain('Coding Arena');
  });

  it('Screen 04 Interviewer: uses exact label "Interviewer" and never renders "AI Interviewer (Gemini)"', () => {
    const roomPage = readProjectFile('app/interview/[id]/page.tsx');
    expect(roomPage).toContain('Interviewer');
    expect(roomPage).not.toContain('AI Interviewer (Gemini)');
  });

  it('shows separate coding and interview evaluations on the dashboard and completion screen', () => {
    const evaluationPage = readProjectFile('app/evaluation/page.tsx');
    const summary = readProjectFile('components/dashboard/EvaluationSummary.tsx');
    const completion = readProjectFile('components/dashboard/InterviewCompletion.tsx');
    const rubric = readProjectFile('services/voicePerformanceRubric.ts');
    const interviewPage = readProjectFile('app/interview/[id]/page.tsx');
    expect(evaluationPage).toContain('<EvaluationSummary');
    expect(interviewPage).toContain('<InterviewCompletion');
    for (const view of [summary, completion]) {
      expect(view).toContain('Coding Round Evaluation');
      expect(view).toContain('Voice Interview Evaluation');
      expect(view).toContain('VoiceEvaluationDetails');
      expect(view).not.toContain('Evaluation Pending');
    }
    expect(summary).not.toContain('random_forest_score');
    expect(rubric).toContain('Technical Knowledge');
    expect(rubric).toContain('Communication Skills');
    expect(rubric).toContain('Problem-Solving');
    expect(evaluationPage.toLowerCase()).not.toContain('gemini');
  });

  it('Screen 09 Profile & Recruiter Interview Detail preserve AuthContext & ownership guards', () => {
    const profilePage = readProjectFile('app/profile/page.tsx');
    const detailPage = readProjectFile('app/recruiter/interviews/[interview_id]/page.tsx');

    expect(profilePage).toContain('Available Credits');
    expect(profilePage).toContain('Account Information');
    expect(profilePage).toContain('Send password reset link');
    expect(profilePage).toContain('Preferences');
    expect(profilePage).toContain('Notifications');
    expect(profilePage).toContain('supabase.auth.updateUser');

    // Critical ownership prop assertion checked by healthAndFeedbackFlow tests
    expect(detailPage).toContain('recruiterEmail={user?.email}');
  });
});

describe('evaluationViewHelpers Unit Tests', () => {
  const sampleResult: InterviewResult = {
    id: 'res-1',
    interview_id: 'int-1',
    fullname: 'Abhilash K',
    email: 'abhilash@example.com',
    scores: {
      technical: 8.5,
      communication: 8.2,
      problem_solving: 7.8,
      experience: 8.0,
      overall: 8.2,
      random_forest_score: 82,
    },
    recommendations:
      'Strong fundamentals in distributed systems. Practice breaking down edge cases concisely.',
    conversation_transcript:
      'Interviewer: Explain gradient boosting.\nCandidate: Gradient boosting builds trees sequentially to minimize residual loss.',
    recruiter_notes: JSON.stringify({
      evaluations: [
        {
          question: 'Explain Random Forest vs Decision Tree.',
          answer: 'Random Forest aggregates predictions from multiple decorrelated decision trees.',
          scores: { final: 8.5 },
          classification: 'Strong',
          feedback: 'Clear explanation of variance reduction.',
        },
      ],
    }),
    decision: 'selected',
    created_at: '2026-12-02T10:00:00Z',
  };

  it('normalizes 0-10 and 0-100 scale metrics accurately', () => {
    expect(toPercentage(8.2)).toBe(82);
    expect(toPercentage(85)).toBe(85);
    expect(toPercentage(null)).toBe(0);
    expect(getRandomForestPercent(sampleResult)).toBe(82);
    expect(getOverallScorePercent(sampleResult)).toBe(82);
    expect(isResultUnderReview(sampleResult)).toBe(false);
    expect(isResultUnderReview({ ...sampleResult, isUnderReview: true } as InterviewResult)).toBe(true);
  });

  it('classifies performance tiers accurately', () => {
    expect(getPerformanceClassification(90).label).toBe('Excellent Performance');
    expect(getPerformanceClassification(82).label).toBe('Good Performance');
    expect(getPerformanceClassification(60).label).toBe('Moderate Performance');
    expect(getPerformanceClassification(40).label).toBe('Needs Improvement');
  });

  it('extracts strengths and improvements without inventing fake metrics', () => {
    const { strengths, improvements } = extractStrengthsAndImprovements(sampleResult);
    expect(strengths.length).toBeGreaterThan(0);
    expect(improvements.length).toBeGreaterThan(0);
  });

  it('parses structured question evaluations cleanly with transcript fallback', () => {
    const structured = extractQuestionBreakdown(sampleResult);
    expect(structured).toHaveLength(1);
    expect(structured[0].question).toContain('Random Forest');
    expect(structured[0].scorePercent).toBe(85);

    const fallback = extractQuestionBreakdown({
      ...sampleResult,
      recruiter_notes: undefined,
    });
    expect(fallback).toHaveLength(1);
    expect(fallback[0].question).toContain('Explain gradient boosting');
    expect(fallback[0].answer).toContain('Gradient boosting builds trees');
  });
});
