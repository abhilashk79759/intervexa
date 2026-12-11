-- Migration: 20261201000002_dsa_coding_sessions.sql
-- Description: Dedicated coding_sessions table & DSA trigger configuration columns

-- 1. Add trigger configuration columns to coding_rounds
ALTER TABLE public.coding_rounds ADD COLUMN IF NOT EXISTS trigger_mode TEXT NOT NULL DEFAULT 'after_technical';
ALTER TABLE public.coding_rounds ADD COLUMN IF NOT EXISTS trigger_after_questions INTEGER NOT NULL DEFAULT 3;

-- 2. Create coding_sessions table for secure candidate session links (/candidate/coding/[sessionId])
CREATE TABLE IF NOT EXISTS public.coding_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES public.interviews(interview_id) ON DELETE CASCADE,
  coding_round_id UUID NOT NULL REFERENCES public.coding_rounds(id) ON DELETE CASCADE,
  candidate_email TEXT NOT NULL,
  candidate_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('created', 'active', 'submitted', 'evaluated', 'expired')) DEFAULT 'created',
  coding_url TEXT NOT NULL,
  started_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_coding_sessions_interview_candidate UNIQUE (interview_id, candidate_email)
);

-- 3. Indexes for fast session lookups
CREATE INDEX IF NOT EXISTS idx_coding_sessions_interview_id ON public.coding_sessions(interview_id);
CREATE INDEX IF NOT EXISTS idx_coding_sessions_round_id ON public.coding_sessions(coding_round_id);
CREATE INDEX IF NOT EXISTS idx_coding_sessions_candidate_email ON public.coding_sessions(candidate_email);

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.coding_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Recruiters manage coding sessions for own interviews" ON public.coding_sessions;
DROP POLICY IF EXISTS "Candidates view own coding sessions" ON public.coding_sessions;

CREATE POLICY "Recruiters manage coding sessions for own interviews"
  ON public.coding_sessions
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.interviews i
      WHERE i.interview_id = coding_sessions.interview_id
      AND LOWER(i.userEmail) = LOWER(auth.jwt()->>'email')
    )
  );

CREATE POLICY "Candidates view own coding sessions"
  ON public.coding_sessions
  FOR SELECT
  USING (
    LOWER(candidate_email) = LOWER(auth.jwt()->>'email')
  );
