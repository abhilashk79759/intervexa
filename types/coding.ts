export type CodingLanguage = 'python' | 'java' | 'cpp';

export type CodingDifficulty = 'Easy' | 'Medium' | 'Hard';

export const CODING_TOPICS = [
  'Arrays',
  'Strings',
  'Searching',
  'Sorting',
  'Linked Lists',
  'Stacks',
  'Queues',
  'Trees',
  'Graphs',
  'Recursion',
  'Dynamic Programming',
  'Hashing',
] as const;

export type CodingTopic = (typeof CODING_TOPICS)[number] | string;

export const CODING_LANGUAGE_LABELS: Record<CodingLanguage, string> = {
  python: 'Python 3',
  java: 'Java (OpenJDK)',
  cpp: 'C++ (GCC)',
};

export const INTERVIEW_STAGE_STATES = [
  'INTRODUCTION',
  'GENERAL_INTERVIEW',
  'TECHNICAL_INTERVIEW',
  'DSA_TRANSITION_PENDING',
  'DSA_SESSION_CREATING',
  'DSA_ROUND_ACTIVE',
  'DSA_SUBMITTED',
  'DSA_EVALUATION_COMPLETED',
  'DSA_FOLLOW_UP',
  'INTERVIEW_COMPLETED',
] as const;

export type CanonicalInterviewStage = (typeof INTERVIEW_STAGE_STATES)[number];

export type LegacyInterviewStage =
  | 'DSA_ROUND_TRIGGER'
  | 'CODING_LINK_GENERATION'
  | 'CODING_ROUND_PENDING'
  | 'CODING_ROUND_ACTIVE'
  | 'CODING_SUBMISSION'
  | 'CODING_SUBMITTED'
  | 'CODING_EVALUATION'
  | 'CODING_FOLLOW_UP';

export type UnifiedInterviewStage = CanonicalInterviewStage | LegacyInterviewStage;

export const DSA_ANNOUNCEMENT_TEXT =
  "Now let's move on to your coding assessment. I have prepared your coding challenges. Please open the coding workspace displayed on your screen.";

export function normalizeInterviewStage(stage?: string | null): CanonicalInterviewStage {
  switch (stage) {
    case 'INTRODUCTION':
      return 'INTRODUCTION';
    case 'GENERAL_INTERVIEW':
      return 'GENERAL_INTERVIEW';
    case 'TECHNICAL_INTERVIEW':
      return 'TECHNICAL_INTERVIEW';
    case 'DSA_TRANSITION_PENDING':
    case 'DSA_ROUND_TRIGGER':
    case 'CODING_ROUND_PENDING':
      return 'DSA_TRANSITION_PENDING';
    case 'DSA_SESSION_CREATING':
    case 'CODING_LINK_GENERATION':
      return 'DSA_SESSION_CREATING';
    case 'DSA_ROUND_ACTIVE':
    case 'CODING_ROUND_ACTIVE':
      return 'DSA_ROUND_ACTIVE';
    case 'DSA_SUBMITTED':
    case 'CODING_SUBMISSION':
    case 'CODING_SUBMITTED':
      return 'DSA_SUBMITTED';
    case 'DSA_EVALUATION_COMPLETED':
    case 'CODING_EVALUATION':
      return 'DSA_EVALUATION_COMPLETED';
    case 'DSA_FOLLOW_UP':
    case 'CODING_FOLLOW_UP':
      return 'DSA_FOLLOW_UP';
    case 'INTERVIEW_COMPLETED':
      return 'INTERVIEW_COMPLETED';
    default:
      return 'INTRODUCTION';
  }
}

export function isDsaPausedInterviewStage(stage?: string | null): boolean {
  const normalized = normalizeInterviewStage(stage);
  return (
    normalized === 'DSA_TRANSITION_PENDING' ||
    normalized === 'DSA_SESSION_CREATING' ||
    normalized === 'DSA_ROUND_ACTIVE' ||
    normalized === 'DSA_SUBMITTED' ||
    normalized === 'DSA_EVALUATION_COMPLETED'
  );
}

export type DsaTriggerMode = 'after_technical' | 'after_n_questions' | 'after_general';

export type CodingSessionStatus = 'created' | 'active' | 'submitted' | 'evaluated' | 'expired';

export interface CodingSession {
  id: string; // unique sessionId used in /candidate/coding/[sessionId]
  interview_id: string;
  coding_round_id: string;
  candidate_email: string;
  candidate_name?: string | null;
  status: CodingSessionStatus;
  coding_url: string;
  session_token_hash?: string | null;
  token_expires_at?: string | null;
  started_at?: string | null;
  expires_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export type CodingRoundStatus = 'pending' | 'active' | 'submitted' | 'evaluated' | 'expired';

export type ExecutionStatus =
  | 'Accepted'
  | 'Partial Pass'
  | 'Wrong Answer'
  | 'Compilation Error'
  | 'Runtime Error'
  | 'Time Limit Exceeded'
  | 'Memory Limit Exceeded'
  | 'Execution Service Unavailable'
  | 'Internal Error';

export interface CodingTestCase {
  id: string;
  input: string;
  expected_output: string;
  explanation?: string;
  is_hidden?: boolean;
  weight?: number;
}

export interface CodingEvaluationCriteria {
  correctnessWeight: number;
  efficiencyWeight: number;
  codeQualityWeight: number;
  edgeCaseWeight: number;
  showFeedbackToCandidate: boolean;
}

export interface FinalEvaluationWeights {
  voiceWeight: number;
  technicalWeight: number;
  codingWeight: number;
  mlRandomForestWeight: number;
}

export const DEFAULT_CODING_EVALUATION_CRITERIA: CodingEvaluationCriteria = {
  correctnessWeight: 50,
  efficiencyWeight: 20,
  codeQualityWeight: 15,
  edgeCaseWeight: 15,
  showFeedbackToCandidate: true,
};

export const DEFAULT_FINAL_EVALUATION_WEIGHTS: FinalEvaluationWeights = {
  voiceWeight: 25,
  technicalWeight: 25,
  codingWeight: 35,
  mlRandomForestWeight: 15,
};

export interface CodingQuestion {
  id: string;
  coding_round_id?: string;
  interview_id?: string;
  order_index: number;
  title: string;
  description: string;
  difficulty: CodingDifficulty;
  topic: string;
  input_format: string;
  output_format: string;
  constraints: string;
  sample_cases: CodingTestCase[];
  hidden_test_cases: CodingTestCase[];
  starter_code: Record<CodingLanguage, string>;
  expected_behavior: string;
  time_limit_seconds: number;
  memory_limit_mb: number;
  created_at?: string;
}

export type PublicCodingQuestion = Omit<CodingQuestion, 'hidden_test_cases' | 'expected_behavior'> & {
  hidden_test_case_count: number;
};

export interface CodingRoundConfig {
  enabled: boolean;
  languages: CodingLanguage[];
  difficulty: CodingDifficulty;
  questionCount: number;
  durationMinutes: number;
  topics: string[];
  triggerMode?: DsaTriggerMode;
  triggerAfterQuestions?: number;
  customTestCases?: CodingTestCase[];
  evaluationCriteria: CodingEvaluationCriteria;
  finalWeights?: FinalEvaluationWeights;
  questions?: CodingQuestion[];
}

export interface CodingRound {
  id: string;
  interview_id: string;
  candidate_id?: string | null;
  candidate_email?: string | null;
  status: CodingRoundStatus;
  difficulty: CodingDifficulty;
  languages: CodingLanguage[];
  topics: string[];
  duration: number; // minutes
  trigger_mode?: DsaTriggerMode;
  trigger_after_questions?: number;
  evaluation_criteria: CodingEvaluationCriteria;
  final_weights?: FinalEvaluationWeights;
  started_at?: string | null;
  expires_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface TestCaseExecutionResult {
  test_case_index: number;
  is_hidden: boolean;
  passed: boolean;
  status: string;
  input?: string;
  expected_output?: string;
  actual_output?: string;
  execution_time_ms?: number;
  memory_used_kb?: number;
  error_message?: string;
}

export interface CodingSubmission {
  id: string;
  coding_round_id: string;
  question_id: string;
  interview_id?: string;
  candidate_id?: string | null;
  candidate_email?: string | null;
  language: CodingLanguage;
  source_code: string;
  execution_status: ExecutionStatus | string;
  passed_test_cases: number;
  total_test_cases: number;
  test_case_results?: TestCaseExecutionResult[];
  execution_time: number; // average or max seconds/ms
  memory_used: number;    // KB
  compile_output?: string | null;
  stderr?: string | null;
  submitted_at: string;
}

export interface CodingEvaluation {
  id: string;
  submission_id: string;
  coding_round_id: string;
  question_id?: string;
  score: number; // 0 - 100
  measured_correctness_score: number; // 0 - 100 derived strictly from execution pass rate
  ai_quality_score: number; // 0 - 100 from Gemini code analysis
  correctness_feedback: string;
  algorithm_identified: string;
  time_complexity: string;
  space_complexity: string;
  complexity_analysis: string;
  code_quality_feedback: string;
  strengths: string[];
  weaknesses: string[];
  improvement_suggestions: string[];
  follow_up_questions: string[];
  code_explanation: string;
  created_at: string;
}

export interface CodingRoundBundle {
  round: CodingRound;
  questions: PublicCodingQuestion[];
  submissions: CodingSubmission[];
  evaluations: CodingEvaluation[];
  remainingSeconds: number | null;
}

export interface CombinedFinalReport {
  measuredMetrics: {
    codingPassedTestCases: number;
    codingTotalTestCases: number;
    codingAccuracyPercent: number;
    codingScoreOutOfTen: number;
    averageExecutionTimeMs: number;
    averageMemoryKb: number;
    mlCosineSimilarityPercent: number;
    randomForestPredictedScore?: number;
    randomForestConfidenceInterval?: [number, number];
  };
  aiAssessments: {
    communicationSkillsScore: number;
    technicalKnowledgeScore: number;
    problemSolvingScore: number;
    algorithmKnowledgeSummary: string;
    codeQualitySummary: string;
    strengths: string[];
    weaknesses: string[];
    hiringRecommendation: string;
    evidenceSummary: string[];
  };
  weightsUsed: FinalEvaluationWeights;
  overallWeightedScore: number; // 1 - 10
  overallWeightedPercent: number; // 0 - 100
}
