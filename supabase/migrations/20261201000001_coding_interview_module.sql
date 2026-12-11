-- Migration: 20261201000001_coding_interview_module.sql
-- Description: AI-Powered Coding Interview Module tables, foreign keys, indexes, and RLS policies

-- 1. Extend public.interviews with coding configuration & unified interview stage
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_config JSONB DEFAULT NULL;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS interview_stage TEXT NOT NULL DEFAULT 'INTRODUCTION';

-- 2. Extend public.interview_results with optional coding & combined final report JSONB columns
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS coding_summary JSONB DEFAULT NULL;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS final_report JSONB DEFAULT NULL;

-- 3. Create coding_rounds table
CREATE TABLE IF NOT EXISTS public.coding_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  candidate_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'submitted', 'evaluated', 'expired')) DEFAULT 'pending',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')) DEFAULT 'Medium',
  languages JSONB NOT NULL DEFAULT '["python","java","cpp"]'::jsonb,
  topics JSONB NOT NULL DEFAULT '["Arrays","Strings"]'::jsonb,
  duration INTEGER NOT NULL DEFAULT 30, -- minutes
  evaluation_criteria JSONB NOT NULL DEFAULT '{"correctnessWeight":50,"efficiencyWeight":20,"codeQualityWeight":15,"edgeCaseWeight":15,"showFeedbackToCandidate":true}'::jsonb,
  final_weights JSONB DEFAULT '{"voiceWeight":25,"technicalWeight":25,"codingWeight":35,"mlRandomForestWeight":15}'::jsonb,
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_coding_rounds_interview UNIQUE (interview_id)
);

-- 4. Create coding_questions table
CREATE TABLE IF NOT EXISTS public.coding_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coding_round_id UUID NOT NULL REFERENCES public.coding_rounds(id) ON DELETE CASCADE,
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')) DEFAULT 'Medium',
  topic TEXT NOT NULL DEFAULT 'Arrays',
  input_format TEXT NOT NULL DEFAULT '',
  output_format TEXT NOT NULL DEFAULT '',
  constraints TEXT NOT NULL DEFAULT '',
  sample_cases JSONB NOT NULL DEFAULT '[]'::jsonb,
  hidden_test_cases JSONB NOT NULL DEFAULT '[]'::jsonb,
  starter_code JSONB NOT NULL DEFAULT '{}'::jsonb,
  expected_behavior TEXT NOT NULL DEFAULT '',
  time_limit_seconds DOUBLE PRECISION NOT NULL DEFAULT 2.0,
  memory_limit_mb INTEGER NOT NULL DEFAULT 256,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Create coding_submissions table
CREATE TABLE IF NOT EXISTS public.coding_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coding_round_id UUID NOT NULL REFERENCES public.coding_rounds(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.coding_questions(id) ON DELETE CASCADE,
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  candidate_email TEXT,
  language TEXT NOT NULL CHECK (language IN ('python', 'java', 'cpp')),
  source_code TEXT NOT NULL,
  execution_status TEXT NOT NULL DEFAULT 'Pending',
  passed_test_cases INTEGER NOT NULL DEFAULT 0,
  total_test_cases INTEGER NOT NULL DEFAULT 0,
  test_case_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  execution_time DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  memory_used DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  compile_output TEXT,
  stderr TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Create coding_evaluations table
CREATE TABLE IF NOT EXISTS public.coding_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL UNIQUE REFERENCES public.coding_submissions(id) ON DELETE CASCADE,
  coding_round_id UUID NOT NULL REFERENCES public.coding_rounds(id) ON DELETE CASCADE,
  question_id UUID REFERENCES public.coding_questions(id) ON DELETE CASCADE,
  score NUMERIC(5,2) NOT NULL DEFAULT 0,
  measured_correctness_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  ai_quality_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  correctness_feedback TEXT NOT NULL DEFAULT '',
  algorithm_identified TEXT NOT NULL DEFAULT '',
  time_complexity TEXT NOT NULL DEFAULT '',
  space_complexity TEXT NOT NULL DEFAULT '',
  complexity_analysis TEXT NOT NULL DEFAULT '',
  code_quality_feedback TEXT NOT NULL DEFAULT '',
  strengths JSONB NOT NULL DEFAULT '[]'::jsonb,
  weaknesses JSONB NOT NULL DEFAULT '[]'::jsonb,
  improvement_suggestions JSONB NOT NULL DEFAULT '[]'::jsonb,
  follow_up_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  code_explanation TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Indexes for performance
CREATE INDEX IF NOT EXISTS idx_coding_rounds_interview_id ON public.coding_rounds(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_rounds_candidate_email ON public.coding_rounds(candidate_email);
CREATE INDEX IF NOT EXISTS idx_coding_questions_round_id ON public.coding_questions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_questions_interview_id ON public.coding_questions(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_round_id ON public.coding_submissions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_question_id ON public.coding_submissions(question_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_interview_id ON public.coding_submissions(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_candidate_email ON public.coding_submissions(candidate_email);
CREATE INDEX IF NOT EXISTS idx_coding_evaluations_submission_id ON public.coding_evaluations(submission_id);
CREATE INDEX IF NOT EXISTS idx_coding_evaluations_round_id ON public.coding_evaluations(coding_round_id);

-- 8. Row Level Security (RLS)
ALTER TABLE public.coding_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_evaluations ENABLE ROW LEVEL SECURITY;

-- Drop prior policies if re-running migration
DROP POLICY IF EXISTS "Recruiters manage own coding rounds" ON public.coding_rounds;
DROP POLICY IF EXISTS "Candidates view own coding rounds" ON public.coding_rounds;
DROP POLICY IF EXISTS "Recruiters manage own coding questions" ON public.coding_questions;
DROP POLICY IF EXISTS "Recruiters view own coding submissions" ON public.coding_submissions;
DROP POLICY IF EXISTS "Candidates view own coding submissions" ON public.coding_submissions;
DROP POLICY IF EXISTS "Recruiters view own coding evaluations" ON public.coding_evaluations;
DROP POLICY IF EXISTS "Candidates view own coding evaluations" ON public.coding_evaluations;

-- coding_rounds policies: recruiters can manage rounds for their interviews; candidates can view rounds they are assigned to
CREATE POLICY "Recruiters manage own coding rounds"
  ON public.coding_rounds
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_rounds.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding rounds"
  ON public.coding_rounds
  FOR SELECT
  USING (
    LOWER(candidate_email) = LOWER(auth.jwt()->>'email')
    OR candidate_id = auth.uid()
  );

-- coding_questions policies: ONLY recruiters who own the interview can directly query coding_questions
-- (Protects hidden_test_cases from ever being queried directly by candidates via anon/browser Supabase client;
--  candidates receive sanitized questions exclusively through server-side Next.js API routes.)
CREATE POLICY "Recruiters manage own coding questions"
  ON public.coding_questions
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_questions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

-- coding_submissions policies: recruiters view submissions for their interviews; candidates view their own submissions
CREATE POLICY "Recruiters view own coding submissions"
  ON public.coding_submissions
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_submissions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding submissions"
  ON public.coding_submissions
  FOR SELECT
  USING (
    LOWER(candidate_email) = LOWER(auth.jwt()->>'email')
    OR candidate_id = auth.uid()
  );

-- coding_evaluations policies: recruiters view evaluations for their interviews; candidates view their own evaluations
CREATE POLICY "Recruiters view own coding evaluations"
  ON public.coding_evaluations
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.coding_rounds cr
      JOIN public.interviews i ON i.interview_id = cr.interview_id
      WHERE cr.id = coding_evaluations.coding_round_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding evaluations"
  ON public.coding_evaluations
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.coding_submissions cs
      WHERE cs.id = coding_evaluations.submission_id
      AND (
        LOWER(cs.candidate_email) = LOWER(auth.jwt()->>'email')
        OR cs.candidate_id = auth.uid()
      )
    )
  );

-- 9. Update create_interview_and_deduct_credit_atomic to preserve existing signature while supporting coding columns via follow-up update or overload
-- Keep existing 16-arg function untouched for backward compatibility; backend API updates coding_enabled/coding_config/interview_stage right after creation.
