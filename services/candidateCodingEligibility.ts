import type { NextRequest } from 'next/server';
import { authServer } from './authServer';
import { dbService } from './dbService';
import { PRACTICE_INTERVIEW_ID, PRACTICE_OWNER_EMAIL } from './interviewSessionTokenService';
import { getServiceSupabase } from './supabaseClient';
import type { AssessmentProgress, AssessmentQuestion, AssessmentSolution } from '../types/codingEligibility';

export interface CandidateCodingAttempt {
  candidate_name: string;
  questions: AssessmentQuestion[];
  solutions: Record<string, AssessmentSolution>;
  status: AssessmentProgress['status'];
  score: number | null;
  revision: number;
  updated_at: string;
}

export const codingAttemptTable = 'candidate_coding_attempts';
export function isCodingEvaluationLeaseExpired(attempt: CandidateCodingAttempt) {
  return Date.now() - Date.parse(attempt.updated_at) > 10 * 60 * 1000;
}

export async function getCodingCandidate(request: NextRequest, interviewId: string) {
  const auth = await authServer.requireAuthenticatedUser(request);
  if (!auth.ok || auth.profile.role === 'candidate') return auth;
  if (auth.profile.role !== 'recruiter' && auth.profile.role !== 'admin') return null;

  const interview = await dbService.getInterviewById(interviewId);
  if (!interview) return null;
  const owner = interview.userEmail?.trim().toLowerCase();
  const email = auth.authUser.email.trim().toLowerCase();
  const isPractice = interview.interview_id === PRACTICE_INTERVIEW_ID || owner === PRACTICE_OWNER_EMAIL;
  return isPractice || owner === email ? auth : null;
}

export function getCodingStore() {
  const client = getServiceSupabase();
  if (!client) throw new Error('Coding Round storage is unavailable.');
  return client.from(codingAttemptTable);
}

export async function getCandidateAttempt(interviewId: string, candidateId: string) {
  const { data, error } = await getCodingStore().select('*')
    .eq('interview_id', interviewId).eq('candidate_id', candidateId).maybeSingle();
  if (error) throw new Error('Coding Round progress could not be loaded.');
  return data as CandidateCodingAttempt | null;
}

export function publicAssessment(attempt: CandidateCodingAttempt): AssessmentProgress {
  return {
    name: attempt.candidate_name,
    status: attempt.status === 'evaluating' && isCodingEvaluationLeaseExpired(attempt) ? 'pending' : attempt.status,
    score: attempt.score, solutions: attempt.solutions,
    problems: attempt.questions.map(({ hidden_test_cases: _hidden, expected_behavior: _answer, ...question }) => question),
  };
}
