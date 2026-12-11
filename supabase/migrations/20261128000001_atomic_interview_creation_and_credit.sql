-- Migration: 20261128000001_atomic_interview_creation_and_credit.sql
-- Description: Atomic Interview Creation, Credit Verification, Deduction, and Idempotency

-- 1. Ensure optional metadata and tracking columns exist on interviews table
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'created';
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS credit_deducted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS vapi_call_id TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_filename TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_url TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_analysis JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS resume_match JSONB;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS company_name TEXT;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS experience_level TEXT;

-- 2. Update credit_transactions check constraint to allow 'interview_created'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'credit_transactions_reason_check'
  ) THEN
    ALTER TABLE public.credit_transactions DROP CONSTRAINT credit_transactions_reason_check;
    ALTER TABLE public.credit_transactions ADD CONSTRAINT credit_transactions_reason_check CHECK (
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
END $$;

-- 3. Atomic PostgreSQL Function: create_interview_and_deduct_credit_atomic
-- Creates an interview, verifies recruiter has sufficient credits, deducts exactly 1 credit,
-- and records the ledger transaction in a single ACID operation. Rolls back completely on failure.
CREATE OR REPLACE FUNCTION public.create_interview_and_deduct_credit_atomic(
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
  p_experience_level TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID;
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_tx_id UUID;
  v_new_credits INTEGER;
BEGIN
  -- 1. Idempotency Check: if this idempotency key was already executed, return existing state
  SELECT id, amount, created_at INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    SELECT credits INTO v_current_credits
    FROM public.users
    WHERE LOWER(email) = LOWER(p_user_email);

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'interview_id', p_interview_id,
      'transaction_id', v_existing_tx.id,
      'remaining_credits', COALESCE(v_current_credits, 0)
    );
  END IF;

  -- 2. Lock the recruiter user row for update to prevent concurrent race conditions
  SELECT id, credits INTO v_user_id, v_current_credits
  FROM public.users
  WHERE LOWER(email) = LOWER(p_user_email)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter account not found. Please log in again.'
    );
  END IF;

  -- 3. Verify recruiter has at least 1 credit available
  IF v_current_credits < 1 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits. 1 credit required to create an interview pipeline.',
      'current_balance', v_current_credits
    );
  END IF;

  -- 4. Insert interview record with credit_deducted = TRUE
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
    created_at
  )
  VALUES (
    p_interview_id,
    LOWER(p_user_email),
    p_job_position,
    p_job_description,
    p_duration,
    p_type,
    p_question_list,
    p_link_expiry,
    'created',
    TRUE,
    p_resume_filename,
    p_resume_url,
    p_resume_analysis,
    p_resume_match,
    p_company_name,
    p_experience_level,
    NOW()
  );

  -- 5. Deduct exactly 1 credit atomically
  v_new_credits := v_current_credits - 1;
  UPDATE public.users
  SET credits = v_new_credits
  WHERE id = v_user_id;

  -- 6. Record immutable credit transaction in ledger
  INSERT INTO public.credit_transactions (
    user_id,
    interview_id,
    amount,
    reason,
    idempotency_key,
    created_at
  )
  VALUES (
    v_user_id,
    p_interview_id,
    -1,
    'interview_created',
    p_idempotency_key,
    NOW()
  )
  RETURNING id INTO v_tx_id;

  -- 7. Return atomic success response
  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'interview_id', p_interview_id,
    'transaction_id', v_tx_id,
    'remaining_credits', v_new_credits
  );

EXCEPTION WHEN OTHERS THEN
  -- PostgreSQL automatically rolls back the entire transaction upon exception
  RAISE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Restrict function execution strictly to service_role and authenticated users
REVOKE ALL ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) TO authenticated;
