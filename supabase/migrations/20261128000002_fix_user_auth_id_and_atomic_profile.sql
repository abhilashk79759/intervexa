-- Migration: 20261128000002_fix_user_auth_id_and_atomic_profile.sql
-- Description: Align public.users.id with auth.users.id (auth.uid()), enable ON UPDATE CASCADE,
-- self-healing profile recovery, and robust atomic credit deduction.

-- 1. Ensure foreign keys cascade updates when public.users.id is aligned with auth.users.id
ALTER TABLE public.credit_transactions DROP CONSTRAINT IF EXISTS credit_transactions_user_id_fkey;
ALTER TABLE public.credit_transactions
  ADD CONSTRAINT credit_transactions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.users(id)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Update trigger on auth.users to ensure id is always synchronized on conflict
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  user_role TEXT;
  user_credits INTEGER;
BEGIN
  user_role := COALESCE(NEW.raw_user_meta_data->>'role', 'recruiter');
  user_credits := CASE WHEN user_role = 'candidate' THEN 0 ELSE 5 END;

  INSERT INTO public.users (id, email, credits, role)
  VALUES (
    NEW.id,
    NEW.email,
    user_credits,
    user_role
  )
  ON CONFLICT (email) DO UPDATE
  SET id = EXCLUDED.id,
      role = EXCLUDED.role,
      credits = CASE WHEN users.credits = 0 AND EXCLUDED.role = 'recruiter' THEN 5 ELSE users.credits END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3. Enhanced transact_credit_atomic with self-healing identity resolution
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
  v_resolved_user_id UUID;
  v_auth_email TEXT;
  v_auth_role TEXT;
BEGIN
  -- 1. Idempotency Check
  SELECT id, amount, created_at INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = p_idempotency_key;

  IF FOUND THEN
    SELECT credits INTO v_current_credits
    FROM public.users
    WHERE id = p_user_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'transaction_id', v_existing_tx.id,
      'amount', v_existing_tx.amount,
      'balance', COALESCE(v_current_credits, 0)
    );
  END IF;

  -- 2. Try locking row by UUID
  SELECT id, credits INTO v_resolved_user_id, v_current_credits
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  -- 3. If not found by UUID, try resolving via email linked to auth.users
  IF NOT FOUND THEN
    BEGIN
      SELECT email, COALESCE(raw_user_meta_data->>'role', 'recruiter')
      INTO v_auth_email, v_auth_role
      FROM auth.users
      WHERE id = p_user_id;

      IF FOUND THEN
        -- Find existing row in public.users by email
        SELECT id, credits INTO v_resolved_user_id, v_current_credits
        FROM public.users
        WHERE LOWER(email) = LOWER(v_auth_email)
        FOR UPDATE;

        IF FOUND THEN
          -- Synchronize ID so it matches auth.users.id
          UPDATE public.users SET id = p_user_id WHERE id = v_resolved_user_id;
          v_resolved_user_id := p_user_id;
        ELSE
          -- Provision missing profile in public.users
          INSERT INTO public.users (id, email, credits, role)
          VALUES (p_user_id, LOWER(v_auth_email), 5, v_auth_role)
          RETURNING id, credits INTO v_resolved_user_id, v_current_credits;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- In case auth.users table is not accessible in this context
    END;
  END IF;

  IF v_resolved_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User not found'
    );
  END IF;

  -- 4. Check sufficient balance
  IF p_amount < 0 AND (v_current_credits + p_amount < 0) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits',
      'current_balance', v_current_credits,
      'requested_deduction', ABS(p_amount)
    );
  END IF;

  -- 5. Calculate new balance
  v_new_credits := v_current_credits + p_amount;

  -- 6. Insert transaction
  INSERT INTO public.credit_transactions (
    user_id,
    interview_id,
    amount,
    reason,
    idempotency_key,
    created_at
  )
  VALUES (
    v_resolved_user_id,
    p_interview_id,
    p_amount,
    p_reason,
    p_idempotency_key,
    NOW()
  )
  RETURNING id INTO v_tx_id;

  -- 7. Update user balance
  UPDATE public.users
  SET credits = v_new_credits
  WHERE id = v_resolved_user_id;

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
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Enhanced create_interview_and_deduct_credit_atomic with auto-provisioning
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
  p_experience_level TEXT DEFAULT NULL,
  p_auth_user_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_user_id UUID;
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_tx_id UUID;
  v_new_credits INTEGER;
BEGIN
  -- 1. Idempotency Check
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

  -- 2. Resolve recruiter user by email or auth id
  SELECT id, credits INTO v_user_id, v_current_credits
  FROM public.users
  WHERE LOWER(email) = LOWER(p_user_email) OR (p_auth_user_id IS NOT NULL AND id = p_auth_user_id)
  FOR UPDATE;

  -- If recruiter profile is missing from public.users, auto-provision profile safely
  IF NOT FOUND THEN
    INSERT INTO public.users (id, email, credits, role)
    VALUES (
      COALESCE(p_auth_user_id, gen_random_uuid()),
      LOWER(p_user_email),
      5,
      'recruiter'
    )
    ON CONFLICT (email) DO UPDATE
    SET id = COALESCE(EXCLUDED.id, users.id)
    RETURNING id, credits INTO v_user_id, v_current_credits;
  ELSIF p_auth_user_id IS NOT NULL AND v_user_id <> p_auth_user_id THEN
    -- Align public.users.id with Supabase Auth UID
    UPDATE public.users SET id = p_auth_user_id WHERE id = v_user_id;
    v_user_id := p_auth_user_id;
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
  RAISE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant permissions to service_role and authenticated users
GRANT EXECUTE ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_interview_and_deduct_credit_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID) TO authenticated;
