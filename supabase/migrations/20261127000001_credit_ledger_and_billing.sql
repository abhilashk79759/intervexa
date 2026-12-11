-- Migration: 20261127000001_credit_ledger_and_billing.sql
-- Description: Phase A2 Credit Ledger, Append-Only Auditing, Atomic Transactions & Recruiter Decisions

-- 1. Create credit_transactions ledger table
CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  interview_id UUID REFERENCES public.interviews(interview_id) ON DELETE SET NULL,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN (
      'interview_started',
      'refund_failed_call',
      'top_up',
      'admin_adjustment',
      'signup_bonus'
    )
  ),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Performance indexes for ledger
CREATE INDEX IF NOT EXISTS idx_credit_transactions_user_id ON public.credit_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_interview_id ON public.credit_transactions(interview_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_idempotency ON public.credit_transactions(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_created_at ON public.credit_transactions(created_at DESC);

-- 2. Enable Row Level Security (RLS) - Append-Only Enforcement
ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own credit transactions" ON public.credit_transactions;
DROP POLICY IF EXISTS "No direct update on credit transactions" ON public.credit_transactions;
DROP POLICY IF EXISTS "No direct delete on credit transactions" ON public.credit_transactions;

-- Allow users to view only their own credit transactions
CREATE POLICY "Users can view own credit transactions"
  ON public.credit_transactions
  FOR SELECT
  USING (
    user_id = auth.uid()
    OR user_id IN (
      SELECT id FROM public.users
      WHERE LOWER(email) = LOWER(auth.jwt()->>'email')
    )
  );

-- STRICT APPEND-ONLY: No UPDATE or DELETE policies are granted to anyone.
-- Direct INSERT is restricted to service-role only (no public/anon/authenticated insert policy).

-- 3. Backfill opening-balance rows for existing users so the ledger and balance agree
INSERT INTO public.credit_transactions (user_id, amount, reason, idempotency_key, created_at)
SELECT 
  id,
  credits,
  'signup_bonus',
  'backfill_user_' || id::text,
  created_at
FROM public.users
WHERE credits > 0
ON CONFLICT (idempotency_key) DO NOTHING;

-- 4. Atomic PostgreSQL Ledger Transaction Function
-- Locks user row, checks idempotency, refuses insufficient balance, records ledger row, updates balance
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
  -- 1. Idempotency Check: if this idempotency key was already executed, return existing state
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

  -- 2. Lock the user's balance row for update
  SELECT credits INTO v_current_credits
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User not found'
    );
  END IF;

  -- 3. Check for sufficient funds if deducting (p_amount < 0)
  IF p_amount < 0 AND (v_current_credits + p_amount < 0) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient credits',
      'current_balance', v_current_credits,
      'requested_deduction', ABS(p_amount)
    );
  END IF;

  -- 4. Calculate new balance
  v_new_credits := v_current_credits + p_amount;

  -- 5. Record immutable ledger row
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
    p_reason,
    p_idempotency_key,
    NOW()
  )
  RETURNING id INTO v_tx_id;

  -- 6. Update user's active balance column
  UPDATE public.users
  SET credits = v_new_credits
  WHERE id = p_user_id;

  -- 7. Return atomic success response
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

-- Restrict function execution strictly to service-role (never exposed to browser / anon)
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.transact_credit_atomic(UUID, INTEGER, TEXT, TEXT, UUID) TO service_role;

-- 5. Recruiter Decision Record Fields on interview_results
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS recruiter_notes TEXT;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS decided_by TEXT;
ALTER TABLE public.interview_results ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;

-- 6. Tighten RLS on interview_results to ensure recruiter-only decision updates
DROP POLICY IF EXISTS "Allow update on interview results" ON public.interview_results;
DROP POLICY IF EXISTS "Recruiters can update own interview results" ON public.interview_results;

CREATE POLICY "Recruiters can update own interview results"
  ON public.interview_results
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = interview_results.interview_id
      AND (
        LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
        OR i.userEmail = (SELECT email FROM auth.users WHERE id = auth.uid())
      )
    )
  );
