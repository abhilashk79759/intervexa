-- ============================================================================
-- File: supabase_rpc_functions_fix.sql
-- Purpose: Create hardened atomic RPC functions:
--   1. public.transact_credit_atomic
--   2. public.create_interview_with_coding_atomic
--
-- Requirements satisfied:
--   - Exact parameter names, types, defaults, and JSONB response shapes expected
--     by services/dbService.ts
--   - Exact lowercase schema table and column names
--   - SECURITY DEFINER with fixed SET search_path = public, pg_temp
--   - Explicit transaction-scoped advisory locking + row locking (FOR UPDATE)
--   - No negative balances, no auto-created users, no free credits
--   - Strict idempotency rejecting key reuse across different accounts/details
--   - Preserves existing coding submissions and evaluations history
--   - Execution restricted exclusively to service_role
--
-- Note: Does NOT alter tables, triggers, or RLS policies.
-- ============================================================================

-- Preflight validation: confirm public.credit_transactions has a CHECK
-- constraint on reason permitting 'interview_created' before creating RPCs.
DO $$
DECLARE
  v_has_valid_reason_check BOOLEAN := FALSE;
BEGIN
  IF pg_catalog.to_regclass('public.credit_transactions') IS NULL THEN
    RAISE EXCEPTION
      'Preflight check failed: table public.credit_transactions does not exist. Apply the credit_transactions migration (supabase/migrations/20261202000001_coding_rounds_and_atomic_creation.sql) first before running supabase_rpc_functions_fix.sql.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
    WHERE n.nspname = 'public'
      AND t.relname = 'credit_transactions'
      AND a.attname = 'reason'
      AND NOT a.attisdropped
      AND c.contype = 'c'
      AND POSITION('''interview_created''' IN pg_catalog.pg_get_constraintdef(c.oid)) > 0
  )
  INTO v_has_valid_reason_check;

  IF NOT v_has_valid_reason_check THEN
    RAISE EXCEPTION
      'Preflight check failed: public.credit_transactions is missing a CHECK constraint on "reason" permitting ''interview_created''. Apply the credit_transactions migration (supabase/migrations/20261128000001_atomic_interview_creation_and_credit.sql or 20261202000001_coding_rounds_and_atomic_creation.sql) first before running supabase_rpc_functions_fix.sql.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.transact_credit_atomic(
  p_user_id UUID,
  p_amount INTEGER,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_interview_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_reason TEXT;
  v_clean_idem_key TEXT;
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_new_credits INTEGER;
  v_tx_id UUID;
BEGIN
  v_clean_reason := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_clean_idem_key := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');

  -- 1. Validate inputs before locking or modifying rows
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'user_id is required'
    );
  END IF;

  IF p_amount IS NULL OR p_amount = 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'amount must be a non-zero integer'
    );
  END IF;

  IF v_clean_reason IS NULL
     OR v_clean_reason NOT IN (
       'interview_started',
       'interview_created',
       'refund_failed_call',
       'top_up',
       'admin_adjustment',
       'signup_bonus'
     ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid credit transaction reason'
    );
  END IF;

  IF v_clean_idem_key IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'idempotency_key is required'
    );
  END IF;

  -- 2. Serialize concurrent calls sharing the same idempotency_key across both RPCs
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_clean_idem_key)::BIGINT);

  SELECT id, user_id, interview_id, amount, reason, created_at
  INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = v_clean_idem_key;

  IF FOUND THEN
    IF v_existing_tx.user_id IS DISTINCT FROM p_user_id THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key belongs to a different user'
      );
    END IF;

    IF v_existing_tx.amount IS DISTINCT FROM p_amount
       OR v_existing_tx.reason IS DISTINCT FROM v_clean_reason
       OR v_existing_tx.interview_id IS DISTINCT FROM p_interview_id THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key parameters do not match original transaction'
      );
    END IF;

    SELECT credits
    INTO v_current_credits
    FROM public.users
    WHERE id = v_existing_tx.user_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'transaction_id', v_existing_tx.id,
      'amount', v_existing_tx.amount,
      'new_balance', COALESCE(v_current_credits, 0),
      'balance', COALESCE(v_current_credits, 0)
    );
  END IF;

  -- 3. Validate interview FK reference when p_interview_id is supplied
  IF p_interview_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.interviews WHERE interview_id = p_interview_id
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Interview not found'
    );
  END IF;

  -- 4. Lock existing user row; never auto-create users or grant free credits
  SELECT credits
  INTO v_current_credits
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User not found'
    );
  END IF;

  v_current_credits := COALESCE(v_current_credits, 0);
  v_new_credits := v_current_credits + p_amount;

  IF v_new_credits < 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits',
      'current_balance', v_current_credits,
      'requested_deduction', ABS(p_amount)
    );
  END IF;

  -- 5. Append immutable ledger entry and update active user balance atomically
  INSERT INTO public.credit_transactions (
    user_id,
    interview_id,
    amount,
    reason,
    idempotency_key,
    created_at
  )
  VALUES (
    p_user_id,
    p_interview_id,
    p_amount,
    v_clean_reason,
    v_clean_idem_key,
    NOW()
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.users
  SET credits = v_new_credits
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'transaction_id', v_tx_id,
    'amount', p_amount,
    'reason', v_clean_reason,
    'previous_balance', v_current_credits,
    'new_balance', v_new_credits,
    'balance', v_new_credits
  );
END;
$$;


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
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_idem_key TEXT;
  v_clean_email TEXT;
  v_clean_job_position TEXT;
  v_clean_job_description TEXT;
  v_clean_type TEXT;
  v_user_id UUID;
  v_user_email TEXT;
  v_user_role TEXT;
  v_current_credits INTEGER;
  v_existing_tx RECORD;
  v_tx_id UUID;
  v_new_credits INTEGER;
  v_round_id UUID;
  v_round_difficulty TEXT;
  v_round_duration INTEGER;
  v_round_trigger_mode TEXT;
  v_round_trigger_after INTEGER;
  v_q JSONB;
  v_q_ord BIGINT;
  v_q_id UUID;
  v_q_difficulty TEXT;
  v_q_time_limit DOUBLE PRECISION;
  v_q_memory_limit INTEGER;
  v_target_order INTEGER;
  v_next_order INTEGER;
BEGIN
  v_clean_idem_key := NULLIF(TRIM(COALESCE(p_idempotency_key, '')), '');
  v_clean_email := LOWER(NULLIF(TRIM(COALESCE(p_user_email, '')), ''));
  v_clean_job_position := NULLIF(TRIM(COALESCE(p_job_position, '')), '');
  v_clean_job_description := NULLIF(TRIM(COALESCE(p_job_description, '')), '');
  v_clean_type := COALESCE(NULLIF(TRIM(COALESCE(p_type, '')), ''), 'Technical');

  -- 0. Validate required parameters before acquiring locks or writing rows
  IF p_interview_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'interview_id is required.'
    );
  END IF;

  IF v_clean_idem_key IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'idempotency_key is required.'
    );
  END IF;

  IF v_clean_email IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter email is required.'
    );
  END IF;

  IF v_clean_job_position IS NULL OR v_clean_job_description IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'job_position and job_description are required.'
    );
  END IF;

  IF v_clean_type NOT IN ('Technical', 'Behavioral', 'Experience', 'Problem-Solving', 'Leadership') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid interview type.'
    );
  END IF;

  IF COALESCE(p_coding_enabled, FALSE) THEN
    IF p_coding_config IS NULL OR jsonb_typeof(p_coding_config) <> 'object' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid coding configuration: coding_config is required when coding_enabled is TRUE.'
      );
    END IF;

    IF p_coding_questions IS NOT NULL
       AND jsonb_typeof(p_coding_questions) NOT IN ('array', 'null') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid coding questions payload: coding_questions must be a JSON array.'
      );
    END IF;
  END IF;

  -- 1. Serialize concurrent duplicate requests sharing the same idempotency_key
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_clean_idem_key)::BIGINT);

  SELECT id, user_id, interview_id, amount, reason, created_at
  INTO v_existing_tx
  FROM public.credit_transactions
  WHERE idempotency_key = v_clean_idem_key;

  IF FOUND THEN
    IF v_existing_tx.reason IS DISTINCT FROM 'interview_created'
       OR v_existing_tx.amount IS DISTINCT FROM -1 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key is already bound to a different transaction type.'
      );
    END IF;

    IF v_existing_tx.interview_id IS DISTINCT FROM p_interview_id THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key is already bound to a different interview_id.'
      );
    END IF;

    IF p_auth_user_id IS NOT NULL
       AND v_existing_tx.user_id IS DISTINCT FROM p_auth_user_id THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key belongs to a different recruiter account.'
      );
    END IF;

    SELECT id, email, credits
    INTO v_user_id, v_user_email, v_current_credits
    FROM public.users
    WHERE id = v_existing_tx.user_id;

    IF NOT FOUND
       OR LOWER(TRIM(COALESCE(v_user_email, ''))) <> v_clean_email THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Idempotency key belongs to a different recruiter account.'
      );
    END IF;

    SELECT id
    INTO v_round_id
    FROM public.coding_rounds
    WHERE interview_id = v_existing_tx.interview_id;

    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'interview_id', v_existing_tx.interview_id,
      'coding_round_id', v_round_id,
      'transaction_id', v_existing_tx.id,
      'remaining_credits', COALESCE(v_current_credits, 0)
    );
  END IF;

  -- 2. Look up and lock existing recruiter account (never auto-create users or grant credits)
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
    WHERE LOWER(email) = v_clean_email
    FOR UPDATE;
  END IF;

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter account not found. Please sign in with a registered recruiter account.'
    );
  END IF;

  IF LOWER(TRIM(COALESCE(v_user_email, ''))) <> v_clean_email THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Recruiter account identity mismatch.'
    );
  END IF;

  IF v_user_role IS NULL OR v_user_role NOT IN ('recruiter', 'admin') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Only recruiter or admin accounts can create interviews.'
    );
  END IF;

  v_current_credits := COALESCE(v_current_credits, 0);
  IF v_current_credits < 1 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits. 1 credit required to create an interview pipeline.',
      'current_balance', v_current_credits
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.interviews WHERE interview_id = p_interview_id) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Interview already exists for this interview_id.'
    );
  END IF;

  -- 3. Insert interview record using exact lowercase PostgreSQL column identifiers
  INSERT INTO public.interviews (
    interview_id,
    useremail,
    jobposition,
    jobdescription,
    duration,
    type,
    questionlist,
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
    v_clean_email,
    v_clean_job_position,
    v_clean_job_description,
    COALESCE(NULLIF(TRIM(COALESCE(p_duration, '')), ''), '15 mins'),
    v_clean_type,
    CASE
      WHEN p_question_list IS NOT NULL AND jsonb_typeof(p_question_list) = 'array'
        THEN p_question_list
      ELSE '[]'::jsonb
    END,
    COALESCE(p_link_expiry, NOW() + INTERVAL '7 days'),
    'created',
    TRUE,
    NULLIF(TRIM(COALESCE(p_resume_filename, '')), ''),
    NULLIF(TRIM(COALESCE(p_resume_url, '')), ''),
    CASE
      WHEN p_resume_analysis IS NOT NULL AND jsonb_typeof(p_resume_analysis) <> 'null'
        THEN p_resume_analysis
      ELSE NULL
    END,
    CASE
      WHEN p_resume_match IS NOT NULL AND jsonb_typeof(p_resume_match) <> 'null'
        THEN p_resume_match
      ELSE NULL
    END,
    NULLIF(TRIM(COALESCE(p_company_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_experience_level, '')), ''),
    COALESCE(p_coding_enabled, FALSE),
    CASE WHEN COALESCE(p_coding_enabled, FALSE) THEN p_coding_config ELSE NULL END,
    'INTRODUCTION',
    NOW()
  );

  -- 4. Persist coding_rounds and coding_questions BEFORE deducting credits
  IF COALESCE(p_coding_enabled, FALSE) THEN
    IF p_coding_round_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.coding_rounds WHERE id = p_coding_round_id
    ) THEN
      v_round_id := gen_random_uuid();
    ELSE
      v_round_id := COALESCE(p_coding_round_id, gen_random_uuid());
    END IF;

    v_round_difficulty := CASE LOWER(TRIM(COALESCE(p_coding_config->>'difficulty', '')))
      WHEN 'easy' THEN 'Easy'
      WHEN 'hard' THEN 'Hard'
      ELSE 'Medium'
    END;

    v_round_duration := CASE
      WHEN TRIM(COALESCE(p_coding_config->>'durationMinutes', '')) ~ '^[0-9]+(\.[0-9]+)?$'
        THEN GREATEST(10, LEAST(120, FLOOR(TRIM(p_coding_config->>'durationMinutes')::NUMERIC)::INTEGER))
      ELSE 30
    END;

    v_round_trigger_mode := COALESCE(
      NULLIF(TRIM(COALESCE(p_coding_config->>'triggerMode', '')), ''),
      'after_technical'
    );

    v_round_trigger_after := CASE
      WHEN TRIM(COALESCE(p_coding_config->>'triggerAfterQuestions', '')) ~ '^[0-9]+(\.[0-9]+)?$'
        THEN GREATEST(1, FLOOR(TRIM(p_coding_config->>'triggerAfterQuestions')::NUMERIC)::INTEGER)
      ELSE 3
    END;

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
      v_round_difficulty,
      CASE
        WHEN p_coding_config->'languages' IS NOT NULL
             AND jsonb_typeof(p_coding_config->'languages') = 'array'
             AND jsonb_array_length(p_coding_config->'languages') > 0
          THEN p_coding_config->'languages'
        ELSE '["python","java","cpp"]'::jsonb
      END,
      CASE
        WHEN p_coding_config->'topics' IS NOT NULL
             AND jsonb_typeof(p_coding_config->'topics') = 'array'
             AND jsonb_array_length(p_coding_config->'topics') > 0
          THEN p_coding_config->'topics'
        ELSE '["Arrays","Hashing"]'::jsonb
      END,
      v_round_duration,
      v_round_trigger_mode,
      v_round_trigger_after,
      CASE
        WHEN p_coding_config->'evaluationCriteria' IS NOT NULL
             AND jsonb_typeof(p_coding_config->'evaluationCriteria') = 'object'
          THEN p_coding_config->'evaluationCriteria'
        ELSE '{"correctnessWeight":50,"efficiencyWeight":20,"codeQualityWeight":15,"edgeCaseWeight":15,"showFeedbackToCandidate":true}'::jsonb
      END,
      CASE
        WHEN p_coding_config->'finalWeights' IS NOT NULL
             AND jsonb_typeof(p_coding_config->'finalWeights') = 'object'
          THEN p_coding_config->'finalWeights'
        ELSE '{"voiceWeight":25,"technicalWeight":25,"codingWeight":35,"mlRandomForestWeight":15}'::jsonb
      END
    )
    ON CONFLICT (interview_id) DO UPDATE SET
      difficulty = EXCLUDED.difficulty,
      languages = EXCLUDED.languages,
      topics = EXCLUDED.topics,
      duration = EXCLUDED.duration,
      trigger_mode = EXCLUDED.trigger_mode,
      trigger_after_questions = EXCLUDED.trigger_after_questions,
      evaluation_criteria = EXCLUDED.evaluation_criteria,
      final_weights = EXCLUDED.final_weights
    RETURNING id INTO v_round_id;

    IF p_coding_questions IS NOT NULL
       AND jsonb_typeof(p_coding_questions) = 'array'
       AND jsonb_array_length(p_coding_questions) > 0 THEN
      -- Delete only stale unsubmitted questions for this round absent from incoming IDs;
      -- never delete questions referenced by coding_submissions or coding_evaluations.
      DELETE FROM public.coding_questions cq
      WHERE cq.coding_round_id = v_round_id
        AND NOT EXISTS (
          SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = cq.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.coding_evaluations ce WHERE ce.question_id = cq.id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(p_coding_questions) AS elem
          WHERE TRIM(COALESCE(elem->>'id', '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND TRIM(elem->>'id')::UUID = cq.id
        );

      SELECT COALESCE(MAX(order_index) + 1, 0)
      INTO v_next_order
      FROM public.coding_questions
      WHERE coding_round_id = v_round_id;

      FOR v_q, v_q_ord IN
        SELECT elem, ord
        FROM jsonb_array_elements(p_coding_questions) WITH ORDINALITY AS t(elem, ord)
      LOOP
        IF jsonb_typeof(v_q) <> 'object' THEN
          CONTINUE;
        END IF;

        v_q_id := CASE
          WHEN TRIM(COALESCE(v_q->>'id', '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN TRIM(v_q->>'id')::UUID
          ELSE gen_random_uuid()
        END;

        -- Prevent overwriting or hijacking a question ID that belongs to another interview
        IF EXISTS (
          SELECT 1
          FROM public.coding_questions cq
          WHERE cq.id = v_q_id
            AND cq.interview_id <> p_interview_id
        ) THEN
          v_q_id := gen_random_uuid();
        END IF;

        -- Preserve any question in this round that already has candidate submissions or evaluations
        IF EXISTS (
          SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = v_q_id
        ) OR EXISTS (
          SELECT 1 FROM public.coding_evaluations ce WHERE ce.question_id = v_q_id
        ) THEN
          CONTINUE;
        END IF;

        v_q_difficulty := CASE LOWER(TRIM(COALESCE(v_q->>'difficulty', '')))
          WHEN 'easy' THEN 'Easy'
          WHEN 'hard' THEN 'Hard'
          ELSE 'Medium'
        END;

        v_q_time_limit := CASE
          WHEN TRIM(COALESCE(v_q->>'time_limit_seconds', '')) ~ '^[0-9]+(\.[0-9]+)?$'
               AND (TRIM(v_q->>'time_limit_seconds')::DOUBLE PRECISION) > 0
            THEN TRIM(v_q->>'time_limit_seconds')::DOUBLE PRECISION
          ELSE 2.0
        END;

        v_q_memory_limit := CASE
          WHEN TRIM(COALESCE(v_q->>'memory_limit_mb', '')) ~ '^[0-9]+(\.[0-9]+)?$'
               AND FLOOR(TRIM(v_q->>'memory_limit_mb')::NUMERIC)::INTEGER > 0
            THEN FLOOR(TRIM(v_q->>'memory_limit_mb')::NUMERIC)::INTEGER
          ELSE 256
        END;

        v_target_order := CASE
          WHEN TRIM(COALESCE(v_q->>'order_index', '')) ~ '^[0-9]+(\.[0-9]+)?$'
            THEN FLOOR(TRIM(v_q->>'order_index')::NUMERIC)::INTEGER
          ELSE (v_q_ord - 1)::INTEGER
        END;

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
          v_q_difficulty,
          COALESCE(NULLIF(TRIM(COALESCE(v_q->>'topic', '')), ''), 'Arrays'),
          COALESCE(v_q->>'input_format', ''),
          COALESCE(v_q->>'output_format', ''),
          COALESCE(v_q->>'constraints', ''),
          CASE
            WHEN v_q->'sample_cases' IS NOT NULL AND jsonb_typeof(v_q->'sample_cases') = 'array'
              THEN v_q->'sample_cases'
            ELSE '[]'::jsonb
          END,
          CASE
            WHEN v_q->'hidden_test_cases' IS NOT NULL AND jsonb_typeof(v_q->'hidden_test_cases') = 'array'
              THEN v_q->'hidden_test_cases'
            ELSE '[]'::jsonb
          END,
          CASE
            WHEN v_q->'starter_code' IS NOT NULL AND jsonb_typeof(v_q->'starter_code') = 'object'
              THEN v_q->'starter_code'
            ELSE '{}'::jsonb
          END,
          COALESCE(v_q->>'expected_behavior', ''),
          v_q_time_limit,
          v_q_memory_limit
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
        WHERE public.coding_questions.interview_id = EXCLUDED.interview_id
          AND NOT EXISTS (
            SELECT 1 FROM public.coding_submissions cs WHERE cs.question_id = public.coding_questions.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.coding_evaluations ce WHERE ce.question_id = public.coding_questions.id
          );

        v_next_order := GREATEST(v_next_order, v_target_order + 1);
      END LOOP;
    END IF;
  END IF;

  -- 5. Deduct 1 credit atomically ONLY after interview + coding persistence succeed
  v_new_credits := v_current_credits - 1;
  IF v_new_credits < 0 THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  UPDATE public.users
  SET credits = v_new_credits
  WHERE id = v_user_id;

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
    v_clean_idem_key,
    NOW()
  )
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
  -- Roll back entire atomic transaction on any persistence or constraint error
  RAISE;
END;
$$;

-- Restrict execution permissions strictly to service_role
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_interview_with_coding_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, UUID, BOOLEAN, JSONB, UUID, JSONB) TO service_role;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- VERIFICATION SQL: Confirm existence, signatures, security settings & grants
-- ============================================================================

SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
  pg_catalog.pg_get_function_result(p.oid) AS return_type,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(
      COALESCE(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))
    ) AS acl
    WHERE acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) AS public_can_execute,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'transact_credit_atomic',
    'create_interview_with_coding_atomic'
  )
ORDER BY p.proname, identity_arguments;

SELECT
  routine_schema,
  routine_name,
  specific_name,
  grantee,
  privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name IN (
    'transact_credit_atomic',
    'create_interview_with_coding_atomic'
  )
ORDER BY routine_name, grantee, privilege_type;
