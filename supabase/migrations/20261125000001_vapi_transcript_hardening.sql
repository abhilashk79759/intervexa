-- Migration: 20261125000001_vapi_transcript_hardening.sql
-- Description: VAPI voice interview hardening (transcripts, call logs, idempotent deduplication, atomic credit deduction)

-- 1. Extend interviews table with status, credit deduction tracking, and call ID
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'created';
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS credit_deducted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS vapi_call_id TEXT;

-- 2. Create interview_transcripts table with idempotent unique constraint
CREATE TABLE IF NOT EXISTS public.interview_transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  vapi_call_id TEXT NOT NULL,
  speaker TEXT NOT NULL CHECK (speaker IN ('assistant', 'user', 'system')),
  role TEXT NOT NULL DEFAULT 'user',
  transcript TEXT NOT NULL,
  transcript_type TEXT NOT NULL DEFAULT 'final' CHECK (transcript_type IN ('final', 'reconciled')),
  confidence DOUBLE PRECISION DEFAULT 1.0,
  turn_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_interview_transcripts_call_turn UNIQUE (vapi_call_id, turn_order)
);

-- 3. Create vapi_call_logs table for audit, billing, and lifecycle tracking
CREATE TABLE IF NOT EXISTS public.vapi_call_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  vapi_call_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'started',
  ended_reason TEXT,
  duration_seconds INTEGER DEFAULT 0,
  recording_url TEXT,
  summary TEXT,
  transcript TEXT,
  cost DOUBLE PRECISION DEFAULT 0.0,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Create performance indexes
CREATE INDEX IF NOT EXISTS idx_transcripts_interview_id ON public.interview_transcripts(interview_id);
CREATE INDEX IF NOT EXISTS idx_transcripts_call_id ON public.interview_transcripts(vapi_call_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_interview_id ON public.vapi_call_logs(interview_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_call_id ON public.vapi_call_logs(vapi_call_id);
CREATE INDEX IF NOT EXISTS idx_interviews_status ON public.interviews(status);
CREATE INDEX IF NOT EXISTS idx_interviews_vapi_call_id ON public.interviews(vapi_call_id);

-- 5. Enable Row Level Security (RLS) on new tables
ALTER TABLE public.interview_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vapi_call_logs ENABLE ROW LEVEL SECURITY;

-- Drop prior policies if they exist to allow clean re-runs
DROP POLICY IF EXISTS "Recruiters can view transcripts of own interviews" ON public.interview_transcripts;
DROP POLICY IF EXISTS "Recruiters can view call logs of own interviews" ON public.vapi_call_logs;

-- Recruiters can read transcripts only for interviews they created
CREATE POLICY "Recruiters can view transcripts of own interviews"
  ON public.interview_transcripts
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = interview_transcripts.interview_id
      AND (
        LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
        OR i.userEmail = (SELECT email FROM auth.users WHERE id = auth.uid())
      )
    )
  );

-- Recruiters can read call logs only for interviews they created
CREATE POLICY "Recruiters can view call logs of own interviews"
  ON public.vapi_call_logs
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = vapi_call_logs.interview_id
      AND (
        LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
        OR i.userEmail = (SELECT email FROM auth.users WHERE id = auth.uid())
      )
    )
  );

-- Note: No INSERT or UPDATE policies are created for anon/authenticated roles.
-- Writes are strictly restricted to the server-side Supabase service-role client.

-- 6. Atomic credit deduction procedure (deducts once per interview upon in-progress connection)
CREATE OR REPLACE FUNCTION public.deduct_interview_credit_atomic(
  p_interview_id UUID,
  p_vapi_call_id TEXT
)
RETURNS JSONB AS $$
DECLARE
  v_user_email TEXT;
  v_already_deducted BOOLEAN;
  v_current_credits INTEGER;
BEGIN
  -- Lock the interview row for update
  SELECT userEmail, credit_deducted INTO v_user_email, v_already_deducted
  FROM public.interviews
  WHERE interview_id = p_interview_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Interview not found');
  END IF;

  -- Idempotent check: if already deducted, do not deduct again
  IF v_already_deducted THEN
    RETURN jsonb_build_object('success', true, 'already_deducted', true);
  END IF;

  -- Lock the recruiter user row
  SELECT credits INTO v_current_credits
  FROM public.users
  WHERE LOWER(email) = LOWER(v_user_email)
  FOR UPDATE;

  IF v_current_credits IS NULL OR v_current_credits < 1 THEN
    -- Mark interview as failed due to insufficient credits
    UPDATE public.interviews
    SET status = 'failed',
        vapi_call_id = p_vapi_call_id
    WHERE interview_id = p_interview_id;

    RETURN jsonb_build_object('success', false, 'error', 'Insufficient credits');
  END IF;

  -- Atomically deduct 1 credit
  UPDATE public.users
  SET credits = credits - 1
  WHERE LOWER(email) = LOWER(v_user_email);

  -- Mark interview as connected and credit deducted
  UPDATE public.interviews
  SET credit_deducted = TRUE,
      status = 'in-progress',
      vapi_call_id = p_vapi_call_id
  WHERE interview_id = p_interview_id;

  RETURN jsonb_build_object(
    'success', true,
    'deducted', true,
    'remaining_credits', v_current_credits - 1
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
