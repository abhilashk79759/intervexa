import type { CodingQuestion } from './coding';

export const CODING_PASS_PERCENT = 70;
export const INTERVIEW_PASS_PERCENT = 85;

export const passesCodingRound = (score: number | null) => score !== null && score >= CODING_PASS_PERCENT;
export const passesInterviewRound = (score: number | null) => score !== null && score > INTERVIEW_PASS_PERCENT;
export const ASSESSMENT_LANGUAGES = ['python', 'java', 'cpp', 'javascript', 'sql', 'html', 'css'] as const;
export type AssessmentLanguage = (typeof ASSESSMENT_LANGUAGES)[number];

export interface AssessmentQuestion extends Omit<CodingQuestion, 'starter_code'> {
  languages: AssessmentLanguage[];
  starter_code: Partial<Record<AssessmentLanguage, string>>;
  marks: number;
}

export type AssessmentProblem = Omit<AssessmentQuestion, 'hidden_test_cases' | 'expected_behavior'>;
export type AssessmentSolution = { language: AssessmentLanguage; source: string };
export type AssessmentStatus = 'pending' | 'evaluating' | 'passed' | 'failed';

export interface AssessmentProgress {
  name: string;
  status: AssessmentStatus;
  score: number | null;
  problems: AssessmentProblem[];
  solutions: Record<string, AssessmentSolution>;
}
