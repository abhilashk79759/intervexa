-- Migration: 20261202000001_coding_rounds_and_atomic_creation.sql
-- Description: Complete idempotent schema for coding_rounds and related coding tables,
-- surgical updates to credit_transactions, hardened RLS matching Supabase Auth,
-- atomic interview+coding+credit RPCs (with fixed search_path and concurrency idempotency),
-- and PostgREST schema cache reload.

-- 1. Ensure prerequisite columns exist on public.interviews and public.interview_results
-- Exact existing column conventions: interviews(interview_id, userEmail, jobPosition, jobDescription, duration, type, questionList, created_at, link_expiry)
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'created';
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS credit_deducted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS vapi_call_id TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_filename TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_url TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_analysis JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_match JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS company_name TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS experience_level TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS coding_config JSONB DEFAULT NULL;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS interview_stage TEXT NOT NULL DEFAULT 'INTRODUCTION';

ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS recruiter_notes TEXT;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS decided_by TEXT;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS coding_summary JSONB DEFAULT NULL;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS final_report JSONB DEFAULT NULL;

-- 2. Inspect public.credit_transactions and add only genuinely missing columns/constraints
CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  interview_id UUID REFERENCES public.interviews(interview_id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN (
      'interview_started',
      'interview_created',
      'refund_failed_call',
      'top_up',
      'admin_adjustment',
      'signup_bonus'
    )
  ),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add any genuinely missing columns if credit_transactions pre-existed with an older layout
ALTER TABLE public.credit_transactions ADD COLUMN IF NOT EXISTS interview_id UUID REFERENCES public.interviews(interview_id) ON DELETE SET NULL;
ALTER TABLE public.credit_transactions ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE public.credit_transactions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Inspect existing constraints/indexes on credit_transactions; add/update only what is genuinely missing
DO $$
DECLARE
  v_con RECORD;
  v_has_valid_reason_check BOOLEAN := FALSE;
  v_has_unique_idem BOOLEAN := FALSE;
  v_has_user_fk BOOLEAN := FALSE;
  v_has_interview_fk BOOLEAN := FALSE;
BEGIN
  FOR v_con IN
    SELECT c.oid, c.conname, pg_get_constraintdef(c.oid) AS condef
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'credit_transactions'
      AND c.contype = 'c'
      AND a.attname = 'reason'
  LOOP
    IF POSITION('interview_created' IN v_con.condef) > 0 THEN
      v_has_valid_reason_check := TRUE;
    ELSE
      EXECUTE format('ALTER TABLE public.credit_transactions DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END IF;
  END LOOP;

  IF NOT v_has_valid_reason_check THEN
    ALTER TABLE public.credit_transactions
      ADD CONSTRAINT credit_transactions_reason_check CHECK (
        reason IN (
          'interview_started',
          'interview_created',
          'refund_failed_call',
          'top_up',
          'admin_adjustment',
          'signup_bonus'
        )
      );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'credit_transactions'
      AND c.contype = 'f'
      AND a.attname = 'user_id'
  ) INTO v_has_user_fk;

  IF NOT v_has_user_fk THEN
    ALTER TABLE public.credit_transactions
      ADD CONSTRAINT credit_transactions_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'credit_transactions'
      AND c.contype = 'f'
      AND a.attname = 'interview_id'
  ) INTO v_has_interview_fk;

  IF NOT v_has_interview_fk THEN
    ALTER TABLE public.credit_transactions
      ADD CONSTRAINT credit_transactions_interview_id_fkey
      FOREIGN KEY (interview_id) REFERENCES public.interviews(interview_id) ON DELETE SET NULL;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'credit_transactions'
      AND ix.indisunique
      AND ix.indnkeyatts = 1
      AND a.attname = 'idempotency_key'
  ) INTO v_has_unique_idem;

  IF NOT v_has_unique_idem THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_transactions_idempotency_key ON public.credit_transactions(idempotency_key)';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user_id ON public.credit_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_interview_id ON public.credit_transactions(interview_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_idempotency ON public.credit_transactions(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_created_at ON public.credit_transactions(created_at DESC);

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own credit transactions" ON public.credit_transactions;
CREATE POLICY "Users can view own credit transactions"
  ON public.credit_transactions
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR (
      COALESCE(auth.jwt()->>'email', '') <> ''
      AND user_id IN (
        SELECT u.id FROM public.users u
        WHERE LOWER(u.email) = LOWER(auth.jwt()->>'email')
      )
    )
  );

-- 3. Create public.coding_rounds table
CREATE TABLE IF NOT EXISTS public.coding_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  candidate_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'submitted', 'evaluated', 'expired')) DEFAULT 'pending',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')) DEFAULT 'Medium',
  languages JSONB NOT NULL DEFAULT '["python","java","cpp"]'::jsonb,
  topics JSONB NOT NULL DEFAULT '["Arrays","Strings"]'::jsonb,
  duration INTEGER NOT NULL DEFAULT 30,
  trigger_mode TEXT NOT NULL DEFAULT 'after_technical',
  trigger_after_questions INTEGER NOT NULL DEFAULT 3,
  evaluation_criteria JSONB NOT NULL DEFAULT '{"correctnessWeight":50,"efficiencyWeight":20,"codeQualityWeight":15,"edgeCaseWeight":15,"showFeedbackToCandidate":true}'::jsonb,
  final_weights JSONB DEFAULT '{"voiceWeight":25,"technicalWeight":25,"codingWeight":35,"mlRandomForestWeight":15}'::jsonb,
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_coding_rounds_interview UNIQUE (interview_id)
);

ALTER TABLE public.coding_rounds ADD COLUMN IF NOT EXISTS trigger_mode TEXT NOT NULL DEFAULT 'after_technical';
ALTER TABLE public.coding_rounds ADD COLUMN IF NOT EXISTS trigger_after_questions INTEGER NOT NULL DEFAULT 3;
ALTER TABLE public.coding_rounds ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 4. Create public.coding_questions table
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

-- 5. Create public.coding_sessions table
CREATE TABLE IF NOT EXISTS public.coding_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  coding_round_id UUID NOT NULL REFERENCES public.coding_rounds(id) ON DELETE CASCADE,
  candidate_email TEXT NOT NULL,
  candidate_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('created', 'active', 'submitted', 'evaluated', 'expired')) DEFAULT 'created',
  coding_url TEXT NOT NULL,
  session_token_hash TEXT,
  token_expires_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_coding_sessions_interview_candidate UNIQUE (interview_id, candidate_email)
);

ALTER TABLE public.coding_sessions ADD COLUMN IF NOT EXISTS session_token_hash TEXT;
ALTER TABLE public.coding_sessions ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
ALTER TABLE public.coding_sessions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 6. Create public.coding_submissions and public.coding_evaluations tables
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

-- 7. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_coding_rounds_interview_id ON public.coding_rounds(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_rounds_candidate_email ON public.coding_rounds(candidate_email);
CREATE INDEX IF NOT EXISTS idx_coding_rounds_status ON public.coding_rounds(status);
CREATE INDEX IF NOT EXISTS idx_coding_questions_round_id ON public.coding_questions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_questions_interview_id ON public.coding_questions(interview_id);
DROP INDEX IF EXISTS public.uq_coding_questions_round_order;
CREATE INDEX IF NOT EXISTS idx_coding_questions_round_order ON public.coding_questions(coding_round_id, order_index);
CREATE INDEX IF NOT EXISTS idx_coding_sessions_interview_id ON public.coding_sessions(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_sessions_round_id ON public.coding_sessions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_sessions_candidate_email ON public.coding_sessions(candidate_email);
CREATE UNIQUE INDEX IF NOT EXISTS uq_coding_sessions_token_hash
  ON public.coding_sessions(session_token_hash)
  WHERE session_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coding_submissions_round_id ON public.coding_submissions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_question_id ON public.coding_submissions(question_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_interview_id ON public.coding_submissions(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_submissions_candidate_email ON public.coding_submissions(candidate_email);
CREATE INDEX IF NOT EXISTS idx_coding_evaluations_submission_id ON public.coding_evaluations(submission_id);
CREATE INDEX IF NOT EXISTS idx_coding_evaluations_round_id ON public.coding_evaluations(coding_round_id);

-- 8. Automatic updated_at triggers (hardened search_path)
CREATE OR REPLACE FUNCTION public.set_updated_at_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_coding_rounds_updated_at ON public.coding_rounds;
CREATE TRIGGER trg_coding_rounds_updated_at
  BEFORE UPDATE ON public.coding_rounds
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_timestamp();

DROP TRIGGER IF EXISTS trg_coding_sessions_updated_at ON public.coding_sessions;
CREATE TRIGGER trg_coding_sessions_updated_at
  BEFORE UPDATE ON public.coding_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at_timestamp();

-- 9. Strict Row Level Security (RLS) matching Supabase Auth (auth.uid() + auth.jwt()->>'email')
-- All direct API operations from Next.js API routes use SUPABASE_SERVICE_ROLE_KEY (service_role).
-- Authenticated browser clients may only access records they own via verified Supabase Auth claims.
ALTER TABLE public.coding_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coding_evaluations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Recruiters manage own coding rounds" ON public.coding_rounds;
DROP POLICY IF EXISTS "Candidates view own coding rounds" ON public.coding_rounds;
DROP POLICY IF EXISTS "Recruiters manage own coding questions" ON public.coding_questions;
DROP POLICY IF EXISTS "Recruiters manage coding sessions for own interviews" ON public.coding_sessions;
DROP POLICY IF EXISTS "Candidates view own coding sessions" ON public.coding_sessions;
DROP POLICY IF EXISTS "Recruiters view own coding submissions" ON public.coding_submissions;
DROP POLICY IF EXISTS "Candidates view own coding submissions" ON public.coding_submissions;
DROP POLICY IF EXISTS "Recruiters view own coding evaluations" ON public.coding_evaluations;
DROP POLICY IF EXISTS "Candidates view own coding evaluations" ON public.coding_evaluations;

CREATE POLICY "Recruiters manage own coding rounds"
  ON public.coding_rounds
  FOR ALL
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_rounds.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  )
  WITH CHECK (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_rounds.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding rounds"
  ON public.coding_rounds
  FOR SELECT
  TO authenticated
  USING (
    (
      COALESCE(auth.jwt()->>'email', '') <> ''
      AND LOWER(COALESCE(candidate_email, '')) = LOWER(auth.jwt()->>'email')
    )
    OR (candidate_id IS NOT NULL AND candidate_id = auth.uid())
  );

-- Candidates NEVER query coding_questions directly so hidden_test_cases remain server-side only
CREATE POLICY "Recruiters manage own coding questions"
  ON public.coding_questions
  FOR ALL
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_questions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  )
  WITH CHECK (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_questions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Recruiters manage coding sessions for own interviews"
  ON public.coding_sessions
  FOR ALL
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_sessions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  )
  WITH CHECK (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_sessions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding sessions"
  ON public.coding_sessions
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND LOWER(candidate_email) = LOWER(auth.jwt()->>'email')
  );

CREATE POLICY "Recruiters view own coding submissions"
  ON public.coding_submissions
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_submissions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding submissions"
  ON public.coding_submissions
  FOR SELECT
  TO authenticated
  USING (
    (
      COALESCE(auth.jwt()->>'email', '') <> ''
      AND LOWER(COALESCE(candidate_email, '')) = LOWER(auth.jwt()->>'email')
    )
    OR (candidate_id IS NOT NULL AND candidate_id = auth.uid())
  );

CREATE POLICY "Recruiters view own coding evaluations"
  ON public.coding_evaluations
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(auth.jwt()->>'email', '') <> ''
    AND EXISTS (
      SELECT 1 FROM public.coding_rounds cr
      JOIN public.interviews i ON i.interview_id = cr.interview_id
      WHERE cr.id = coding_evaluations.coding_round_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding evaluations"
  ON public.coding_evaluations
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.coding_submissions cs
      WHERE cs.id = coding_evaluations.submission_id
      AND (
        (
          COALESCE(auth.jwt()->>'email', '') <> ''
          AND LOWER(COALESCE(cs.candidate_email, '')) = LOWER(auth.jwt()->>'email')
        )
        OR (cs.candidate_id IS NOT NULL AND cs.candidate_id = auth.uid())
      )
    )
  );

-- 10. Hardened Atomic Transaction Functions (Credit Ledger + Interview + Coding Round + Questions)
CREATE OR REPLACE FUNCTION public.transact_credit_atomic(
  p_user_id UUID,
  p_amount INTEGER,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_interview_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_new_credits INTEGER;
  v_tx_id UUID;
BEGIN
  IF NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'idempotency_key is required');
  END IF;

  -- Serialize concurrent calls sharing the same idempotency_key for the duration of this transaction
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_idempotency_key)::BIGINT);

  SELECT id, user_id, amount, created_at INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    SELECT credits INTO v_current_credits
    FROM public.users
    WHERE id = v_existing_tx.user_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'transaction_id', v_existing_tx.id,
      'amount', v_existing_tx.amount,
      'balance', COALESCE(v_current_credits, 0)
    );
  END IF;

  SELECT credits INTO v_current_credits
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  IF p_amount < 0 AND (v_current_credits + p_amount < 0) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits',
      'current_balance', v_current_credits,
      'requested_deduction', ABS(p_amount)
    );
  END IF;

  v_new_credits := v_current_credits + p_amount;

  INSERT INTO public.credit_transactions (user_id, interview_id, amount, reason, idempotency_key, created_at)
  VALUES (p_user_id, p_interview_id, p_amount, p_reason, p_idempotency_key, NOW())
  RETURNING id INTO v_tx_id;

  UPDATE public.users SET credits = v_new_credits WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'transaction_id', v_tx_id,
    'amount', p_amount,
    'reason', p_reason,
    'previous_balance', v_current_credits,
    'new_balance', v_new_credits
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.create_interview_with_coding_atomic(
  p_interview_id UUID,
  p_user_email TEXT,
  p_job_position TEXT,
  p_job_description TEXT,
  p_duration TEXT,
  p_type TEXT,
  p_question_list JSONB,
  p_link_expiry TIMESTAMPTZ,
  p_idempotency_key TEXT,
  p_resume_filename TEXT DEFAULT NULL,
  p_resume_url TEXT DEFAULT NULL,
  p_resume_analysis JSONB DEFAULT NULL,
  p_resume_match JSONB DEFAULT NULL,
  p_company_name TEXT DEFAULT NULL,
  p_experience_level TEXT DEFAULT NULL,
  p_auth_user_id UUID DEFAULT NULL,
  p_coding_enabled BOOLEAN DEFAULT FALSE,
  p_coding_config JSONB DEFAULT NULL,
  p_coding_round_id UUID DEFAULT NULL,
  p_coding_questions JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID;
  v_user_email TEXT;
  v_user_role TEXT;
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_tx_id UUID;
  v_new_credits INTEGER;
  v_round_id UUID;
  v_effective_interview_id UUID;
  v_q JSONB;
  v_q_ord BIGINT;
  v_q_id UUID;
  v_target_order INTEGER;
  v_next_order INTEGER;
BEGIN
  -- 0. Validate required parameters before opening locks or modifying tables
  IF NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'idempotency_key is required.');
  END IF;

  IF NULLIF(TRIM(COALESCE(p_user_email, '')), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Recruiter email is required.');
  END IF;

  IF COALESCE(p_coding_enabled, FALSE) THEN
    IF p_coding_config IS NULL OR jsonb_typeof(p_coding_config) <> 'object' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid coding configuration: coding_config is required when coding_enabled is TRUE.'
      );
    END IF;
    IF p_coding_questions IS NOT NULL AND jsonb_typeof(p_coding_questions) <> 'array' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid coding questions payload: coding_questions must be a JSON array.'
      );
    END IF;
  END IF;

  -- 1. Serialize concurrent duplicate requests sharing the same idempotency key
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_idempotency_key)::BIGINT);

  SELECT id, user_id, interview_id, amount, created_at INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    v_effective_interview_id := COALESCE(v_existing_tx.interview_id, p_interview_id);

    SELECT credits INTO v_current_credits
    FROM public.users
    WHERE id = v_existing_tx.user_id;

    SELECT id INTO v_round_id
    FROM public.coding_rounds
    WHERE interview_id = v_effective_interview_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'interview_id', v_effective_interview_id,
      'coding_round_id', v_round_id,
      'transaction_id', v_existing_tx.id,
      'remaining_credits', COALESCE(v_current_credits, 0)
    );
  END IF;

  -- 2. Look up and lock existing recruiter account (never auto-create accounts, grant credits, or alter IDs)
  IF p_auth_user_id IS NOT NULL THEN
    SELECT id, email, role, credits
    INTO v_user_id, v_user_email, v_user_role, v_current_credits
    FROM public.users
    WHERE id = p_auth_user_id
    FOR UPDATE;
  END IF;

  IF v_user_id IS NULL THEN
    SELECT id, email, role, credits
    INTO v_user_id, v_user_email, v_user_role, v_current_credits
    FROM public.users
    WHERE LOWER(email) = LOWER(TRIM(p_user_email))
    FOR UPDATE;
  END IF;

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter account not found. Please sign in with a registered recruiter account.'
    );
  END IF;

  IF LOWER(v_user_email) <> LOWER(TRIM(p_user_email)) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter account identity mismatch.'
    );
  END IF;

  IF v_user_role NOT IN ('recruiter', 'admin') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Only recruiter or admin accounts can create interviews.'
    );
  END IF;

  IF v_current_credits < 1 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits. 1 credit required to create an interview pipeline.',
      'current_balance', v_current_credits
    );
  END IF;

  -- 3. Insert interview record (exact schema column names)
  INSERT INTO public.interviews (
    interview_id,
    userEmail,
    jobPosition,
    jobDescription,
    duration,
    type,
    questionList,
    link_expiry,
    status,
    credit_deducted,
    resume_filename,
    resume_url,
    resume_analysis,
    resume_match,
    company_name,
    experience_level,
    coding_enabled,
    coding_config,
    interview_stage,
    created_at
  )
  VALUES (
    p_interview_id,
    LOWER(TRIM(v_user_email)),
    p_job_position,
    p_job_description,
    p_duration,
    p_type,
    COALESCE(NULLIF(p_question_list, 'null'::jsonb), '[]'::jsonb),
    p_link_expiry,
    'created',
    TRUE,
    p_resume_filename,
    p_resume_url,
    p_resume_analysis,
    p_resume_match,
    p_company_name,
    p_experience_level,
    COALESCE(p_coding_enabled, FALSE),
    CASE WHEN COALESCE(p_coding_enabled, FALSE) THEN p_coding_config ELSE NULL END,
    'INTRODUCTION',
    NOW()
  );

  -- 4. When coding_enabled = TRUE, persist coding_rounds & coding_questions BEFORE deducting credits
  IF COALESCE(p_coding_enabled, FALSE) THEN
    v_round_id := COALESCE(p_coding_round_id, gen_random_uuid());

    INSERT INTO public.coding_rounds (
      id,
      interview_id,
      status,
      difficulty,
      languages,
      topics,
      duration,
      trigger_mode,
      trigger_after_questions,
      evaluation_criteria,
      final_weights
    )
    VALUES (
      v_round_id,
      p_interview_id,
      'pending',
      COALESCE(NULLIF(TRIM(p_coding_config->>'difficulty'), ''), 'Medium'),
      COALESCE(NULLIF(p_coding_config->'languages', 'null'::jsonb), '["python","java","cpp"]'::jsonb),
      COALESCE(NULLIF(p_coding_config->'topics', 'null'::jsonb), '["Arrays","Hashing"]'::jsonb),
      GREATEST(10, COALESCE(NULLIF(TRIM(p_coding_config->>'durationMinutes'), '')::INTEGER, 30)),
      COALESCE(NULLIF(TRIM(p_coding_config->>'triggerMode'), ''), 'after_technical'),
      GREATEST(1, COALESCE(NULLIF(TRIM(p_coding_config->>'triggerAfterQuestions'), '')::INTEGER, 3)),
      COALESCE(
        NULLIF(p_coding_config->'evaluationCriteria', 'null'::jsonb),
        '{"correctnessWeight":50,"efficiencyWeight":20,"codeQualityWeight":15,"edgeCaseWeight":15,"showFeedbackToCandidate":true}'::jsonb
      ),
      COALESCE(
        NULLIF(p_coding_config->'finalWeights', 'null'::jsonb),
        '{"voiceWeight":25,"technicalWeight":25,"codingWeight":35,"mlRandomForestWeight":15}'::jsonb
      )
    )
    ON CONFLICT (interview_id) DO UPDATE SET
      difficulty = EXCLUDED.difficulty,
      languages = EXCLUDED.languages,
      topics = EXCLUDED.topics,
      duration = EXCLUDED.duration,
      trigger_mode = EXCLUDED.trigger_mode,
      trigger_after_questions = EXCLUDED.trigger_after_questions,
      evaluation_criteria = EXCLUDED.evaluation_criteria,
      final_weights = EXCLUDED.final_weights,
      updated_at = NOW()
    RETURNING id INTO v_round_id;

    IF p_coding_questions IS NOT NULL AND jsonb_typeof(p_coding_questions) = 'array' THEN
      -- Remove stale unsubmitted questions for this round, preserving submitted questions & their evaluation history
      DELETE FROM public.coding_questions cq
      WHERE cq.coding_round_id = v_round_id
        AND NOT EXISTS (
          SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = cq.id
        );

      SELECT COALESCE(MAX(order_index) + 1, 0)
      INTO v_next_order
      FROM public.coding_questions
      WHERE coding_round_id = v_round_id;

      FOR v_q, v_q_ord IN
        SELECT elem, ord
        FROM jsonb_array_elements(p_coding_questions) WITH ORDINALITY AS t(elem, ord)
      LOOP
        v_q_id := CASE
          WHEN TRIM(COALESCE(v_q->>'id', '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN TRIM(v_q->>'id')::UUID
          ELSE gen_random_uuid()
        END;

        -- Never overwrite or mutate a question that already has candidate submissions / evaluations
        IF EXISTS (
          SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = v_q_id
        ) THEN
          CONTINUE;
        END IF;

        v_target_order := COALESCE(NULLIF(TRIM(v_q->>'order_index'), '')::INTEGER, (v_q_ord - 1)::INTEGER);
        IF EXISTS (
          SELECT 1
          FROM public.coding_questions cq
          WHERE cq.coding_round_id = v_round_id
            AND cq.order_index = v_target_order
            AND cq.id <> v_q_id
        ) THEN
          v_target_order := v_next_order;
          v_next_order := v_next_order + 1;
        END IF;

        INSERT INTO public.coding_questions (
          id,
          coding_round_id,
          interview_id,
          order_index,
          title,
          description,
          difficulty,
          topic,
          input_format,
          output_format,
          constraints,
          sample_cases,
          hidden_test_cases,
          starter_code,
          expected_behavior,
          time_limit_seconds,
          memory_limit_mb
        )
        VALUES (
          v_q_id,
          v_round_id,
          p_interview_id,
          v_target_order,
          COALESCE(NULLIF(v_q->>'title', ''), 'Coding Challenge'),
          COALESCE(v_q->>'description', ''),
          COALESCE(NULLIF(TRIM(v_q->>'difficulty'), ''), 'Medium'),
          COALESCE(NULLIF(TRIM(v_q->>'topic'), ''), 'Arrays'),
          COALESCE(v_q->>'input_format', ''),
          COALESCE(v_q->>'output_format', ''),
          COALESCE(v_q->>'constraints', ''),
          COALESCE(NULLIF(v_q->'sample_cases', 'null'::jsonb), '[]'::jsonb),
          COALESCE(NULLIF(v_q->'hidden_test_cases', 'null'::jsonb), '[]'::jsonb),
          COALESCE(NULLIF(v_q->'starter_code', 'null'::jsonb), '{}'::jsonb),
          COALESCE(v_q->>'expected_behavior', ''),
          COALESCE(NULLIF(TRIM(v_q->>'time_limit_seconds'), '')::DOUBLE PRECISION, 2.0),
          COALESCE(NULLIF(TRIM(v_q->>'memory_limit_mb'), '')::INTEGER, 256)
        )
        ON CONFLICT (id) DO UPDATE SET
          coding_round_id = EXCLUDED.coding_round_id,
          interview_id = EXCLUDED.interview_id,
          order_index = EXCLUDED.order_index,
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          difficulty = EXCLUDED.difficulty,
          topic = EXCLUDED.topic,
          input_format = EXCLUDED.input_format,
          output_format = EXCLUDED.output_format,
          constraints = EXCLUDED.constraints,
          sample_cases = EXCLUDED.sample_cases,
          hidden_test_cases = EXCLUDED.hidden_test_cases,
          starter_code = EXCLUDED.starter_code,
          expected_behavior = EXCLUDED.expected_behavior,
          time_limit_seconds = EXCLUDED.time_limit_seconds,
          memory_limit_mb = EXCLUDED.memory_limit_mb
        WHERE NOT EXISTS (
          SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = public.coding_questions.id
        );

        v_next_order := GREATEST(v_next_order, v_target_order + 1);
      END LOOP;
    END IF;
  END IF;

  -- 5. Deduct 1 credit ONLY after interview + (when coding_enabled) coding_rounds & coding_questions succeed
  v_new_credits := v_current_credits - 1;
  UPDATE public.users SET credits = v_new_credits WHERE id = v_user_id;

  INSERT INTO public.credit_transactions (user_id, interview_id, amount, reason, idempotency_key, created_at)
  VALUES (v_user_id, p_interview_id, -1, 'interview_created', p_idempotency_key, NOW())
  RETURNING id INTO v_tx_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'interview_id', p_interview_id,
    'coding_round_id', v_round_id,
    'transaction_id', v_tx_id,
    'remaining_credits', v_new_credits
  );
EXCEPTION WHEN OTHERS THEN
  -- Roll back the entire atomic transaction on any persistence error
  RAISE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) TO service_role;

-- 11. Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
