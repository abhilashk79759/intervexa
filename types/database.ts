import { CodingRoundConfig, CombinedFinalReport, UnifiedInterviewStage } from './coding';

export type UserRole = 'recruiter' | 'candidate' | 'admin';

export type InterviewType = 
  | 'Technical' 
  | 'Behavioral' 
  | 'Experience' 
  | 'Problem-Solving' 
  | 'Leadership';

export interface UserProfile {
  id: string;
  email: string;
  credits: number;
  role: UserRole;
  created_at: string;
}

export interface QuestionItem {
  id?: string;
  question: string;
  expectedKeyPoints?: string[];
  category?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  skill?: string;
  reason?: string;
  source?: 'project' | 'skill' | 'experience' | 'certification' | 'job_alignment';
  followUpHint?: string;
}

export type InterviewStatus = 'created' | 'in-progress' | 'completed' | 'failed' | 'incomplete';

export interface Interview {
  interview_id: string;
  userEmail: string;
  jobPosition: string;
  jobDescription: string;
  duration: string;
  type: InterviewType;
  questionList: QuestionItem[] | string[];
  created_at: string;
  link_expiry: string;
  status?: InterviewStatus;
  credit_deducted?: boolean;
  vapi_call_id?: string;
  resume_filename?: string;
  resume_url?: string;
  resume_analysis?: any;
  resume_match?: any;
  company_name?: string;
  experience_level?: string;
  coding_enabled?: boolean;
  coding_config?: CodingRoundConfig | null;
  interview_stage?: UnifiedInterviewStage;
}

export interface EvaluationScores {
  completion_evaluation?: CompletionEvaluation;
  voice_evaluation?: VoicePerformanceEvaluation;
  technical: number;
  communication: number;
  problem_solving: number;
  experience: number;
  overall: number;
  ml_similarity_score?: number;
  linguistic_metrics?: {
    confidenceScore: number;
    fillerWordRatio: number;
    vocabularyRichness: number;
    speechPaceEstimate: string;
    sentimentPolarity: string;
  };
  coding_accuracy?: number;
  coding_score?: number;
  random_forest_score?: number;
  rf_confidence_interval?: [number, number];
  rf_model_version?: string;
  rf_source?: 'ml_microservice' | 'local_nlp_fallback';
  strengths?: string[];
  improvement_suggestions?: string[];
  final_report?: CombinedFinalReport;
  strict_evaluation?: StrictInterviewEvaluation;
}

export interface CompletionEvaluation {
  version?: 2;
  codingScore: number | null;
  codingPassPercent?: number;
  voiceScore: number | null;
  voiceStatus: 'complete' | 'pending' | 'technical_error';
  overallScore: number | null;
  finalStatus: 'selected' | 'rejected' | 'pending';
  reason?: 'no_answers' | 'technical_failure' | 'scoring_unavailable' | 'legacy_unavailable';
}

export type VoiceCriterion = 'technicalKnowledge' | 'answerAccuracy' | 'communication' | 'problemSolving' | 'confidenceClarity' | 'answerRelevance';

export interface VoicePerformanceEvaluation {
  scores: Record<VoiceCriterion, number>;
  scoreOutOfTen: number;
  percent: number;
  strengths: string[];
  weaknesses: string[];
  incorrectAnswers: Array<{ question: string; quote: string; correction: string }>;
  missingAnswers: string[];
  improvements: string[];
}

export type StrictEvaluationStatus = 'complete' | 'unavailable';
export type StrictPerformanceClassification =
  | 'Excellent'
  | 'Strong'
  | 'Developing'
  | 'Needs Improvement'
  | 'Not Evaluated';

export type StrictEvaluationCategory =
  | 'technical_correctness'
  | 'conceptual_understanding'
  | 'question_relevance'
  | 'depth_of_explanation'
  | 'problem_solving'
  | 'communication_clarity';

export interface StrictCategoryAssessment {
  score: number | null;
  evidence: string[];
  rationale: string;
}

export interface StrictQuestionEvaluation {
  question_index: number;
  question: string;
  answer: string;
  answer_status: 'answered' | 'no_answer';
  classification: 'correct' | 'partially_correct' | 'incorrect' | 'irrelevant' | 'unclear' | 'no_answer';
  category_scores: Record<StrictEvaluationCategory, StrictCategoryAssessment>;
  weighted_score: number | null;
  correct_concepts: Array<{ concept: string; evidence: string }>;
  incorrect_claims: Array<{ claim: string; evidence: string; correction: string }>;
  missing_concepts: string[];
  strengths: string[];
  weaknesses: string[];
  rationale: string;
}

export interface StrictInterviewEvaluation {
  schema_version: 1;
  status: StrictEvaluationStatus;
  provider: 'gemini';
  total_score: number | null;
  classification: StrictPerformanceClassification;
  weights: Record<StrictEvaluationCategory, number>;
  category_scores: Record<StrictEvaluationCategory, number | null>;
  question_evaluations: StrictQuestionEvaluation[];
  strengths: string[];
  weaknesses: string[];
  missing_technical_concepts: string[];
  improvement_recommendations: string[];
  unavailable_reason?: string;
}

export type CandidateDecision = 'selected' | 'rejected' | 're-evaluate';

export interface InterviewResult {
  codingEligibility?: { status: 'pending' | 'evaluating' | 'passed' | 'failed'; score: number | null };
  id?: string;
  interview_id: string;
  fullname: string;
  email: string;
  conversation_transcript: string;
  scores: EvaluationScores;
  recommendations: string;
  decision: CandidateDecision;
  recruiter_notes?: string;
  decided_by?: string;
  decided_at?: string;
  created_at?: string;
  jobPosition?: string;
  type?: string;
  duration?: string;
  jobDescription?: string;
  userEmail?: string;
}

export type CreditTransactionReason = 
  | 'interview_started' 
  | 'interview_created'
  | 'refund_failed_call' 
  | 'top_up' 
  | 'admin_adjustment' 
  | 'signup_bonus';

export interface CreditTransaction {
  id: string;
  user_id: string;
  interview_id?: string | null;
  amount: number;
  reason: CreditTransactionReason;
  idempotency_key: string;
  created_at: string;
  balance_after?: number;
}

export interface CreditPackage {
  id: string;
  name: string;
  credits: number;
  price: number;
  popular?: boolean;
  features: string[];
}

export interface InterviewTranscriptTurn {
  id?: string;
  interview_id: string;
  vapi_call_id: string;
  speaker: 'assistant' | 'user' | 'system';
  role: string;
  transcript: string;
  transcript_type?: 'final' | 'reconciled';
  confidence?: number;
  turn_order: number;
  created_at?: string;
}

export type VapiCallStatus = 'queued' | 'ringing' | 'in-progress' | 'forwarding' | 'ended';

export interface VapiCallLog {
  id?: string;
  interview_id: string;
  vapi_call_id: string;
  status: VapiCallStatus;
  ended_reason?: string;
  duration_seconds?: number;
  recording_url?: string;
  summary?: string;
  transcript?: string;
  cost?: number;
  metadata?: Record<string, any>;
  created_at?: string;
  updated_at?: string;
}

export interface VapiWebhookMessageEnvelope {
  message: {
    type: 'status-update' | 'transcript' | 'end-of-call-report' | string;
    status?: VapiCallStatus;
    role?: 'user' | 'assistant' | 'system';
    transcriptType?: 'partial' | 'final';
    transcript?: string;
    endedReason?: string;
    summary?: string;
    recordingUrl?: string;
    stereoRecordingUrl?: string;
    durationSeconds?: number;
    cost?: number;
    call?: {
      id: string;
      orgId?: string;
      assistantId?: string;
      status?: string;
      metadata?: Record<string, any>;
      assistantOverrides?: {
        variableValues?: Record<string, any>;
      };
    };
    artifact?: {
      messages?: any[];
      transcript?: string;
      recordingUrl?: string;
    };
  };
}
